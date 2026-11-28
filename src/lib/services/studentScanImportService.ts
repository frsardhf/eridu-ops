import { db, type FormRecord, type PlanHistoryChange } from '../db/database';
import { getPrimaryStudentId } from '../constants/linkedStudents';
import {
  MAX_BOND_LEVEL,
  MAX_EXCLUSIVE_GEAR_LEVEL,
  MAX_EX_SKILL_LEVEL,
  MAX_GRADE,
  MAX_LEVEL,
  MAX_POTENTIAL_LEVEL,
  MAX_SKILL_LEVEL,
  WEAPON_STAR_THRESHOLD,
} from '../constants/gameConstants';
import { buildDefaultFormData } from './studentFormService';
import { recordPlanHistoryEvent } from './planHistoryService';
import type { StudentProps } from '@/types/student';
import type { EquipmentType } from '@/types/gear';
import type { PotentialType, SkillType } from '@/types/upgrade';

type DisplayValue = number | boolean | string;
type Availability = NonNullable<NonNullable<FormRecord['scanObservation']>['availability']>;

export interface StudentScanImportChange {
  field: string;
  before: DisplayValue | null;
  after: DisplayValue;
}

export interface StudentScanImportPreview {
  students: Array<{
    studentId: number;
    name: string;
    observedAt: string;
    changes: StudentScanImportChange[];
    warnings: string[];
    canApply: boolean;
  }>;
  warnings: string[];
  skippedRows: number;
}

export interface StudentScanImportResult {
  updatedStudentIds: number[];
  skippedStudentIds: number[];
  updatedRecords: Record<number, FormRecord>;
}

interface Observation {
  student: StudentProps;
  observedAt: string;
  values: Record<string, number>;
  availability: Partial<Omit<Availability, 'observedAt'>>;
  warnings: string[];
}

interface PreparedRow {
  observation: Observation;
  before: FormRecord | undefined;
  canApply: boolean;
}

type ScanApplyMode = 'full' | 'recruitment';

// Keep validated source data separate from the editable preview shown by the UI.
const preparedPreviews = new WeakMap<StudentScanImportPreview, PreparedRow[]>();

const SKILLS: Array<[string, SkillType]> = [
  ['ex', 'Ex'],
  ['basic', 'Public'],
  ['passive', 'Passive'],
  ['sub', 'ExtraPassive'],
];
const POTENTIALS: Array<[string, PotentialType]> = [
  ['talent_atk', 'attack'],
  ['talent_hp', 'maxhp'],
  ['talent_healing', 'healpower'],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function timestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  if (!match || !Number.isFinite(Date.parse(value))) return null;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() + 1 !== Number(month) ||
    date.getUTCDate() !== Number(day)
  )
    return null;
  return new Date(value).toISOString();
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, i) => sameValue(value, right[i]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]))
  );
}

