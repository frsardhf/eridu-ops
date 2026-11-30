import type { FormRecord } from './database';
import { normalizeStudentForm } from './normalizeStudentForm';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function decodeStudentId(value: unknown): number {
  const id = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Invalid student ID in saved forms.');
  }
  return id;
}

/** Decode either an array of saved rows or a legacy record keyed by student ID. */
export function decodeSavedStudentForms(source: unknown): FormRecord[] {
  if (source == null) return [];
  if (!Array.isArray(source) && !isRecord(source)) {
    throw new Error('Expected saved student forms in an array or object.');
  }

  const keyed = !Array.isArray(source);
  const seen = new Set<number>();
  return Object.entries(source).map(([key, row]) => {
    if (!isRecord(row)) throw new Error('Invalid row in saved student forms.');
    const { id, studentId: embedded, ...data } = row;
    const studentId = decodeStudentId(keyed ? key : (embedded ?? id));
    if (keyed && embedded != null && decodeStudentId(embedded) !== studentId) {
      throw new Error(`Saved form ${key} has a conflicting student ID.`);
    }
    if (seen.has(studentId)) throw new Error(`Duplicate saved form for student ${studentId}.`);
    seen.add(studentId);
    return normalizeStudentForm({ ...data, studentId } as FormRecord);
  });
}
