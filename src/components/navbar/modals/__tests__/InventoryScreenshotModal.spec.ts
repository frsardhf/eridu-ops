// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import InventoryScreenshotModal from '../InventoryScreenshotModal.vue';
import {
  saveEquipmentInventory,
  saveItemsInventory,
} from '@/lib/services/studentPersistenceService';

const inventory = vi.hoisted(() => ({
  equipment: {
    1000: {
      Id: 1000,
      Name: 'Plain Baseball Cap',
      Category: 'Hat',
      Tier: 1,
      Icon: 'equipment_icon_hat_tier1',
      QuantityOwned: 0,
    },
  },
}));

vi.mock('@/locales', () => ({ $t: (key: string) => key }));
vi.mock('@/lib/hooks/useAnalytics', () => ({ useAnalytics: () => ({ track: vi.fn() }) }));
vi.mock('@/lib/services/studentPersistenceService', () => ({
  saveItemsInventory: vi.fn(),
  saveEquipmentInventory: vi.fn(),
}));
vi.mock('@/lib/stores/resourceCacheStore', () => ({
  getAllItemsFromCache: () => ({}),
  getAllEquipmentFromCache: () => inventory.equipment,
  getResourceDataByIdSync: () => null,
  getEquipmentDataByIdSync: (id: number) => (id === 1000 ? inventory.equipment[1000] : null),
}));

const reportId = 'a'.repeat(32);
let app: App;
let root: HTMLElement;
let fetchMock: ReturnType<typeof vi.fn>;

async function settle() {
  for (let i = 0; i < 15; i++) await nextTick();
}

function control<T extends HTMLElement>(selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

async function mount(type: 'items' | 'equipment' = 'items') {
  root = document.createElement('div');
  app = createApp(InventoryScreenshotModal);
  app.mount(root);
  const typeButtons = root.querySelectorAll<HTMLButtonElement>('.type-btn');
  typeButtons[type === 'equipment' ? 1 : 0].click();
  await settle();
}

async function scan(share = false) {
  const checkbox = control<HTMLInputElement>('.debug-consent input');
  checkbox.checked = share;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  const input = control<HTMLInputElement>('.file-input');
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['test image'], 'screenshot.png', { type: 'image/png' })],
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

beforeEach(async () => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results: [] }) });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:test';
      }
      static revokeObjectURL() {}
    },
  );
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1920;
      naturalHeight = 1080;
      onload?: () => void;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  await mount();
});

describe('reviewing quantities', () => {
  async function review(...quantities: number[]) {
    app.unmount();
    await mount('equipment');
    vi.mocked(saveEquipmentInventory).mockClear().mockResolvedValue(true);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        results: quantities.map((quantity, index) => ({
          itemId: '1000',
          rarity: 'N',
          quantity,
          confidence: quantity === 0 ? 0.2 : 1,
          row: index * 5,
          col: 0,
        })),
      }),
    });
    await scan();
  }

  async function edit(value: string) {
    const input = control<HTMLInputElement>('.resource-input');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }

  it('keeps an unread quantity blank until the user explicitly enters zero', async () => {
    await review(0);
    expect(control('.resource-quantity').textContent).toBe('—');
    const apply = control<HTMLButtonElement>('.apply-btn');
    expect(apply.disabled).toBe(true);
    await edit('0');
    expect(apply.disabled).toBe(false);
    await edit('');
    expect(apply.disabled).toBe(true);
    await edit('0');
    apply.click();
    await settle();
    expect(saveEquipmentInventory).toHaveBeenCalledWith({ 1000: 0 });
  });

  it('skips unread rows without overwriting a corrected duplicate', async () => {
    await review(5, 0);
    await edit('55');
    expect(root.textContent).toContain('scanModal.skippedQuantities');
    control<HTMLButtonElement>('.apply-btn').click();
    await settle();
    expect(saveEquipmentInventory).toHaveBeenCalledWith({ 1000: 55 });
  });

  it('flags both conflicting rows and merges identical quantities once resolved', async () => {
    await review(4, 9);
    const apply = control<HTMLButtonElement>('.apply-btn');
    expect(root.querySelectorAll('.quantity-conflict')).toHaveLength(2);
    expect(apply.disabled).toBe(true);
    apply.click();
    expect(saveEquipmentInventory).not.toHaveBeenCalled();
    await edit('9');
    expect(root.querySelector('.quantity-conflict')).toBeNull();
    apply.click();
    await settle();
    expect(saveEquipmentInventory).toHaveBeenCalledExactlyOnceWith({ 1000: 9 });
  });
});

