import treeMap from '../../data/sources/game-tree-map.json';
import { projectMinimap, type MinimapProjection } from './collectionMap';
import type { readSaveTrees } from '../lib/saveTrees';

export type SavedTrees = ReturnType<typeof readSaveTrees>;
export type TreeStatus = 'initial' | 'wild' | 'growing' | 'grown' | 'tapped';
export type TreeSite = { id: string; px: number; py: number; crops: number[]; status: TreeStatus };

export function treeSites(projection: MinimapProjection, saved?: SavedTrees): TreeSite[] {
  const site = (point: {x: number; y: number}, crops: number[], status: TreeStatus) => {
    const { x, y } = projectMinimap(point, projection);
    return { id: `tree-${point.x}-${point.y}`, px: x, py: y, crops, status };
  };
  // An empty save is a valid result. Never add possible spawns to a player's actual trees.
  const rows = saved
    ? saved.map(tree => site(tree, [tree.crop], tree.tapped ? 'tapped' : tree.grown ? 'grown' : 'growing'))
    : treeMap.sites.map(row => site(row, row.crops, row.source === 'wild' ? 'wild' : 'initial'));
  return rows.sort((a, b) => a.py - b.py || a.px - b.px);
}

/** A wild site can match several species. Show one pin for it, even in a search for shared wood. */
export function filterSites(sites: TreeSite[], crops: number[], status: TreeStatus | 'all') {
  return sites.filter(site => (status === 'all' || site.status === status) && site.crops.some(crop => crops.includes(crop)));
}
