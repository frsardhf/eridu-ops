import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CREDITS_ID } from '../../constants/syntheticEntities';
import {
  getEquipmentDataByIdSync,
  getResourceDataByIdSync,
  initializeAllCaches,
} from '../../stores/resourceCacheStore';
import { saveEquipmentInventory, saveItemsInventory } from '../studentPersistenceService';

const database = vi.hoisted(() => ({
  getAllEquipmentAsRecord: vi.fn(),
  getAllEquipmentInventories: vi.fn(),
  getAllItemsAsRecord: vi.fn(),
  getAllItemsInventories: vi.fn(),
  saveEquipmentInventories: vi.fn(),
  saveItemsInventories: vi.fn(),
}));

vi.mock('../dbService', () => database);

describe('inventory persistence', () => {
  const resource = { Rarity: 'N', Category: 'Test', Icon: '', Tags: [], Quality: 1 };

  beforeEach(async () => {
    vi.resetAllMocks();
    database.getAllItemsAsRecord.mockResolvedValue({
      1000: { ...resource, Id: 1000, Name: 'Item with shared ID' },
      2000: { ...resource, Id: 2000, Name: 'Untouched item' },
    });
    database.getAllItemsInventories.mockResolvedValue({ 1000: 5, 2000: 7, [CREDITS_ID]: 99 });
    database.getAllEquipmentAsRecord.mockResolvedValue({
      1000: { ...resource, Id: 1000, Name: 'Equipment with shared ID' },
    });
    database.getAllEquipmentInventories.mockResolvedValue({ 1000: 8 });
    await initializeAllCaches();
  });

  it('publishes only the saved item IDs and preserves explicit zero', async () => {
    database.saveItemsInventories.mockResolvedValue(true);
    expect(await saveItemsInventory({ 1000: 0 })).toBe(true);
    expect(database.saveItemsInventories).toHaveBeenCalledExactlyOnceWith([
      { Id: 1000, QuantityOwned: 0 },
    ]);
    expect(getResourceDataByIdSync(1000)?.QuantityOwned).toBe(0);
    expect(getResourceDataByIdSync(2000)?.QuantityOwned).toBe(7);
    expect(getEquipmentDataByIdSync(1000)?.QuantityOwned).toBe(8);
    expect(getResourceDataByIdSync(CREDITS_ID)).toMatchObject({
      Name: 'Credits',
      QuantityOwned: 99,
    });
  });

  it('saves quantity records in the equipment namespace', async () => {
    database.saveEquipmentInventories.mockResolvedValue(true);
    expect(await saveEquipmentInventory({ 1000: { QuantityOwned: 4 } })).toBe(true);
    expect(database.saveEquipmentInventories).toHaveBeenCalledExactlyOnceWith([
      { Id: 1000, QuantityOwned: 4 },
    ]);
    expect(getEquipmentDataByIdSync(1000)?.QuantityOwned).toBe(4);
    expect(getResourceDataByIdSync(1000)?.QuantityOwned).toBe(5);
  });

  it('leaves cached quantities in place when a save fails', async () => {
    database.saveItemsInventories.mockResolvedValue(false);
    database.saveEquipmentInventories.mockResolvedValue(false);
    expect(await saveItemsInventory({ 1000: 0 })).toBe(false);
    expect(await saveEquipmentInventory({ 1000: 0 })).toBe(false);
    expect(getResourceDataByIdSync(1000)?.QuantityOwned).toBe(5);
    expect(getEquipmentDataByIdSync(1000)?.QuantityOwned).toBe(8);
  });
});
