import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type {
  StudentScanImportPreview,
  StudentScanImportResult,
} from '../../services/studentScanImportService';

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  scope: vi.fn(),
  apply: vi.fn(),
  catalog: vi.fn(),
  cache: vi.fn(),
  costs: vi.fn(),
}));
vi.mock('../../services/studentScanImportService', () => ({
  previewStudentScan: mocks.preview,
  scopeStudentScanPreview: mocks.scope,
  applyStudentScan: mocks.apply,
}));
vi.mock('../../services/dbService', () => ({ getAllStudentsAsRecord: mocks.catalog }));
vi.mock('../../stores/studentStore', () => ({ batchSetStudentData: mocks.cache }));
vi.mock('../../utils/materialUtils', () => ({ preloadAllStudentsData: mocks.costs }));

import { useStudentScanImport } from '../useStudentScanImport';

beforeEach(() => vi.clearAllMocks());

describe('student scan import hook', () => {
  it('unwraps the base preview when preparing a field scope', () => {
    const preview: StudentScanImportPreview = { students: [], warnings: [], skippedRows: 0 };
    const scoped = { ...preview };
    mocks.scope.mockReturnValue(scoped);

    const hook = useStudentScanImport();
    expect(hook.scopeScanPreview(ref(preview).value, ['bond'])).toBe(scoped);
    expect(mocks.scope).toHaveBeenCalledExactlyOnceWith(preview, ['bond']);
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('unwraps reactive previews and refreshes card and cost caches only after commit', async () => {
    const preview: StudentScanImportPreview = { students: [], warnings: [], skippedRows: 0 };
    const records = { 10000: { studentId: 10000, characterLevels: { current: 80, target: 90 } } };
    const result: StudentScanImportResult = {
      updatedStudentIds: [10000],
      skippedStudentIds: [],
      updatedRecords: records,
    };
    const catalog = { 10000: { Id: 10000 } };
    mocks.preview.mockResolvedValue(preview);
    mocks.apply.mockImplementation(async (candidate, selected) => {
      expect(candidate).toBe(preview);
      expect(selected).toEqual([10000]);
      expect(mocks.cache).not.toHaveBeenCalled();
      return result;
    });
    mocks.catalog.mockResolvedValue(catalog);
    const hook = useStudentScanImport();
    const reactivePreview = ref(await hook.previewScan('scan JSON'));
    expect(await hook.applyScan(reactivePreview.value, [10000])).toBe(result);
    expect(mocks.preview).toHaveBeenCalledWith('scan JSON');
    expect(mocks.cache).toHaveBeenCalledWith(records);
    expect(mocks.costs).toHaveBeenCalledWith(catalog, records);
  });

  it('does not touch reactive caches for an empty result or a failed commit', async () => {
    const hook = useStudentScanImport();
    const preview: StudentScanImportPreview = { students: [], warnings: [], skippedRows: 0 };
    mocks.apply.mockResolvedValue({
      updatedStudentIds: [],
      skippedStudentIds: [10000],
      updatedRecords: {},
    });
    await hook.applyScan(preview, [10000]);
    mocks.apply.mockRejectedValueOnce(new Error('Quota failed'));
    await expect(hook.applyScan(preview, [10000])).rejects.toThrow('Quota failed');
    expect(mocks.cache).not.toHaveBeenCalled();
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(mocks.costs).not.toHaveBeenCalled();
  });
});
