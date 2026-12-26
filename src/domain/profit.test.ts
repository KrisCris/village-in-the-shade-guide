import { expect, it } from 'vitest';
import { compactItemRow } from '../data/itemList';
import { getCatalog } from '../data/repository';
import { isPlantableCrop } from '../data/catalogViews';
import { cropProcessingOptions } from './cropProcessing';
import { entityMetrics, sortEntities } from './entitySort';
import { buildEntityDetailModel } from './relations';
import { calculateCropProfit, calculateEntityCropProfit, calculateEntityProcessProfit, calculateProcessProfit } from './profit';

it('uses sold inputs as processing opportunity cost', () => {
  expect(calculateProcessProfit({ inputCost: 60, outputValue: 100, durationMinutes: 2880 }))
    .toMatchObject({ net: 40, perDay: 20 });
});

it('includes a late first harvest in the daily return but only the seed expense in month one', () => {
  expect(calculateCropProfit({seedCost:60,harvestValue:670,growthDays:50}))
    .toMatchObject({harvests:1,inputCost:60,outputValue:670,net:610,durationDays:50,perDay:12.2,seasonHarvests:0,seasonNet:-60});
});

it('uses the last harvest day for regrowth and handles a first harvest exactly on the cutoff', () => {
  const input = { seedCost: 100, harvestValue: 93, growthDays: 14, regrowDays: 4 };
  expect(calculateCropProfit(input)).toMatchObject({ harvests: 4, inputCost: 100, durationDays: 26, perDay: 272 / 26 });
  expect(calculateCropProfit({ ...input, seasonDays: 14 })).toMatchObject({ harvests: 1, seasonHarvests: 1, seasonNet: -7, perDay: -0.5 });
  expect(calculateCropProfit({ ...input, seasonDays: 13 })).toMatchObject({ harvests: 1, seasonHarvests: 0, seasonNet: -100, perDay: -0.5 });
});

it('ranks rice above melon and shows the same cycle on the crop detail page', () => {
  const catalog = getCatalog();
  const rice = catalog.byId.CROPS_ID_RICE;
  expect(rice).toMatchObject({ harvests_per_season: 0, season_profit: -60, profit_per_day: 12.2 });
  const rows = [catalog.byId.CROPS_ID_MELON, rice].map(compactItemRow);
  expect(sortEntities(rows, 'profit', 'desc', 'normal')[0].id).toBe(rice.id);
  expect(buildEntityDetailModel(rice, catalog, 'normal').profit).toMatchObject({
    inputCost: '60', outputValue: '670', net: '610', perDay: '12.20', durationDays: 50, harvests: 1,
  });
});

it('matches direct sales in the planner for each crop, leaving perennials to their bearing-season plans', () => {
  const catalog = getCatalog();
  for (const crop of catalog.entities.filter(isPlantableCrop)) {
    const row = compactItemRow(crop);
    for (const quality of ['normal', 'brand'] as const) {
      const profit = calculateEntityCropProfit(crop, catalog, quality);
      const daily = entityMetrics(row, quality).profit;
      if (crop.perennial) {
        expect([profit, daily], crop.id).toEqual([null, null]);
        continue;
      }
      const sale = cropProcessingOptions(crop, catalog, quality, 28, true).find(option => !option.process)!;
      expect(profit, crop.id).toMatchObject({ net: sale.net, durationDays: sale.finishDay, perDay: sale.netPerDay });
      expect(daily, crop.id).toBe(sale.netPerDay);
      if (quality === 'normal') expect(crop.season_profit, crop.id).toBe(sale.monthNet);
    }
  }
});

it('calculates one-harvest crop net without inventing growth time', () => {
  expect(calculateCropProfit({ seedCost: 40, harvestValue: 63 })).toMatchObject({ net: 23, perDay: null });
});

it('fits repeat harvests inside a 28-day season', () => {
  expect(calculateCropProfit({ seedCost: 100, harvestValue: 50, growthDays: 12, regrowDays: 4 }))
    .toMatchObject({ harvests: 5, outputValue: 250, net: 150, perDay: 150 / 28 });
});

it('repurchases seed after each one-shot harvest', () => {
  expect(calculateCropProfit({ seedCost: 40, harvestValue: 63, growthDays: 5 }))
    .toMatchObject({ harvests: 5, inputCost: 200, outputValue: 315, net: 115, durationDays: 25, perDay: 115 / 25 });
});

it('changes crop output value without changing seed cost', () => {
  const result = calculateCropProfit({ seedCost: 40, harvestValue: 63 * 1.5, growthDays: 5 });
  expect(result).toMatchObject({ inputCost: 200, outputValue: 472.5, net: 272.5 });
});

it('calculates process profit from catalog prices at selected quality', () => {
  const catalog = { byId: {
    ore: { id: 'ore', kind: 'items', quality_eligible: true, sell_price: 40 },
    bar: { id: 'bar', kind: 'items', quality_eligible: true, sell_price: 63 },
  } } as never;
  const entity = { kind: 'processes', inputs: [{ item_id: 'ore', quantity: 1 }], output: { item_id: 'bar', quantity: 1 }, duration_minutes: 1440 } as never;
  expect(calculateEntityProcessProfit(entity, catalog, 'silver')).toMatchObject({ inputCost: 60, outputValue: 94.5, net: 34.5 });
});

it('calculates crop profit with fixed seed cost and quality harvest value', () => {
  const catalog = { byId: {
    seed: { id: 'seed', kind: 'items', buy_price: 40, quality_eligible: false },
    harvest: { id: 'harvest', kind: 'items', sell_price: 63, quality_eligible: true },
  } } as never;
  const entity = { kind: 'crops', seed_item_ids: ['seed'], harvest_item_ids: ['harvest'], growth_days: 5 } as never;
  expect(calculateEntityCropProfit(entity, catalog, 'silver')).toMatchObject({ inputCost: 200, outputValue: 472.5, net: 272.5 });
});

it('does not invent crop profit when growth timing is unknown', () => {
  const catalog = { byId: {
    seed: { id: 'seed', kind: 'items', buy_price: 3000, quality_eligible: false },
    harvest: { id: 'harvest', kind: 'items', sell_price: 120, quality_eligible: true },
  } } as never;
  const tree = { kind: 'crops', seed_item_ids: ['seed'], harvest_item_ids: ['harvest'] } as never;

  expect(calculateEntityCropProfit(tree, catalog, 'normal')).toBeNull();
});

it('gives no seasonal profit for a perennial shrub with known growth days', () => {
  const catalog = { byId: {
    seed: { id: 'seed', kind: 'items', buy_price: 2000, quality_eligible: false },
    harvest: { id: 'harvest', kind: 'items', sell_price: 5, quality_eligible: true },
  } } as never;
  const shrub = { kind: 'crops', perennial: { kind: 'shrub', bearing_seasons: ['summer'], rebear_points: 200, rebear_days: 2 }, growth_days: 10, harvest_quantity: 2, seed_item_ids: ['seed'], harvest_item_ids: ['harvest'] } as never;

  expect(calculateEntityCropProfit(shrub, catalog, 'normal')).toBeNull();
});