describe('T1 equipment inventory', () => {
  it.each(['1000', '999'])('saves the complete item from scan result %s', async (itemId) => {
    app.unmount();
    await mount('equipment');
    vi.mocked(saveEquipmentInventory).mockClear().mockResolvedValue(true);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [{ itemId, rarity: 'N', quantity: 7, confidence: 0.7, row: 0, col: 0 }],
      }),
    });
    await scan();

    if (itemId !== '1000') {
      control<HTMLButtonElement>('.card-edit-btn').click();
      await settle();
      const search = control<HTMLInputElement>('.item-search-input');
      search.value = 'Baseball Cap';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      await settle();
      expect(control('.item-search-option').textContent).toContain('Plain Baseball Cap');
      expect(control<HTMLImageElement>('.search-opt-icon').src).toMatch(/tier1\.webp$/);
      control('.item-search-option').click();
      await settle();
    }

    control<HTMLButtonElement>('.apply-btn').click();
    await settle();
    expect(saveEquipmentInventory).toHaveBeenCalledOnce();
    expect(saveEquipmentInventory).toHaveBeenCalledWith({ 1000: 7 });
  });
});

it('writes the reviewed item IDs and retries save failures', async () => {
  const save = vi.mocked(saveItemsInventory);
  save.mockClear().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      results: [
        { itemId: '11', rarity: 'N', quantity: 0, confidence: 1, row: 0, col: 0 },
        { itemId: '12', rarity: 'N', quantity: 9, confidence: 1, row: 0, col: 1 },
      ],
    }),
  });
  await scan();
  const removeButtons = root.querySelectorAll<HTMLButtonElement>('.card-remove-btn');
  expect(removeButtons).toHaveLength(2);
  removeButtons[1].click();
  await settle();

  control<HTMLButtonElement>('.apply-btn').click();
  await settle();
  expect(save).toHaveBeenNthCalledWith(1, { 11: 0 });
  expect(control('.review-save-error').textContent).toContain('saveChangesFailed');
  expect(control<HTMLButtonElement>('.apply-btn').disabled).toBe(false);

  control<HTMLButtonElement>('.apply-btn').click();
  await settle();
  expect(save).toHaveBeenNthCalledWith(2, { 11: 0 });
  expect(root.querySelector('.file-input')).not.toBeNull();
});

afterEach(() => {
  app?.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Scanner diagnostic consent', () => {
  it('defaults off and does not send consent', async () => {
    expect(control<HTMLInputElement>('.debug-consent input').checked).toBe(false);
    await scan();
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.has('shareDebug')).toBe(false);
    expect(root.querySelector('.debug-report')).toBeNull();
  });

  it('sends explicit consent and displays the returned report ID', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ results: [], debugReportId: reportId }),
    });
    await scan(true);
    expect((fetchMock.mock.calls[0][1].body as FormData).get('shareDebug')).toBe('true');
    expect(root.textContent).toContain(reportId);
    expect(root.textContent).toContain('scanModal.debugReference');
  });

  it('keeps results usable when capture is unavailable', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ results: [], debugCaptureUnavailable: true }),
    });
    await scan(true);
    expect(root.textContent).toContain('scanModal.debugUnavailable');
    expect(root.textContent).toContain('parseResults');
  });

  it('does not claim an older backend saved the report', async () => {
    await scan(true);
    expect(root.textContent).toContain('scanModal.debugUnavailable');
    expect(root.querySelector('.debug-report code')).toBeNull();
  });

  it('shows a saved report ID even when parsing failed', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'parse failed', debugReportId: reportId }),
    });
    await scan(true);
    expect(root.textContent).toContain(reportId);
    expect(root.textContent).toContain('parseFailed');
  });

  it('does not persist consent when the modal reopens', async () => {
    const checkbox = control<HTMLInputElement>('.debug-consent input');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    app.unmount();
    await mount();
    expect(control<HTMLInputElement>('.debug-consent input').checked).toBe(false);
  });
});
