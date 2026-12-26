import type { Catalog, Entity } from '../data/types';
import type { Quality } from './quality';
import { qualityPrice } from './quality';

export type ProfitResult = {
  inputCost: number;
  outputValue: number;
  net: number;
  durationDays: number | null;
  perDay: number | null;
  harvests?: number;
};

function itemPrice(catalog: Catalog, itemId: string | undefined, field: 'buy_price' | 'sell_price', quality: Quality): number | null {
  const item = itemId ? catalog.byId[itemId] : undefined;
  if (!item) return null;
  return qualityPrice(item[field], item.quality_eligible === true, quality)?.value ?? null;
}

export function calculateEntityProcessProfit(entity: Entity, catalog: Catalog, quality: Quality): ProfitResult | null {
  if (entity.kind !== 'processes') return null;
  const inputs = (entity.inputs ?? []) as Array<{ item_id?: string; quantity?: number }>;
  const output = entity.output as { item_id?: string; quantity?: number } | undefined;
  if (!output?.item_id) return null;
  let inputCost = 0;
  for (const input of inputs) {
    const value = itemPrice(catalog, input.item_id, 'sell_price', quality);
    if (value == null) return null;
    inputCost += value * Number(input.quantity ?? 1);
  }
  const unitOutput = itemPrice(catalog, output.item_id, 'sell_price', quality);
  if (unitOutput == null) return null;
  return calculateProcessProfit({ inputCost, outputValue: unitOutput * Number(output.quantity ?? 1), durationMinutes: typeof entity.duration_minutes === 'number' ? entity.duration_minutes : null });
}

export function calculateEntityCropProfit(entity: Entity, catalog: Catalog, quality: Quality): ProfitResult | null {
  if (entity.kind !== 'crops' || entity.perennial != null) return null;
  const growthDays = typeof entity.growth_days === 'number' ? entity.growth_days : null;
  if (growthDays == null || growthDays <= 0) return null;
  const seedId = (entity.seed_item_ids as string[] | undefined)?.[0];
  const harvestId = (entity.harvest_item_ids as string[] | undefined)?.[0];
  const seedCost = itemPrice(catalog, seedId, 'buy_price', 'normal');
  const harvestValue = itemPrice(catalog, harvestId, 'sell_price', quality);
  if (seedCost == null || harvestValue == null) return null;
  return calculateCropProfit({ seedCost, harvestValue: harvestValue * Number(entity.harvest_quantity ?? 1), growthDays, regrowDays: typeof entity.regrow_days === 'number' ? entity.regrow_days : null });
}

export function calculateProcessProfit(input: {
  inputCost: number;
  outputValue: number;
  durationMinutes?: number | null;
}): ProfitResult {
  const durationDays = input.durationMinutes == null ? null : input.durationMinutes / 1440;
  const net = input.outputValue - input.inputCost;
  return {
    inputCost: input.inputCost,
    outputValue: input.outputValue,
    net,
    durationDays,
    perDay: durationDays && durationDays > 0 ? net / durationDays : null,
  };
}

/** One plot, replanted after each harvest unless it regrows. Include the first
 * harvest of a slow crop in its return, even when it pays out next season. */
export function cropSchedule(growthDays: number, regrowDays: number, seasonDays: number) {
  const regrows = regrowDays > 0;
  const interval = regrows ? regrowDays : growthDays;
  const inSeason = growthDays > 0 ? Math.max(0, 1 + Math.floor((seasonDays - growthDays) / interval)) : 0;
  return { regrows, interval, inSeason, count: Math.max(1, inSeason) };
}

export function calculateCropProfit(input: { seedCost: number; harvestValue: number; harvests?: number; growthDays?: number | null; regrowDays?: number | null; seasonDays?: number }) {
  const growth = input.growthDays ?? 0;
  const schedule = cropSchedule(growth, input.regrowDays ?? 0, input.seasonDays ?? 28);
  const harvests = Math.max(0, input.harvests ?? schedule.count);
  const durationDays = growth > 0 && harvests > 0 ? growth + (harvests - 1) * schedule.interval : null;
  const outputValue = input.harvestValue * harvests;
  const cost = (count: number) => input.seedCost * (schedule.regrows ? 1 : Math.max(1, count));
  const inputCost = cost(harvests);
  const net = outputValue - inputCost;
  const seasonHarvests = Math.min(harvests, schedule.inSeason);
  const seasonNet = input.harvestValue * seasonHarvests - cost(seasonHarvests);
  return { inputCost, outputValue, net, durationDays, perDay: durationDays ? net / durationDays : null, harvests, seasonHarvests, seasonNet };
}
