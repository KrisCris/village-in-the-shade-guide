import { describe, expect, it } from 'vitest';
import map from '../../data/sources/game-map-markers.json';
import trees from '../../data/sources/game-sap-trees.json';
import { MAP_HOME } from '../lib/mapViewport';
import { getCatalog } from './repository';
import { filterSites, treeSites } from './treeMap';

describe('village tree map', () => {
  const sites = treeSites(map.projection);

  it('projects every site once, including wild sites with several possible species', () => {
    expect(new Set(sites.map(site => site.id)).size).toBe(158);
    for (const { px, py } of sites) {
      expect(px).toBeGreaterThan(MAP_HOME.x);
      expect(px).toBeLessThan(MAP_HOME.x + MAP_HOME.width);
      expect(py).toBeGreaterThan(MAP_HOME.y);
      expect(py).toBeLessThan(MAP_HOME.y + MAP_HOME.height);
    }
    expect(filterSites(sites, [1000], 'initial')).toHaveLength(32);
    expect(filterSites(sites, [1000, 1002, 1003], 'wild')).toHaveLength(33);
    expect(filterSites(sites, [1600], 'all')).toHaveLength(11);
    expect(filterSites(sites, [], 'all')).toEqual([]);
  });

  it('replaces the reference sites with the current trees and separates mature trees with and without tappers', () => {
    const saved = treeSites(map.projection, [
      { x: 9000, y: 18045, crop: 1001, grown: true, tapped: false },
      { x: 9180, y: 18045, crop: 1001, grown: true, tapped: true },
      { x: 9360, y: 18045, crop: 1001, grown: false, tapped: false },
    ]);
    expect(saved.map(row => row.status)).toEqual(['grown', 'tapped', 'growing']);
    expect(filterSites(saved, [1001], 'grown')).toEqual([saved[0]]);
    expect(treeSites(map.projection, [])).toEqual([]);
  });

  it('links each tree and its sap back to the matching species filter', () => {
    const { byId } = getCatalog('en');
    for (const { crop_id, item_id } of trees.trees) {
      const crop = byId[crop_id];
      expect(crop.guide_href).toBe(`/guides/tree-map/?tree=${crop.numeric_id}`);
      expect(byId[item_id].guide_href).toBe(crop.guide_href);
      expect(byId[item_id].guide_label).toBe('View on the tree map');
    }
  });
});