function parseObservation(
  row: Record<string, unknown>,
  student: StudentProps,
  maxTiers: Map<string, number>,
): Observation | null {
  const observedAt = timestamp(row.observedAt);
  if (!observedAt || !isRecord(row.current)) return null;
  if (
    row.missing !== undefined &&
    (!Array.isArray(row.missing) || !row.missing.every((key) => typeof key === 'string'))
  )
    return null;
  if (row.conflicts !== undefined && !isRecord(row.conflicts)) return null;
  const missing = new Set<string>((row.missing as string[] | undefined) ?? []);
  const conflicts = isRecord(row.conflicts) ? row.conflicts : {};
  const current = row.current;
  const observation: Observation = {
    student,
    observedAt,
    values: {},
    availability: {},
    warnings: [],
  };
  const blocked = (...keys: string[]) =>
    keys.some((key) => missing.has(key) || Object.hasOwn(conflicts, key));

  for (const key of Object.keys(conflicts)) {
    observation.warnings.push(`Conflicting ${key} was ignored.`);
  }

  function read(key: string, min: number, max: number) {
    if (blocked(key) || !Object.hasOwn(current, key)) return;
    const value = current[key];
    if (isInteger(value, min, max)) observation.values[key] = value;
    else
      observation.warnings.push(
        `Invalid ${key} was ignored (expected an integer from ${min} to ${max}).`,
      );
  }

  read('level', 1, MAX_LEVEL);
  read('bond', 1, MAX_BOND_LEVEL);
  read('star', Math.max(1, student.StarGrade), WEAPON_STAR_THRESHOLD);
  read('ue', 1, MAX_GRADE - WEAPON_STAR_THRESHOLD);
  read('ue_level', 1, 100);
  read('gear_bond', 1, MAX_EXCLUSIVE_GEAR_LEVEL);
  for (const [key, type] of SKILLS) {
    const fallback = type === 'Ex' ? MAX_EX_SKILL_LEVEL : MAX_SKILL_LEVEL;
    const catalogMax = student.Skills?.[type]?.Parameters?.[0]?.length;
    read(key, 1, catalogMax || fallback);
  }
  for (const [key] of POTENTIALS) read(key, 0, MAX_POTENTIAL_LEVEL);
  for (let index = 0; index < 3; index++) {
    const key = `gear${index + 1}`;
    const type = student.Equipment?.[index];
    const max = type ? maxTiers.get(type) : undefined;
    if (max !== undefined) read(key, 1, max);
    else if (!blocked(key) && Object.hasOwn(current, key))
      observation.warnings.push(
        `No catalog equipment tier is available for ${key}; it was ignored.`,
      );
  }

  if (
    observation.values.ue !== undefined &&
    observation.values.star !== undefined &&
    observation.values.star < WEAPON_STAR_THRESHOLD
  ) {
    delete observation.values.ue;
    delete observation.values.star;
    observation.warnings.push(
      'Student stars and weapon stars contradict each other; both were ignored.',
    );
  }

  if (row.availability !== undefined && !isRecord(row.availability)) {
    observation.warnings.push('Invalid availability data was ignored.');
  } else if (isRecord(row.availability)) {
    const availability = row.availability;
    if (
      Object.hasOwn(availability, 'unlockMystic') &&
      !blocked('availability', 'unlockMystic', 'mystic_marker', 'availability.unlockMystic')
    ) {
      if (typeof availability.unlockMystic === 'boolean')
        observation.availability.unlockMystic = availability.unlockMystic;
      else observation.warnings.push('Invalid unlockMystic availability was ignored.');
    }
    if (
      Object.hasOwn(availability, 'fourthGear') &&
      !blocked('availability', 'fourthGear', 'gear4_state', 'availability.fourthGear')
    ) {
      const value = availability.fourthGear;
      if (value === 'empty' || value === 'available' || value === 'equipped' || value === 'unknown')
        observation.availability.fourthGear = value;
      else observation.warnings.push('Invalid fourthGear availability was ignored.');
    }
  }
  if (
    observation.values.gear_bond !== undefined &&
    (observation.availability.fourthGear === 'empty' ||
      observation.availability.fourthGear === 'available')
  ) {
    delete observation.values.gear_bond;
    delete observation.availability.fourthGear;
    observation.warnings.push(
      'Fourth gear tier and availability contradict each other; both were ignored.',
    );
  }
  return observation;
}

