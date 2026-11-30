import { SortDirection, SortOption } from '@/types/header';
import { StudentProps } from '@/types/student';
import { StudentFilters, isFiltersEmpty } from '@/types/filter';
import type { FormRecord } from '@/lib/db/database';
import { getRecordedExclusiveWeaponLevel } from '@/lib/db/normalizeStudentForm';
import { getExclusiveWeaponMaxLevel } from '@/lib/constants/gameConstants';
import type { GameServer } from '@/types/server';
import type { SkillLevels, PotentialLevels } from '@/types/upgrade';
import {
  getStudentAvailability,
  isScanUpgradeReady,
  isUpcomingOnServer,
} from './studentAvailabilityUtils';
import { isFutureStudentPlan } from './studentPlanningUtils';

export interface StudentSplit {
  owned: StudentProps[];
  unowned: StudentProps[];
}

type ResolveCategory = 'School' | 'Club';

interface SortStudentsParams {
  students: StudentProps[];
  pinnedStudentIds: string[];
  searchQuery: string;
  sortOption: SortOption;
  sortDirection: SortDirection;
  isPinnedMode: boolean;
  studentStore: Record<number, FormRecord>;
  resolveLocalized?: (category: ResolveCategory, key?: string) => string;
  filters?: StudentFilters;
  server?: GameServer;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase();
}

// Investment sort key: total of `current` across a {current, target} level map
// (skillLevels, potentialLevels all share that shape).
function sumCurrentLevels(levels?: SkillLevels | PotentialLevels): number {
  if (!levels) return 0;
  let total = 0;
  for (const level of Object.values(levels)) total += level?.current ?? 0;
  return total;
}

// Equipment differs from skills/potentials: `equipmentLevels` carries tier-1
// defaults for types the student doesn't actually use (see StudentCard's
// investment calc), so summing every key would let an 8/8/8 unit with phantom
// entries tie a clean 9/9/9. Sum only the student's real slots, matching the card.
function sumEquipmentLevels(
  student: StudentProps,
  levels?: Record<string, { current?: number }>,
): number {
  if (!levels || !student.Equipment) return 0;
  let total = 0;
  for (const type of student.Equipment) total += levels[type]?.current ?? 0;
  return total;
}

export function studentMatchesQuery(student: StudentProps, query: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  return normalizeText(student.Name || '').includes(q);
}

function toComparableValue(
  student: StudentProps,
  option: SortOption,
  studentStore: Record<number, FormRecord>,
  resolveLocalized?: (category: ResolveCategory, key?: string) => string,
): number | string | null {
  switch (option) {
    case 'name':
      return student.Name ?? '';
    case 'default':
      return student.DefaultOrder ?? 0;
    case 'bond':
      return studentStore[student.Id]?.bondDetailData?.currentBond ?? 0;
    case 'level':
      return studentStore[student.Id]?.characterLevels?.current ?? 1;
    case 'grade':
      return studentStore[student.Id]?.gradeLevels?.current ?? student.StarGrade ?? 0;
    case 'exclusiveWeapon': {
      const form = studentStore[student.Id];
      const cap = getExclusiveWeaponMaxLevel(form?.gradeLevels?.current ?? student.StarGrade);
      return cap > 0 ? (getRecordedExclusiveWeaponLevel(form) ?? null) : null;
    }
    case 'equipment':
      return sumEquipmentLevels(student, studentStore[student.Id]?.equipmentLevels);
    case 'skill':
      return sumCurrentLevels(studentStore[student.Id]?.skillLevels);
    case 'potential':
      return sumCurrentLevels(studentStore[student.Id]?.potentialLevels);
    case 'school':
      return resolveLocalized?.('School', student.School) || student.School || '';
    case 'club':
      return resolveLocalized?.('Club', student.Club) || student.Club || '';
    case 'id':
    default:
      return Number(student.Id) || 0;
  }
}

function compareStudents(
  a: StudentProps,
  b: StudentProps,
  option: SortOption,
  direction: SortDirection,
  studentStore: Record<number, FormRecord>,
  resolveLocalized?: (category: ResolveCategory, key?: string) => string,
): number {
  const aValue = toComparableValue(a, option, studentStore, resolveLocalized);
  const bValue = toComparableValue(b, option, studentStore, resolveLocalized);

  // Keep unknown and unequipped weapon levels last in either direction.
  if (aValue === null || bValue === null) return Number(aValue === null) - Number(bValue === null);

  let comparison: number;
  if (typeof aValue === 'string' || typeof bValue === 'string') {
    comparison = String(aValue).localeCompare(String(bValue));
  } else {
    comparison = aValue - bValue;
  }

  return direction === 'asc' ? comparison : -comparison;
}

// Unarmed and SpecialArmor are the same in-game defense category
const UNARMED_ALIASES = new Set(['Unarmed', 'SpecialArmor']);

