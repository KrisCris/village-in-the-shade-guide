import crops from '../../data/generated/build-25640656/entities/crops.json';
import sapTrees from '../../data/sources/game-sap-trees.json';
import { tr } from '../i18n/active';
import { decodeSave } from './saveEditor';
import { cropGrowth, landId, landPosition, mapCells, mapObjects } from './saveMap';
import { FARM_SCENE } from './saveMapScene';
import { SerDocument } from './ser';

const treeIds = new Set(crops.filter(crop => sapTrees.trees.some(tree => tree.crop_id === crop.id)).map(crop => crop.numeric_id));

/** Standing timber trees and bamboo across the village, in world coordinates. */
export function readSaveTrees(bytes: Uint8Array, fileName: string) {
  const doc = new SerDocument(decodeSave(bytes, fileName).data);
  if (doc.root.name !== 'SAVEDATA') throw new Error(tr('请选择 save.001–save.005 槽位存档。'));

  const tapped = new Set(mapObjects(doc)
    .filter(object => object.spec?.code === 'GIMMICK_ID_SAP_EXTRACTOR')
    .map(object => landId(object.x, object.y)));
  return mapCells(doc).flatMap(({ id, crop }) => {
    if (!treeIds.has(crop)) return [];
    const state = cropGrowth(doc, {}, FARM_SCENE, id);
    // Axe cuts leave the same crop ID on the cell in stump forms 6 and 7.
    if (state?.form !== 1) return [];
    const grown = state.maximum > 0 && state.growth >= state.maximum;
    return [{ ...landPosition(id), crop, grown, tapped: tapped.has(id) }];
  });
}