function mergeObservation(
  observation: Observation,
  existing: FormRecord | undefined,
  mode: ScanApplyMode,
) {
  const { student, values, observedAt } = observation;
  const next: FormRecord = structuredClone(existing ?? buildDefaultFormData(student));
  next.studentId = student.Id;
  const changes: StudentScanImportChange[] = [];
  function change(field: string, before: DisplayValue | undefined | null, after: DisplayValue) {
    if (before !== after) changes.push({ field, before: before ?? null, after });
  }
  if (next.isOwned === false) {
    change('isOwned', false, true);
    next.isOwned = true;
  }
  if (mode === 'recruitment' && next.scanObservation) {
    next.scanObservation.recruitmentConfirmed = true;
    return { next, changes };
  }

  function pair(value: number, previous?: { current?: number; target?: number }) {
    return {
      current: value,
      target: Math.max(value, previous?.target ?? previous?.current ?? value),
    };
  }
  if (values.level !== undefined) {
    change('level', next.characterLevels?.current, values.level);
    next.characterLevels = pair(values.level, next.characterLevels);
  }
  if (values.bond !== undefined) {
    const previous = next.bondDetailData;
    change('bond', previous?.currentBond, values.bond);
    next.bondDetailData = {
      ...previous,
      currentBond: values.bond,
      // Screenshot does not expose within-level EXP; retain it only if the level is unchanged.
      currentBondExp: previous?.currentBond === values.bond ? previous?.currentBondExp : 0,
      targetBond:
        previous?.targetBond == null
          ? previous?.targetBond
          : Math.max(values.bond, previous.targetBond),
      ...(previous?.targetBond != null && previous.targetBond < values.bond
        ? { targetBondExp: 0 }
        : {}),
    };
  }
  for (const [key, type] of SKILLS) {
    if (values[key] === undefined) continue;
    const levels = next.skillLevels ?? structuredClone(buildDefaultFormData(student).skillLevels);
    change(key, levels[type]?.current, values[key]);
    levels[type] = pair(values[key], levels[type]);
    next.skillLevels = levels;
  }
  for (const [key, type] of POTENTIALS) {
    if (values[key] === undefined) continue;
    const levels =
      next.potentialLevels ?? structuredClone(buildDefaultFormData(student).potentialLevels);
    change(key, levels[type]?.current, values[key]);
    levels[type] = pair(values[key], levels[type]);
    next.potentialLevels = levels;
  }
  for (let index = 0; index < 3; index++) {
    const key = `gear${index + 1}`;
    if (values[key] === undefined) continue;
    const type = student.Equipment[index] as EquipmentType;
    const levels = next.equipmentLevels ?? {};
    change(key, levels[type]?.current, values[key]);
    levels[type] = pair(values[key], levels[type]);
    next.equipmentLevels = levels;
  }
  let grade: number | undefined;
  if (values.ue !== undefined) grade = WEAPON_STAR_THRESHOLD + values.ue;
  else if (values.star !== undefined) {
    // No weapon badge is an unread value, not proof that a known weapon was removed.
    grade =
      (next.gradeLevels?.current ?? 0) > WEAPON_STAR_THRESHOLD
        ? next.gradeLevels?.current
        : values.star;
  }
  if (grade !== undefined) {
    change('grade', next.gradeLevels?.current, grade);
    next.gradeLevels = pair(grade, next.gradeLevels);
  }
  if (values.gear_bond !== undefined) {
    change('gear_bond', next.exclusiveGearLevel?.current, values.gear_bond);
    next.exclusiveGearLevel = pair(values.gear_bond, next.exclusiveGearLevel);
  }
  const previousObservation = next.scanObservation;
  next.scanObservation = { ...previousObservation, observedAt, recruitmentConfirmed: true };
  if (values.ue_level !== undefined) {
    change('ue_level', previousObservation?.weaponLevel, values.ue_level);
    next.scanObservation.weaponLevel = values.ue_level;
  }
  const previousAvailabilityTime = timestamp(previousObservation?.availability?.observedAt);
  if (
    Object.keys(observation.availability).length > 0 &&
    (previousAvailabilityTime === null ||
      Date.parse(observedAt) > Date.parse(previousAvailabilityTime))
  ) {
    // A snapshot date applies only to indicators actually seen in that snapshot.
    const availability = { ...observation.availability, observedAt };
    if (observation.availability.unlockMystic !== undefined)
      change(
        'mystic_marker',
        previousObservation?.availability?.unlockMystic,
        observation.availability.unlockMystic,
      );
    if (observation.availability.fourthGear !== undefined)
      change(
        'gear4_state',
        previousObservation?.availability?.fourthGear,
        observation.availability.fourthGear,
      );
    next.scanObservation.availability = availability;
  }
  if (changes.length === 0) change('observedAt', previousObservation?.observedAt, observedAt);
  return { next, changes };
}

function getApplyMode(observedAt: string, existing: FormRecord | undefined): ScanApplyMode | null {
  const previous = timestamp(existing?.scanObservation?.observedAt);
  if (previous === null || Date.parse(observedAt) > Date.parse(previous)) return 'full';
  if (
    previous === observedAt &&
    existing?.isOwned === false &&
    !existing.scanObservation?.recruitmentConfirmed
  ) {
    // Reuse a previously imported scan to repair recruitment without replaying its values.
    return 'recruitment';
  }
  return null;
}

function withoutObservationTimes(record: FormRecord): FormRecord {
  const result = structuredClone(record);
  if (!result.scanObservation) return result;
  const {
    observedAt: _observedAt,
    recruitmentConfirmed: _recruitmentConfirmed,
    availability,
    ...rest
  } = result.scanObservation;
  const cleanAvailability = availability
    ? (() => {
        const { observedAt: _availabilityTime, ...value } = availability;
        return value;
      })()
    : undefined;
  const comparable = {
    ...rest,
    ...(cleanAvailability && Object.keys(cleanAvailability).length > 0
      ? { availability: cleanAvailability }
      : {}),
  };
  delete result.scanObservation;
  // Used only for equality; the stored record always retains required timestamps.
  if (Object.keys(comparable).length > 0) Object.assign(result, { scanObservation: comparable });
  return result;
}

