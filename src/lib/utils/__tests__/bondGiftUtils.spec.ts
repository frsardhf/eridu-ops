import { describe, expect, it } from 'vitest';
import {
  SELECTOR_BOX_ID,
  SR_GIFT_MATERIAL_ID,
  SSR_GIFT_MATERIAL_ID,
  YELLOW_STONE_ID,
} from '../../../types/resource';
import {
  getBondConversionReservations,
  getBondGiftBoxQuantities,
  getBondGiftReservations,
  getNonFavorGiftCounts,
} from '../bondGiftUtils';

const rarityById: Record<number, string> = { 5001: 'SR', 5996: 'SSR' };
const getRarity = (id: number) => rarityById[id];

describe('bond gift reservations', () => {
  it('combines exact gift IDs and keeps real boxes and conversion inputs', () => {
    const boxes = {
      5001: 2,
      [SR_GIFT_MATERIAL_ID]: 7,
      [SSR_GIFT_MATERIAL_ID]: 3,
      [SELECTOR_BOX_ID]: 1,
      [YELLOW_STONE_ID]: 2,
      99999: 1,
    };
    const form = {
      giftFormData: { 5010: 4, 5001: 1 },
      nonFavorGiftsMap: { 5001: 3, 5996: 1, 5002: 0, 5003: -1 },
      boxFormData: boxes,
    };

    expect(getBondGiftReservations(form)).toEqual({
      5001: 6,
      5010: 4,
      5996: 1,
      [SELECTOR_BOX_ID]: 1,
      [YELLOW_STONE_ID]: 2,
      99999: 1,
    });
    expect(getBondConversionReservations(boxes)).toEqual({ 5001: 2, 99999: 1 });
  });
});

describe('bond gift EXP projection', () => {
  it('preserves aggregate totals and excludes converted gifts from direct gifts', () => {
    const boxes = { 5001: 2, [SR_GIFT_MATERIAL_ID]: 7, [SELECTOR_BOX_ID]: 1 };
    const gifts = { 5001: 3 };
    expect(getNonFavorGiftCounts(boxes, gifts, getRarity)).toEqual({
      named: { SR: 3, SSR: 0 },
      unassigned: { SR: 4, SSR: 0 },
      total: { SR: 7, SSR: 0 },
    });
    expect(getBondGiftBoxQuantities(boxes, gifts, getRarity)).toEqual(boxes);
  });

  it('uses named gifts for missing totals while honoring explicit zero', () => {
    const gifts = { 5001: 3, 5996: 2 };
    expect(getBondGiftBoxQuantities(undefined, gifts, getRarity)).toEqual({
      [SR_GIFT_MATERIAL_ID]: 3,
      [SSR_GIFT_MATERIAL_ID]: 2,
    });
    expect(getBondGiftBoxQuantities({ [SSR_GIFT_MATERIAL_ID]: 0 }, gifts, getRarity)).toEqual({
      [SR_GIFT_MATERIAL_ID]: 3,
      [SSR_GIFT_MATERIAL_ID]: 0,
    });
  });

  it('leaves unknown named IDs reserved and preserves saved EXP without their metadata', () => {
    const boxes = { [SR_GIFT_MATERIAL_ID]: 4, [SSR_GIFT_MATERIAL_ID]: 2 };
    const gifts = { 90001: 2 };
    expect(getNonFavorGiftCounts(boxes, gifts, getRarity)).toEqual({
      named: { SR: 0, SSR: 0 },
      unassigned: { SR: 4, SSR: 2 },
      total: { SR: 4, SSR: 2 },
    });
    expect(getBondGiftBoxQuantities(boxes, gifts, getRarity)).toEqual(boxes);
    expect(getBondGiftReservations({ boxFormData: boxes, nonFavorGiftsMap: gifts })).toEqual({
      90001: 2,
    });
  });
});
