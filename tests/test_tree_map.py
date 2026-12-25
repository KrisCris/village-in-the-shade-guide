import json
import runpy
import struct
import zlib
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
EXTRACTOR = runpy.run_path(str(ROOT / 'tools/extract-tree-map.py'))


def test_placements_exclude_tutorial_other_scenes_and_stumps():
    def placement(crop, group, scene):
        return struct.pack('<8xQQQii20x', crop, group, scene, 11520, 20565)

    rows = [placement(1000, 1, 10), placement(1001, 2, 10), placement(1002, 1, 11), placement(1202, 1, 10)]
    assert EXTRACTOR['initial_trees'](rows, {1000, 1001, 1002}, 1, 10) == [
        {'x': 11520, 'y': 20565, 'crops': [1000], 'source': 'initial'},
    ]


def test_wild_tree_group_keeps_alternatives_and_rejects_unrepresented_conditions():
    record = bytearray(36 + 2 * 40 + 16)
    struct.pack_into('<I', record, 32, 2)
    for index, crop in enumerate((1001, 1002)):
        struct.pack_into('<QI', record, 36 + index * 40 + 8, crop, 4)
    rows = [(11, 'NATURAL_GROUP_TREE_01_02', record), (201, 'NATURAL_GROUP_TEST_02', record)]
    assert EXTRACTOR['tree_groups'](rows, {1001, 1002}) == {11: [1001, 1002]}
    struct.pack_into('<I', record, 36 + 40 + 32, 123)
    with pytest.raises(ValueError, match='flag 123'):
        EXTRACTOR['tree_groups'](rows, {1001, 1002})


def test_shared_terrain_edge_is_one_site_and_other_spawn_bytes_do_not_change_its_group():
    head = bytearray(76 + 2 * 112)
    struct.pack_into('<I', head, 12 * 4, 2)
    for index, edge in enumerate((2, 1)):  # east of the first tile, west of the next
        offset = 76 + 112 * index
        struct.pack_into('<ii', head, offset, 10 + index, 20)
        struct.pack_into('<I', head, offset + 80 + edge * 8, 0x02000003)
        head[offset + 80] = 100  # harvest, not a tree
    compressed = b'YKCMP_V1'.ljust(20, b'\0') + zlib.compress(head)
    assert EXTRACTOR['wild_sites'](compressed, {3: [1600]}) == {(990, 1845): 3}
    head[76 + 112 + 80 + 8] = 0
    with pytest.raises(ValueError, match='Conflicting'):
        EXTRACTOR['wild_sites'](head, {3: [1600]})


def test_tree_sites_match_the_committed_guide_crop_ids_and_village_grid():
    def load(path):
        return json.loads((ROOT / path).read_text(encoding='utf-8'))

    crops = {row['id']: row['numeric_id'] for row in load('data/generated/build-25640656/entities/crops.json')}
    trees = {crops[row['crop_id']] for row in load('data/sources/game-sap-trees.json')['trees']}
    sites = load('data/sources/game-tree-map.json')['sites']
    assert len(sites) == len({(site['x'], site['y']) for site in sites}) == 158
    assert all(site['x'] % 45 == site['y'] % 45 == 0 and (site['x'] + site['y']) % 90 == 45 for site in sites)
    assert all(site['crops'] and len(set(site['crops'])) == len(site['crops']) for site in sites)
    assert {crop for site in sites for crop in site['crops']} == trees
    initial = [site['crops'] for site in sites if site['source'] == 'initial']
    wild = [site['crops'] for site in sites if site['source'] == 'wild']
    assert len(initial) == 103 and all(len(row) == 1 for row in initial)
    assert Counter(row[0] for row in initial) == {1000: 32, 1001: 42, 1002: 10, 1003: 8, 1004: 11}
    assert Counter(map(len, wild)) == {1: 22, 3: 16, 4: 17}
    assert wild.count([1600]) == 11