/** Parses scanner v1 JSON without writing forms, inventory, or settings. */
export async function previewStudentScan(text: string): Promise<StudentScanImportPreview> {
  if (text.length > 10_000_000) throw new Error('Student scan JSON is too large.');
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  if (
    !isRecord(input) ||
    input.schemaVersion !== 1 ||
    !Array.isArray(input.characters) ||
    (input.format !== undefined && input.format !== 'eridu-ops.student-scan')
  ) {
    throw new Error('Expected an Eridu student scan with schemaVersion 1 and a characters array.');
  }
  const rows = input.characters;
  const preview: StudentScanImportPreview = { students: [], warnings: [], skippedRows: 0 };
  const prepared: PreparedRow[] = [];
  await db.transaction('r', db.students, db.equipment, db.forms, async () => {
    const [students, equipment] = await Promise.all([
      db.students.toArray(),
      db.equipment.toArray(),
    ]);
    if (students.length === 0)
      throw new Error(
        'Student catalog is unavailable. Load the student list before importing a scan.',
      );
    const catalog = new Map(students.map((student) => [student.Id, student]));
    const maxTiers = new Map<string, number>();
    for (const item of equipment) {
      if (isInteger(item.Tier, 1, 100))
        maxTiers.set(item.Category, Math.max(maxTiers.get(item.Category) ?? 0, item.Tier));
    }
    const observations: Observation[] = [];
    for (const [index, row] of rows.entries()) {
      if (!isRecord(row) || !isInteger(row.id, 1, Number.MAX_SAFE_INTEGER)) {
        preview.skippedRows++;
        preview.warnings.push(`Row ${index + 1} has no valid catalog ID and was skipped.`);
        continue;
      }
      const studentId = getPrimaryStudentId(row.id);
      const student = catalog.get(studentId);
      if (!catalog.has(row.id) || !student) {
        preview.skippedRows++;
        preview.warnings.push(`Unknown catalog ID ${row.id} was skipped.`);
        continue;
      }
      const observation = parseObservation(row, student, maxTiers);
      if (!observation) {
        preview.skippedRows++;
        preview.warnings.push(`Student ${studentId} has invalid scan metadata and was skipped.`);
        continue;
      }
      observations.push(observation);
    }
    const counts = new Map<number, number>();
    observations.forEach(({ student }) =>
      counts.set(student.Id, (counts.get(student.Id) ?? 0) + 1),
    );
    const unique = observations.filter(({ student }) => counts.get(student.Id) === 1);
    for (const [id, count] of counts) {
      if (count > 1) {
        preview.skippedRows += count;
        preview.warnings.push(
          `Duplicate rows for student ${id} were skipped; import one observation per student.`,
        );
      }
    }
    const existing = await db.forms.bulkGet(unique.map(({ student }) => student.Id));
    unique.forEach((observation, index) => {
      const before = existing[index];
      const warnings = [...observation.warnings];
      const hasValues =
        Object.keys(observation.values).length > 0 ||
        Object.keys(observation.availability).length > 0;
      const mode = getApplyMode(observation.observedAt, before);
      if (!mode) warnings.push('An equal or newer scan observation is already stored.');
      if (!hasValues) warnings.push('No supported, unambiguous observed fields are available.');
      const canApply = mode !== null && hasValues;
      const changes = mode && hasValues ? mergeObservation(observation, before, mode).changes : [];
      if (!canApply) preview.skippedRows++;
      preview.students.push({
        studentId: observation.student.Id,
        name: observation.student.Name,
        observedAt: observation.observedAt,
        changes,
        warnings,
        canApply,
      });
      prepared.push({
        observation: structuredClone(observation),
        before: before ? structuredClone(before) : undefined,
        canApply,
      });
    });
  });
  preparedPreviews.set(preview, prepared);
  return preview;
}

/** Applies only selected, previously previewed observations in one form transaction. */
export async function applyStudentScan(
  preview: StudentScanImportPreview,
  selectedStudentIds: number[],
): Promise<StudentScanImportResult> {
  const prepared = preparedPreviews.get(preview);
  if (!prepared) throw new Error('This scan preview expired. Select the scan file again.');
  const selected = new Set(selectedStudentIds.filter((id) => Number.isSafeInteger(id)));
  const candidates = prepared.filter(({ observation }) => selected.has(observation.student.Id));
  const result: StudentScanImportResult = {
    updatedStudentIds: [],
    skippedStudentIds: [],
    updatedRecords: {},
  };
  const history: PlanHistoryChange[] = [];
  await db.transaction('rw', db.forms, async () => {
    const existing = await db.forms.bulkGet(
      candidates.map(({ observation }) => observation.student.Id),
    );
    const writes: FormRecord[] = [];
    candidates.forEach(({ observation, before, canApply }, index) => {
      const studentId = observation.student.Id;
      const current = existing[index];
      const mode = getApplyMode(observation.observedAt, current);
      // A concurrent manual edit or import requires a fresh review, not an unseen merge.
      if (!canApply || !mode || !sameValue(current, before)) {
        result.skippedStudentIds.push(studentId);
        return;
      }
      const { next } = mergeObservation(observation, current, mode);
      writes.push(next);
      result.updatedRecords[studentId] = next;
      result.updatedStudentIds.push(studentId);
      const previous = current ?? { studentId };
      if (!sameValue(withoutObservationTimes(previous), withoutObservationTimes(next))) {
        history.push({ studentId, before: previous, after: next });
      }
    });
    if (writes.length > 0) await db.forms.bulkPut(writes);
  });
  if (history.length > 0) await recordPlanHistoryEvent('bulk', history);
  return result;
}