function applyStudentFilters(students: StudentProps[], filters: StudentFilters): StudentProps[] {
  return students.filter((student) => {
    if (filters.squadType.length && !filters.squadType.includes(student.SquadType)) return false;
    if (filters.starGrade.length && !filters.starGrade.includes(student.StarGrade)) return false;
    if (filters.bulletType.length && !filters.bulletType.includes(student.BulletType)) return false;
    if (filters.armorType.length) {
      // Treat Unarmed and SpecialArmor as the same armor category
      const studentArmor = student.ArmorType;
      const filterSet = new Set(filters.armorType);
      const unarmedSelected = filterSet.has('Unarmed') || filterSet.has('SpecialArmor');
      const matches =
        filterSet.has(studentArmor) || (unarmedSelected && UNARMED_ALIASES.has(studentArmor));
      if (!matches) return false;
    }
    if (filters.school.length && !filters.school.includes(student.School)) return false;
    if (filters.equipment.length && !filters.equipment.every((e) => student.Equipment?.includes(e)))
      return false;
    if (filters.availability.length) {
      const avail = getStudentAvailability(student);
      if (!filters.availability.includes(avail)) return false;
    }
    return true;
  });
}

function byBondDesc(studentStore: Record<number, FormRecord>) {
  return (a: StudentProps, b: StudentProps) =>
    (studentStore[b.Id]?.bondDetailData?.currentBond ?? 0) -
    (studentStore[a.Id]?.bondDetailData?.currentBond ?? 0);
}

export function sortStudentsWithPins({
  students,
  pinnedStudentIds,
  searchQuery,
  sortOption,
  sortDirection,
  isPinnedMode,
  studentStore,
  resolveLocalized,
}: SortStudentsParams): StudentProps[] {
  const normalizedQuery = normalizeText(searchQuery || '');

  const filtered = normalizedQuery
    ? students.filter((s) => normalizeText(s.Name || '').includes(normalizedQuery))
    : students;

  if (isPinnedMode) {
    // Pinned mode: pinned group first then unpinned, both sorted by bond desc.
    const pinnedSet = new Set(pinnedStudentIds);
    const pinned: StudentProps[] = [];
    const unpinned: StudentProps[] = [];
    filtered.forEach((s) => (pinnedSet.has(String(s.Id)) ? pinned : unpinned).push(s));
    const cmp = byBondDesc(studentStore);
    return [...pinned.sort(cmp), ...unpinned.sort(cmp)];
  }

  // Normal mode: flat list sorted by the selected option (no pinned priority).
  return filtered
    .slice()
    .sort((a, b) =>
      compareStudents(a, b, sortOption, sortDirection, studentStore, resolveLocalized),
    );
}

/**
 * Splits students into owned/unowned groups then sorts each independently.
 */
export function splitAndSortStudents(params: SortStudentsParams): StudentSplit {
  const students =
    params.filters && !isFiltersEmpty(params.filters)
      ? applyStudentFilters(params.students, params.filters)
      : params.students;

  const allOwned: StudentProps[] = [];
  const allUnowned: StudentProps[] = [];
  const planning = params.filters?.planning;
  const showFuturePlans = planning?.includes('future');
  const showMysticUnlock = planning?.includes('unlockMystic');
  const showFourthGear = planning?.includes('fourthGear');
  const showWeaponBelowCap = planning?.includes('weaponBelowCap');
  for (const s of students) {
    const form = params.studentStore[s.Id];
    const isOwned = form?.isOwned !== false;
    if (showFuturePlans || showMysticUnlock || showFourthGear || showWeaponBelowCap) {
      const level = showWeaponBelowCap ? getRecordedExclusiveWeaponLevel(form) : undefined;
      const matchesWeaponBelowCap =
        level !== undefined &&
        level < getExclusiveWeaponMaxLevel(form?.gradeLevels?.current ?? s.StarGrade);
      const availability = form?.scanObservation?.availability;
      const fourthGearTier = form?.exclusiveGearLevel?.current;
      const matchesReadyUpgrade =
        isOwned &&
        ((showMysticUnlock && isScanUpgradeReady('unlockMystic', availability, fourthGearTier)) ||
          (showFourthGear && isScanUpgradeReady('fourthGear', availability, fourthGearTier)) ||
          matchesWeaponBelowCap) &&
        !isUpcomingOnServer(s, params.server ?? 'global');
      const matchesFuturePlan = showFuturePlans && isFutureStudentPlan(form);
      if (!matchesReadyUpgrade && !matchesFuturePlan) continue;
    }
    (isOwned ? allOwned : allUnowned).push(s);
  }

  return {
    owned: sortStudentsWithPins({ ...params, students: allOwned }),
    unowned: sortStudentsWithPins({ ...params, students: allUnowned }),
  };
}
