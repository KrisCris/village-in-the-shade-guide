from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
import re

from .localization import build_name, localized_block, preferred_text
from .models import (
    Character,
    Fish,
    FishAppearance,
    FishLocation,
    GiftItem,
    HuntReward,
    HuntRewardEntry,
    Item,
    Snapshot,
    WorldEntry,
    Quest,
    WorldSnapshot,
)
from .probe import _string_groups
from .table import TableContainer, TableFormatError


def _fishing_place_names(fishing, items) -> dict[str, str]:
    """Join exclusive night-fish descriptions to their actual spawn table.

    fishing.dat's names describe water flow, not player-facing locations.
    See docs/data-evidence/fishing-locations.md for the six cross-checks.
    """
    if not fishing or not items:
        return {}
    locations: dict[int, set[str]] = defaultdict(set)
    for record, group in zip(fishing.records, _string_groups(fishing), strict=True):
        count = _u32(record, 40)
        if 44 + count * 36 > len(record):
            raise TableFormatError("fishing appearance records are truncated")
        for index in range(count):
            locations[_u32(record, 44 + index * 36)].add(group[0])
    names: dict[str, str] = {}
    description_index = 1 + 2 * items.language_count + 4
    for record, group in zip(items.records, _string_groups(items), strict=True):
        if not group or not group[0].startswith('ITEM_ID_FISHING_GHOST_FISH_') or len(group) <= description_index:
            continue
        # Build 27130486 changed 釣魚處 to 釣魚點 in all six descriptions.
        match = re.fullmatch(r'深夜時可於(.+?)釣魚[處點]釣到。', group[description_index])
        places = locations[_u32(record, 0)]
        if not match or len(places) != 1:
            continue
        place = match[1].replace('村裡', '村中').replace('山裡', '山中') + '釣魚點'
        location_id = next(iter(places))
        if location_id in names and names[location_id] != place:
            raise TableFormatError(f"conflicting fishing location names: {location_id}")
        names[location_id] = place
    return names


WEATHER_NAMES = {
    "WEATHER_ID_SUNNY": "晴朗",
    "WEATHER_ID_RAIN": "雨天",
    "WEATHER_ID_CLOUDY": "阴天",
    "WEATHER_ID_SNOW": "雪天",
    "WEATHER_ID_TYPHOON": "台风",
    "WEATHER_ID_HEAVY_SNOW": "暴雪",
}


def _u32(record: bytes, offset: int) -> int:
    if offset + 4 > len(record):
        return 0
    return int.from_bytes(record[offset : offset + 4], "little")


def _standard_name(group, overrides, language_count=6, start=1):
    native = localized_block(group, start, language_count)
    return build_name(ja=native["ja"], zh_hant=native["zh-TW"], internal=group[0],
                      overrides=overrides, translations=native)


def normalize_world(
    tables: Mapping[str, TableContainer],
    core: Snapshot,
    overrides: Mapping[str, str],
) -> WorldSnapshot:
    world = WorldSnapshot()
    items_by_numeric: dict[int, Item] = {
        item.numeric_id: item for item in core.items.values()
    }

    locations_by_fish: dict[int, list[FishLocation]] = defaultdict(list)
    appearances_by_fish: dict[int, list[FishAppearance]] = defaultdict(list)
    seasons = ("spring", "summer", "autumn", "winter")
    periods = {"7:00-12:00": "morning", "12:00-18:00": "day", "18:00-0:00": "evening", "0:00-6:00": "late-night"}
    fishing = tables.get("fishing")
    place_names = _fishing_place_names(fishing, tables.get("item"))
    if fishing:
        for record, group in zip(fishing.records, _string_groups(fishing), strict=True):
            if not group:
                continue
            # Fishing rows contain an internal id, a Japanese place name, then
            # season/time labels rather than the standard localization columns.
            location_name = build_name(
                ja=group[1] if len(group) > 1 else group[0],
                zh_hant=place_names.get(group[0], ""),
                internal=group[0],
                overrides=overrides,
            )
            location = FishLocation(location_name.internal, location_name)
            spawn_count = _u32(record, 40)
            if 44 + spawn_count * 36 > len(record):
                raise TableFormatError("fishing appearance records are truncated")
            for index in range(spawn_count):
                offset = 44 + index * 36
                fish_id = _u32(record, offset)
                season = _u32(record, offset + 16)
                start = _u32(record, offset + 24)
                length = _u32(record, offset + 28)
                time_range = fishing.string_pool[start:start + length].decode("utf-8").rstrip("\0")
                if season >= len(seasons) or time_range not in periods:
                    raise TableFormatError(f"unknown fishing appearance: {season}, {time_range}")
                if fish_id:
                    locations_by_fish[fish_id].append(location)
                    appearances_by_fish[fish_id].append(FishAppearance(location.location_id, seasons[season], periods[time_range], time_range))

    fish_table = tables.get("fish")
    if fish_table:
        for record in fish_table.records:
            numeric_id = _u32(record, 0)
            item = items_by_numeric.get(numeric_id)
            if item:
                world.fish[item.id] = Fish(
                    item.id,
                    numeric_id,
                    item.name,
                    item.sell_price,
                    tuple(dict.fromkeys(locations_by_fish[numeric_id])),
                    tuple(dict.fromkeys(appearances_by_fish[numeric_id])),
                    tuple(s for s in seasons if any(a.season == s for a in appearances_by_fish[numeric_id])),
                    tuple(p for p in periods.values() if any(a.time_period == p for a in appearances_by_fish[numeric_id])),
                )

    characters = tables.get("character")
    if characters:
        for record, group in zip(
            characters.records, _string_groups(characters), strict=True
        ):
            internal = group[0]
            name = _standard_name(group, overrides, characters.language_count, start=2)
            numeric_id = _u32(record, 0)
            # characterpresent is a conditional hand-in event table, NOT taste.
            # character.dat: four liked item IDs at 200, four disliked at 232.
            shift = (characters.language_count - 6) * 16
            gifts = tuple(
                GiftItem(items_by_numeric[item_id].id, preference)
                for start, preference in ((200 + shift, 1), (232 + shift, -1))
                for offset in range(start, start + 32, 8)
                if (item_id := _u32(record, offset)) in items_by_numeric
            )
            birthday_shift = (characters.language_count - 6) * 40
            birthday_season, birthday_day = _u32(record, 420 + birthday_shift), _u32(record, 424 + birthday_shift)
            has_birthday = birthday_season < 4 and 1 <= birthday_day <= 28
            world.characters[internal] = Character(
                internal,
                numeric_id,
                name,
                group[1] if len(group) > 1 else "",
                gifts,
                seasons[birthday_season] if has_birthday else None,
                birthday_day if has_birthday else None,
            )

    _normalize_named(tables.get("livestock"), world.livestock, overrides)
    _normalize_named(tables.get("facility"), world.facilities, overrides)
    _normalize_named(
        tables.get("facilityrelease"), world.facility_releases, overrides
    )
    _normalize_quests(tables.get("quest"), world.quests, overrides)
    _normalize_named(tables.get("lostbook"), world.collectibles, overrides)
    _normalize_weather(tables.get("weather"), world.weather, overrides)
    _normalize_hunt_rewards(
        tables.get("huntreward"), world.hunt_rewards, items_by_numeric
    )
    return world


