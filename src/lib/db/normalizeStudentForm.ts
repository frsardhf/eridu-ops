import type { FormRecord } from './database';
import { getExclusiveWeaponMaxLevel, MAX_GRADE } from '../constants/gameConstants';

export function getRecordedExclusiveWeaponLevel(record?: FormRecord): number | undefined {
  const level = record?.exclusiveWeaponLevels
    ? record.exclusiveWeaponLevels.current
    : record?.scanObservation?.weaponLevel;
  if (level === undefined || !Number.isInteger(level)) return undefined;
  return level >= 1 && level <= getExclusiveWeaponMaxLevel(MAX_GRADE) ? level : undefined;
}

/** Promote old scan-only weapon levels without replacing a newer current value. */
export function normalizeStudentForm(record: FormRecord): FormRecord {
  const observation = record.scanObservation;
  const hasLegacyLevel = observation && Object.hasOwn(observation, 'weaponLevel');
  const level = getRecordedExclusiveWeaponLevel(record);
  if (!hasLegacyLevel && (!record.exclusiveWeaponLevels || level !== undefined)) return record;

  const normalized = { ...record };
  if (level === undefined) delete normalized.exclusiveWeaponLevels;
  else normalized.exclusiveWeaponLevels = { current: level };
  if (hasLegacyLevel) {
    const { weaponLevel: _legacy, ...metadata } = observation;
    normalized.scanObservation = metadata;
  }
  return normalized;
}
