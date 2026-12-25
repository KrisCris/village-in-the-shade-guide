"""Export initial village trees and possible wild tree sites in world pixels.

Run with the Steam build of the installed game, e.g.
uv run python tools/extract-tree-map.py --build-id 27130486

cropsplacement.dat includes a second copy of the village for the tutorial.
Only MAP_GROUP_ID_MAIN_OUTDOOR placements belong on the starting map.
The village terrain also names naturaloccurrence.dat groups. These are
candidate sites, even for a group with a single species. The tables tell us
neither the current tree in a player's game nor its maturity.
"""
import argparse
import hashlib
import json
import struct
import zlib
from pathlib import Path

from honogurashi_extractor.archive import FafullfsArchive
from honogurashi_extractor.gamedir import add_game_dir
from honogurashi_extractor.probe import _string_groups
from honogurashi_extractor.table import read_table

ROOT = Path(__file__).resolve().parents[1]


def initial_trees(records, trees, outdoor, village):
    result = []
    for record in records:
        crop, group, scene, x, y = struct.unpack_from('<QQQii', record, 8)
        if group == outdoor and scene == village and crop in trees:
            result.append(dict(x=x, y=y, crops=[crop], source='initial'))
    return result


def tree_groups(records, trees):
    groups = {}
    for group, name, record in records:
        if not name.startswith('NATURAL_GROUP_TREE_'):
            continue
        # Same 40-byte rows as extract-natural-occurrence.py. The map has
        # no season or story filter, so reject any newly conditional row.
        count, = struct.unpack_from('<I', record, 32)
        if not count or len(record) != 36 + count * 40 + 16:
            raise ValueError(f'{name}: unexpected group size')
        crops = []
        for i in range(count):
            crop, season, flag = struct.unpack_from('<QI12xQ', record, 36 + i * 40 + 8)
            if crop not in trees or season != 4 or flag:
                raise ValueError(f'{name}: unexpected tree {crop}, season {season}, flag {flag}')
            crops.append(crop)
        groups[group] = crops
    return groups


def wild_sites(head, groups):
    """Read the low byte of each terrain edge's spawn data, before the hunting and night spawn bytes."""
    if head.startswith(b'YKCMP_V1'):
        head = zlib.decompress(head[20:])
    header = struct.unpack_from('<19I', head)
    start = 76 + header[3] * 72
    if header[4:6] != (0, 0) or start + header[12] * 112 > len(head):
        raise ValueError('Unexpected YMWR terrain layout')
    cells = {}
    for i in range(header[12]):
        offset = start + i * 112
        x, y = struct.unpack_from('<ii', head, offset)
        # As in extract-farmland.py, the neighbouring tile shares each edge.
        for edge, (dx, dy) in enumerate(((1, 0), (0, 1), (2, 1), (1, 2))):
            group = head[offset + 80 + edge * 8]
            point = ((2 * x + dx) * 45, (2 * y + dy) * 45)
            if cells.setdefault(point, group) != group:
                raise ValueError(f'Conflicting spawn groups at {point}')
    return {point: group for point, group in cells.items() if group in groups}


def extract(game):
    data = FafullfsArchive.open(game / 'data.dat')
    maps = FafullfsArchive.open(game / 'data/map_1_00.dat')
    hashes = {}

    def read(archive, path):
        raw = archive.read_entry(path)
        hashes[path] = hashlib.sha256(raw).hexdigest()
        return raw

    def table(name):
        return read_table(read(data, f'data/database/{name}.dat'), language_count=7)

    def named(name):
        rows = table(name)
        for record, strings in zip(rows.records, _string_groups(rows), strict=True):
            yield struct.unpack_from('<Q', record)[0], strings[0], record

    outdoor = next(key for key, name, _ in named('mapgroup') if name == 'MAP_GROUP_ID_MAIN_OUTDOOR')
    scenes = table('map')
    scene, labels = next((r, s) for r, s in zip(scenes.records, _string_groups(scenes), strict=True)
                         if s[0] == 'MAP_ID_OPENWORLD')
    village, = struct.unpack_from('<Q', scene)
    trees = {key for key, name, _ in named('crops')
             if name.startswith('CROPS_ID_OBJECT_TREE') or name == 'CROPS_ID_OBJECT_BANBOO'}
    sites = initial_trees(table('cropsplacement').records, trees, outdoor, village)
    groups = tree_groups(named('naturaloccurrence'), trees)
    seasons = [wild_sites(read(maps, path + '.head'), groups) for path in labels[2:6]]
    if len(seasons) != 4 or not seasons[0] or any(s != seasons[0] for s in seasons[1:]):
        raise ValueError('Missing or season-specific tree sites')
    for (x, y), group in sorted(seasons[0].items()):
        sites.append(dict(x=x, y=y, crops=groups[group], source='wild'))
    if len({(site['x'], site['y']) for site in sites}) != len(sites):
        raise ValueError('Duplicate tree sites')
    return hashes, sites


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    add_game_dir(parser)
    parser.add_argument('--build-id', required=True)
    parser.add_argument('--output', type=Path, default=ROOT / 'data/sources/game-tree-map.json')
    args = parser.parse_args()
    hashes, sites = extract(args.game_dir)
    output = {
        'build_id': args.build_id,
        'source': 'MAP_ID_OPENWORLD world pixels. Initial trees from cropsplacement.dat (main outdoor group only). '
                  'Wild sites from all four seasonal YMWR heads and naturaloccurrence.dat, listing possible species.',
        'sha256': hashes,
        'sites': sites,
    }
    args.output.write_text(json.dumps(output, indent=1) + '\n', encoding='utf-8')
    print(len(sites), 'tree sites')


if __name__ == '__main__':
    main()
