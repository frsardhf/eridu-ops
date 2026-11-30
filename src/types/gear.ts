// Define equipment types
export type EquipmentType =
  'Hat' | 'Gloves' | 'Shoes' | 'Bag' | 'Badge' | 'Hairpin' | 'Charm' | 'Watch' | 'Necklace';

const EQUIPMENT_SLOT_UNLOCK_LEVELS = [1, 10, 20];

export function getEquipmentSlotUnlockLevel(slotIndex: number): number {
  return EQUIPMENT_SLOT_UNLOCK_LEVELS[slotIndex] ?? 1;
}

interface EquipmentLevel {
  current: number; // 0 = unequipped
  target: number;
}

export interface GradeLevels {
  current?: number;
  target?: number;
}

export type EquipmentLevels = {
  [key in EquipmentType]?: EquipmentLevel;
};

export interface ExclusiveWeaponLevels {
  current?: number; // Undefined when the current level is unknown.
}

export interface GradeInfos {
  owned?: number;
  price?: number;
  purchasable?: number;
}

export interface ExclusiveGearLevel {
  current?: number; // 0 = unequipped, 1 = T1, 2 = T2
  target?: number;
}

export interface StudentGear {
  Released: (boolean | number)[]; // Japan, Global, China
  StatType: string[]; // e.g., ["AttackPower", "MaxHP"]
  StatValue: number[][]; // Stats per tier [[T1 values], [T2 values]]
  TierUpMaterial: number[][]; // [[materialId1, materialId2, ...], ...]
  TierUpMaterialAmount: number[][]; // [[qty1, qty2, ...], ...]
  Name: string; // Gear name
  Desc: string; // Gear description
  Icon: string; // Icon name
}
