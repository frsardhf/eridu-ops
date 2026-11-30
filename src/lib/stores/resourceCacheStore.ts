import { ref } from 'vue';
import { SYNTHETIC_ENTITIES } from '../constants/syntheticEntities';
import {
  getAllEquipmentAsRecord,
  getAllEquipmentInventories,
  getAllItemsAsRecord,
  getAllItemsInventories,
} from '../services/dbService';
import type { CachedResource, ResourceProps } from '../../types/resource';

/**
 * Resource Cache Store - In-memory cache for IndexedDB data
 * Loads items and equipment data once at startup for synchronous access
 * Note: "resources" is the umbrella term covering both items and equipment.
 */

// Reactive cache for items (from IndexedDB)
const itemsCache = ref<Record<number, CachedResource>>({});

// Reactive cache for equipment (from IndexedDB)
const equipmentCache = ref<Record<number, CachedResource>>({});

// Loading state
const isItemsLoaded = ref(false);
const isEquipmentLoaded = ref(false);

function mergeWithInventory(
  catalog: Record<number, ResourceProps>,
  inventory: Record<number, number>,
): Record<number, CachedResource> {
  const resources: Record<number, CachedResource> = {};
  for (const [id, resource] of Object.entries(catalog)) {
    const numericId = Number(id);
    resources[numericId] = { ...resource, QuantityOwned: inventory[numericId] || 0 };
  }
  return resources;
}

async function readItemsCache() {
  try {
    const [items, inventory] = await Promise.all([getAllItemsAsRecord(), getAllItemsInventories()]);
    const resources = mergeWithInventory(items, inventory);

    // Synthetic entities live outside the items catalog but have inventory quantities.
    for (const entity of Object.values(SYNTHETIC_ENTITIES)) {
      resources[entity.Id] ??= { ...entity, QuantityOwned: inventory[entity.Id] ?? 0 };
    }
    return resources;
  } catch (error) {
    console.error('Failed to initialize items cache:', error);
    return null;
  }
}

async function readEquipmentCache() {
  try {
    const [equipment, inventory] = await Promise.all([
      getAllEquipmentAsRecord(),
      getAllEquipmentInventories(),
    ]);
    return mergeWithInventory(equipment, inventory);
  } catch (error) {
    console.error('Failed to initialize equipment cache:', error);
    return null;
  }
}

export async function readResourceCaches() {
  const [items, equipment] = await Promise.all([readItemsCache(), readEquipmentCache()]);
  return { items, equipment };
}

export function publishResourceCaches({
  items,
  equipment,
}: Awaited<ReturnType<typeof readResourceCaches>>) {
  if (items) {
    itemsCache.value = items;
    isItemsLoaded.value = true;
  }
  if (equipment) {
    equipmentCache.value = equipment;
    isEquipmentLoaded.value = true;
  }
}

/** Reload the item and equipment caches together. */
export async function initializeAllCaches() {
  publishResourceCaches(await readResourceCaches());
}

/**
 * Get item data by ID (synchronous)
 * Returns the cached data immediately
 */
export function getResourceDataByIdSync(id: string | number): CachedResource | null {
  const numericId = typeof id === 'string' ? Number(id) : id;
  return itemsCache.value[numericId] ?? null;
}

/**
 * Get equipment data by ID (synchronous)
 * Returns the cached data immediately
 */
export function getEquipmentDataByIdSync(id: string | number): CachedResource | null {
  const numericId = typeof id === 'string' ? Number(id) : id;
  return equipmentCache.value[numericId] ?? null;
}

/**
 * Update an item in the cache
 * Call this after saving to IndexedDB to keep cache in sync
 */
export function updateItemInCache(id: string | number, data: CachedResource) {
  const numericId = typeof id === 'string' ? Number(id) : id;
  itemsCache.value[numericId] = data;
}

/**
 * Update equipment in the cache
 * Call this after saving to IndexedDB to keep cache in sync
 */
export function updateEquipmentInCache(id: string | number, data: CachedResource) {
  const numericId = typeof id === 'string' ? Number(id) : id;
  equipmentCache.value[numericId] = data;
}

/**
 * Get all items from cache
 */
export function getAllItemsFromCache(): Record<number, CachedResource> {
  return itemsCache.value;
}

/**
 * Get all equipment from cache
 */
export function getAllEquipmentFromCache(): Record<number, CachedResource> {
  return equipmentCache.value;
}

/** Publish changed quantities after the IndexedDB transaction commits. */
export function publishInventoryQuantities(
  kind: 'items' | 'equipment',
  rows: readonly { Id: number; QuantityOwned: number }[],
): void {
  const cache = kind === 'items' ? itemsCache.value : equipmentCache.value;
  for (const { Id, QuantityOwned } of rows) {
    const resource = cache[Id];
    if (resource) cache[Id] = { ...resource, QuantityOwned };
  }
}
