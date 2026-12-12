import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormRecord, ItemsInventoryRecord } from '@/lib/db/database';
import { applyStudentUpgrade } from '../studentUpgradeService';
import { getElephsForGrade } from '@/lib/utils/gearMaterialUtils';
import { ELIGMAS_ID } from '@/types/upgrade';

const mock = vi.hoisted(() => ({
  getForm: vi.fn(),
  putForm: vi.fn(),
  getItems: vi.fn(),
  getEquipment: vi.fn(),
  putItems: vi.fn(),
  putEquipment: vi.fn(),
  publish: vi.fn(),
  history: vi.fn(),
  transaction:
    vi.fn<(mode: string, tables: unknown[], perform: () => Promise<unknown>) => Promise<unknown>>(),
}));
vi.mock('@/lib/db/database', () => ({
  db: {
    forms: { get: mock.getForm, put: mock.putForm },
    items_inventory: { bulkGet: mock.getItems, bulkPut: mock.putItems },
    equipment_inventory: { bulkGet: mock.getEquipment, bulkPut: mock.putEquipment },
    transaction: mock.transaction,
  },
}));
vi.mock('@/lib/stores/resourceCacheStore', () => ({ publishInventoryQuantities: mock.publish }));
vi.mock('../planHistoryService', async (original) => ({
  ...(await original<typeof import('../planHistoryService')>()),
  recordPlanHistoryEvent: mock.history,
}));

const before: FormRecord = {
  studentId: 1,
  isOwned: true,
  characterLevels: { current: 20, target: 25 },
};
const progress = { characterLevels: { current: 25, target: 25 } };
const deductions = { items: { 10: 2 }, equipment: { 10: 4 } };
const stock = (QuantityOwned: number): ItemsInventoryRecord[] => [{ Id: 10, QuantityOwned }];

beforeEach(() => {
  vi.resetAllMocks();
  mock.getForm.mockResolvedValue(structuredClone(before));
  mock.getItems.mockResolvedValue(stock(6));
  mock.getEquipment.mockResolvedValue(stock(5));
  mock.transaction.mockImplementation(async (_mode, _tables, perform) => perform());
});

describe('applyStudentUpgrade', () => {
  it('spends owned Elephs once and carries shop progress to the next grade', async () => {
    const initial = {
      ...before,
      gradeLevels: { current: 2, target: 3 },
      gradeInfos: { owned: 80, price: 2, purchasable: 5 },
    };
    mock.getForm.mockResolvedValueOnce(initial);
    const saved = await applyStudentUpgrade(
      initial,
      { gradeLevels: { current: 3, target: 3 } },
      { items: {}, equipment: {} },
    );
    expect(saved?.gradeInfos).toEqual({ owned: 0, price: 2, purchasable: 5 });
    expect(getElephsForGrade(3, 4, saved?.gradeInfos?.owned)).toBe(100);
    expect(mock.putForm).toHaveBeenCalledWith(saved);
  });

  it('writes the new shop counters and Eligma deduction together', async () => {
    const initial = {
      ...before,
      gradeLevels: { current: 1, target: 2 },
      gradeInfos: { owned: 0, price: 2, purchasable: 5 },
    };
    mock.getForm.mockResolvedValue(initial);
    mock.getItems.mockResolvedValue([{ Id: ELIGMAS_ID, QuantityOwned: 100 }]);
    const upgrade = { gradeLevels: { current: 2, target: 2 } };
    await expect(
      applyStudentUpgrade(initial, upgrade, { items: {}, equipment: {} }),
    ).resolves.toBeNull();
    expect(mock.putForm).not.toHaveBeenCalled();
    const saved = await applyStudentUpgrade(initial, upgrade, {
      items: { [ELIGMAS_ID]: 90 },
      equipment: {},
    });
    expect(saved?.gradeInfos).toEqual({ owned: 0, price: 4, purchasable: 15 });
    expect(mock.putItems).toHaveBeenCalledWith([{ Id: ELIGMAS_ID, QuantityOwned: 10 }]);
  });

  it('writes both namespaces and student progress together, then publishes cache and history', async () => {
    const after = { ...before, ...progress };
    mock.transaction.mockImplementation(async (mode, tables, perform) => {
      expect(mode).toBe('rw');
      expect(tables).toHaveLength(3);
      const result = await perform();
      expect(mock.publish).not.toHaveBeenCalled();
      expect(mock.history).not.toHaveBeenCalled();
      expect(mock.putForm).toHaveBeenCalledWith(after);
      expect(mock.putItems).toHaveBeenCalledWith(stock(4));
      expect(mock.putEquipment).toHaveBeenCalledWith(stock(1));
      return result;
    });
    await expect(applyStudentUpgrade(before, progress, deductions)).resolves.toEqual(after);
    expect(mock.publish.mock.calls).toEqual([
      ['items', stock(4)],
      ['equipment', stock(1)],
    ]);
    expect(mock.history).toHaveBeenCalledWith('students', [{ studentId: 1, before, after }]);
  });

  it('rejects stale progress and a depleted stock without making any writes', async () => {
    mock.getForm.mockResolvedValueOnce({ ...before, characterLevels: { current: 24, target: 25 } });
    await expect(applyStudentUpgrade(before, progress, deductions)).resolves.toBeNull();
    mock.getEquipment.mockResolvedValueOnce(stock(3));
    await expect(applyStudentUpgrade(before, progress, deductions)).resolves.toBeNull();
    expect(mock.putForm).not.toHaveBeenCalled();
    expect(mock.putItems).not.toHaveBeenCalled();
    expect(mock.putEquipment).not.toHaveBeenCalled();
    expect(mock.publish).not.toHaveBeenCalled();
    expect(mock.history).not.toHaveBeenCalled();
  });

  it('never projects a failed database transaction into cache or history', async () => {
    mock.putEquipment.mockRejectedValueOnce(new Error('Write failed'));
    await expect(applyStudentUpgrade(before, progress, deductions)).rejects.toThrow('Write failed');
    expect(mock.putItems).toHaveBeenCalledWith(stock(4));
    expect(mock.publish).not.toHaveBeenCalled();
    expect(mock.history).not.toHaveBeenCalled();
  });
});
