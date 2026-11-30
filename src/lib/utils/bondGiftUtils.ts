import type { FormRecord } from '../db/database';
import { BOX_ITEM_IDS } from '../constants/giftConstants';
import { SR_GIFT_MATERIAL_ID, SSR_GIFT_MATERIAL_ID, type GiftRarity } from '../../types/resource';

type GiftForm = Pick<FormRecord, 'giftFormData' | 'boxFormData' | 'nonFavorGiftsMap'>;
type GiftQuantities = Record<string | number, number>;
type RarityLookup = (id: number) => string | undefined;
type RarityCounts = Record<GiftRarity, number>;

const aggregateIds: Record<GiftRarity, number> = {
  SR: SR_GIFT_MATERIAL_ID,
  SSR: SSR_GIFT_MATERIAL_ID,
};

function positiveQuantity(quantity: number | undefined): number {
  return typeof quantity === 'number' && Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
}

function addQuantities(
  totals: Record<number, number>,
  source: GiftQuantities | undefined,
  includes: (id: number) => boolean,
): void {
  for (const [key, amount] of Object.entries(source ?? {})) {
    const id = Number(key);
    const quantity = positiveQuantity(amount);
    if (!Number.isSafeInteger(id) || id <= 0 || !quantity || !includes(id)) continue;
    totals[id] = (totals[id] ?? 0) + quantity;
  }
}

/** Actual gift IDs moved to the box map during conversion are still reserved. */
export function getBondConversionReservations(
  boxes?: Record<string, number>,
): Record<number, number> {
  const totals: Record<number, number> = {};
  addQuantities(totals, boxes, (id) => !BOX_ITEM_IDS.has(id));
  return totals;
}

/** Returns item reservations; the synthetic rarity totals have no inventory ID. */
export function getBondGiftReservations(form?: GiftForm): Record<number, number> {
  const totals: Record<number, number> = {};
  const isItem = (id: number) => id !== SR_GIFT_MATERIAL_ID && id !== SSR_GIFT_MATERIAL_ID;
  addQuantities(totals, form?.giftFormData, isItem);
  addQuantities(totals, form?.nonFavorGiftsMap, isItem);
  addQuantities(totals, form?.boxFormData, isItem);
  return totals;
}

/** Read the saved aggregates as the direct-gift total, including legacy plans. */
export function getNonFavorGiftCounts(
  boxes: Record<string, number> | undefined,
  gifts: Record<number, number> | undefined,
  getRarity: RarityLookup,
): { named: RarityCounts; unassigned: RarityCounts; total: RarityCounts } {
  const named: RarityCounts = { SR: 0, SSR: 0 };
  for (const [key, amount] of Object.entries(gifts ?? {})) {
    const id = Number(key);
    const quantity = positiveQuantity(amount);
    if (!Number.isSafeInteger(id) || id <= 0 || !quantity || BOX_ITEM_IDS.has(id)) continue;
    const rarity = getRarity(id);
    if (rarity === 'SR' || rarity === 'SSR') named[rarity] += quantity;
  }

  const total: RarityCounts = { SR: 0, SSR: 0 };
  const unassigned: RarityCounts = { SR: 0, SSR: 0 };
  for (const rarity of ['SR', 'SSR'] as const) {
    const saved = boxes?.[aggregateIds[rarity]];
    total[rarity] = saved === undefined ? named[rarity] : positiveQuantity(saved);
    unassigned[rarity] = Math.max(0, total[rarity] - named[rarity]);
  }

  return { named, unassigned, total };
}

/** Project the synthetic box quantities for bond EXP without changing the saved map. */
export function getBondGiftBoxQuantities(
  boxes: Record<string, number> | undefined,
  gifts: Record<number, number> | undefined,
  getRarity: RarityLookup,
): Record<string, number> {
  const { total } = getNonFavorGiftCounts(boxes, gifts, getRarity);
  const quantities = { ...boxes };
  for (const rarity of ['SR', 'SSR'] as const) {
    const id = aggregateIds[rarity];
    if (total[rarity] > 0 || quantities[id] !== undefined) quantities[id] = total[rarity];
  }
  return quantities;
}
