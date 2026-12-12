export const STUDENT_SCAN_CATEGORIES = ['level', 'bond', 'skills', 'gear'] as const;

export type StudentScanCategory = (typeof STUDENT_SCAN_CATEGORIES)[number];

export const AVAILABILITY_FIELDS = [
  ['unlockMystic', 'mystic_marker'],
  ['fourthGear', 'gear4_state'],
  ['weaponUpgrade', 'weapon_upgrade'],
] as const;

const categoryByField: Readonly<Partial<Record<string, StudentScanCategory>>> = {
  level: 'level',
  bond: 'bond',
  ex: 'skills',
  basic: 'skills',
  passive: 'skills',
  sub: 'skills',
  gear1: 'gear',
  gear2: 'gear',
  gear3: 'gear',
  gear_bond: 'gear',
  gear4_state: 'gear',
};

export function studentScanCategory(field: string): StudentScanCategory | undefined {
  return Object.hasOwn(categoryByField, field) ? categoryByField[field] : undefined;
}
