import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasPrivateSaveFixtures } from '../../tests/support/privateSaveFixtures';
import { decodeSave, encodeSave } from './saveEditor';
import { landPosition, mapCells } from './saveMap';
import { readSaveTrees } from './saveTrees';
import { encodeSigned, SerDocument } from './ser';

it('rejects a non-save instead of showing an empty village', () => {
  expect(() => readSaveTrees(new Uint8Array(64), 'save.001')).toThrow(/YKCMP_V1/);
});

describe.skipIf(!hasPrivateSaveFixtures)('village trees from a slot save', () => {
  const slot = 'save.004';
  const fixture = (name: string) => new Uint8Array(readFileSync(`tests/gamesave/${name}`));

  it('rejects the system slot index', () => {
    expect(() => readSaveTrees(fixture('.systemsave'), '.systemsave')).toThrow(/save\.001/);
  });

  it('includes bamboo, applies species growth thresholds and matches tappers to their trees', () => {
    const trees = readSaveTrees(fixture(slot), slot);
    expect(trees).toHaveLength(72);
    expect(trees.filter(tree => tree.grown)).toHaveLength(34);
    const bamboo = trees.filter(tree => tree.crop === 1600);
    expect(bamboo).toHaveLength(7);
    expect(bamboo.filter(tree => tree.grown)).toHaveLength(3);
    const tapped = trees.filter(tree => tree.tapped);
    expect(tapped).toHaveLength(24);
    expect(tapped.every(tree => tree.grown)).toBe(true);
    const cedar = trees.filter(tree => tree.crop === 1001 && tree.grown);
    expect(cedar).toHaveLength(9);
    expect(cedar.filter(tree => tree.tapped)).toHaveLength(6);
  });

  it('excludes both stump forms even when they keep the original crop IDs', () => {
    const save = decodeSave(fixture(slot), slot);
    const doc = new SerDocument(save.data);
    const stumps = [1000, 1600].map(crop => mapCells(doc).find(cell => cell.crop === crop)!);
    stumps.forEach((cell, index) => {
      const form = doc.resolve('p/pCropsStatus_/p/formID_', cell.node)!;
      doc.payload(form).set(encodeSigned(BigInt(6 + index), form.size));
    });
    const trees = readSaveTrees(encodeSave(save), slot);
    expect(trees).toHaveLength(70);
    for (const cell of stumps) expect(trees).not.toContainEqual(expect.objectContaining(landPosition(cell.id)));
  });
});
