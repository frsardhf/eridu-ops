export interface ResourceProps {
  Id: number;
  Name: string;
  Rarity: string;
  Category: string;
  Quality: number;
  CraftQuality?: number;
  ExpValue?: number;
  Recipe?: number[][];
  QuantityOwned?: number;
  Icon: string;
  Tier?: number;
  Tags: string[];
  Description?: string;
  LevelUpFeedExp?: number;
  SubCategory?: string;
  /** Credit cost to craft this item (gear pieces only; absent on exp/weapon items). */
  RecipeCost?: number;
}

/**
 * CachedResource extends ResourceProps with guaranteed QuantityOwned
 * Used in the resource cache store after merging items with inventory
 */
export interface CachedResource extends ResourceProps {
  QuantityOwned: number;
}

export type InventoryLayout = 'paged' | 'continuous';

export const SECRET_TECH_NOTE_ID = 9999;

export const MATERIAL = {
  category: ['CharacterExpGrowth', 'Favor'],
  subcategory: ['Artifact', 'CDItem', 'BookItem'],
  id: ['5', '23', '2000', '2001', '2002', String(SECRET_TECH_NOTE_ID)],
};

export const SCHOOL_MATERIAL_SUBCATEGORIES = ['CDItem', 'BookItem'] as const;

export const GIFT_CATEGORY = 'Favor';

export const GENERAL_EQUIPMENT_BLUEPRINT_ID_BY_CATEGORY: Readonly<Record<string, number>> = {
  Hat: 501000,
  Gloves: 502000,
  Shoes: 503000,
  Bag: 504000,
  Badge: 505000,
  Hairpin: 506000,
  Charm: 507000,
  Watch: 508000,
  Necklace: 509000,
};

export const GENERAL_EQUIPMENT_BLUEPRINT_IDS = Object.values(
  GENERAL_EQUIPMENT_BLUEPRINT_ID_BY_CATEGORY,
);

export function isGeneralEquipmentBlueprint(id: number): boolean {
  return GENERAL_EQUIPMENT_BLUEPRINT_IDS.includes(id);
}

// Complete T1 gear has its own item IDs and no recipe cost.
const BASE_EQUIPMENT_IDS = ['1000', '2000', '3000', '4000', '5000', '6000', '7000', '8000', '9000'];

// Track complete T1 gear, T2+ blueprint pieces, enhancement stones, and general blueprints.
export const EQUIPMENT = {
  category: ['Exp'],
  recipecost: ['1500', '10000', '25000', '50000', '75000', '100000', '125000', '150000', '175000'],
  id: [...BASE_EQUIPMENT_IDS, ...GENERAL_EQUIPMENT_BLUEPRINT_IDS.map(String)],
};

export const ALL_RARITIES = ['N', 'R', 'SR', 'SSR'] as const;

export const GENERIC_GIFT_TAGS = ['BC', 'Bc', 'ew', 'DW'];

export const YELLOW_STONE_ID = 82;
export const SR_GIFT_MATERIAL_ID = 100000;
export const SELECTOR_BOX_ID = 100008;
export const SSR_GIFT_MATERIAL_ID = 100009;

export const GIFT_BOX_IDS = ['82', '100000', '100008', '100009'];

export const GIFT_BOX_EXP_VALUES = { SR: 20, SSR: 120 } as const;

export type GiftRarity = keyof typeof GIFT_BOX_EXP_VALUES;