def _normalize_named(table, output, overrides):
    if not table:
        return
    for record, group in zip(table.records, _string_groups(table), strict=True):
        if not group:
            continue
        name = _standard_name(group, overrides, table.language_count)
        output[name.internal] = WorldEntry(name.internal, _u32(record, 0), name)


# quest.dat fills unused description and objective slots with these
# developer notes ("no text for this quest", "report if shown").
_QUEST_PLACEHOLDERS = {"！このクエストではこのテキストはありません！", "！表示されている場合バグなので報告！"}


def _without_placeholder(block):
    return {locale: "" for locale in block} if block.get("ja") in _QUEST_PLACEHOLDERS else block


def _normalize_quests(table, output, overrides):
    if not table:
        return
    for record, group in zip(table.records, _string_groups(table), strict=True):
        name = _standard_name(group, overrides, table.language_count)
        width = table.language_count
        description = _without_placeholder(localized_block(group, 1 + 2 * width, width))
        objective = _without_placeholder(localized_block(group, 1 + 3 * width, width))
        count_offset = 296 + (width - 6) * 40
        count = _u32(record, count_offset)
        if count:
            stride = width * 8 + 4
            start = count_offset + 4
            if start + count * stride > len(record):
                raise TableFormatError(f"quest {name.internal}: objectives are truncated")
            native_steps = []
            for index in range(count):
                values = []
                for slot in range(width):
                    pointer = start + index * stride + slot * 8
                    offset, length = _u32(record, pointer), _u32(record, pointer + 4)
                    if offset + length > len(table.string_pool):
                        raise TableFormatError(f"quest {name.internal}: objective text leaves string pool")
                    values.append(table.string_pool[offset:offset + length].decode("utf-8"))
                native_steps.append(localized_block(tuple(values), 0, width))
            steps = tuple(native_steps)
        else:
            # Keep compatibility with older minimal string-only fixtures.
            steps = tuple(localized_block(group, i, width) for i in range(1 + 5 * width, len(group), width) if group[i])
        # The second block is completion text. Ordered objectives follow five blocks.
        output[name.internal] = Quest(name.internal, _u32(record, 0), name,
            preferred_text(description), preferred_text(objective), tuple(preferred_text(step) for step in steps),
            description_translations=description, objective_translations=objective, step_translations=steps)


def _normalize_weather(table, output, overrides):
    if not table:
        return
    weather_overrides = dict(WEATHER_NAMES)
    weather_overrides.update(overrides)
    _normalize_named(table, output, weather_overrides)


def _normalize_hunt_rewards(table, output, items_by_numeric):
    if not table:
        return
    for record, group in zip(table.records, _string_groups(table), strict=True):
        if not group:
            continue
        # Byte 20 is dropNum, the number of draws per certificate. Four fixed
        # Reward slots (ID, Num, Rate) follow; the game skips a slot whose ID
        # or Rate is zero. See docs/data-evidence/hunt-rewards.md.
        rewards = []
        for index in range(4):
            offset = 24 + index * 12
            item = items_by_numeric.get(_u32(record, offset))
            weight = _u32(record, offset + 8)
            if item and weight:
                rewards.append(HuntRewardEntry(item.id, _u32(record, offset + 4), weight))
        certificate = items_by_numeric.get(_u32(record, 16))
        internal = group[0]
        output[internal] = HuntReward(
            internal,
            _u32(record, 0),
            certificate.id if certificate else None,
            _u32(record, 20),
            tuple(rewards),
        )
