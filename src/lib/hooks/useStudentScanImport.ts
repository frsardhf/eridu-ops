import { toRaw } from 'vue';
import {
  previewStudentScan,
  scopeStudentScanPreview,
  applyStudentScan,
  type StudentScanImportPreview,
  type StudentScanImportResult,
} from '../services/studentScanImportService';
import type { StudentScanCategory } from '../constants/studentScanFields';
import { getAllStudentsAsRecord } from '../services/dbService';
import { batchSetStudentData } from '../stores/studentStore';
import { preloadAllStudentsData } from '../utils/materialUtils';

export type {
  StudentScanImportPreview,
  StudentScanImportResult,
} from '../services/studentScanImportService';

/** Browser-local scan import facade; refreshes cards and calculated plan costs after commit. */
export function useStudentScanImport() {
  async function previewScan(text: string): Promise<StudentScanImportPreview> {
    return previewStudentScan(text);
  }

  function scopeScanPreview(
    preview: StudentScanImportPreview,
    categories: readonly StudentScanCategory[],
  ): StudentScanImportPreview {
    return scopeStudentScanPreview(toRaw(preview), categories);
  }

  async function applyScan(
    preview: StudentScanImportPreview,
    selectedStudentIds: number[],
  ): Promise<StudentScanImportResult> {
    const result = await applyStudentScan(toRaw(preview), selectedStudentIds);
    if (result.updatedStudentIds.length > 0) {
      batchSetStudentData(result.updatedRecords);
      const students = await getAllStudentsAsRecord();
      preloadAllStudentsData(students, result.updatedRecords);
    }
    return result;
  }

  return { previewScan, scopeScanPreview, applyScan };
}
