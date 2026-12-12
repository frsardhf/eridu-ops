// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, type App } from 'vue';
import { useInventoryDraft } from '../useInventoryDraft';

type Quantities = Record<string, number>;
let app: App | undefined;

function mountDraft(
  load: () => Promise<Quantities>,
  save: (patch: Quantities) => Promise<boolean>,
) {
  let draft!: ReturnType<typeof useInventoryDraft>;
  app = createApp({
    setup() {
      draft = useInventoryDraft(() => true, load, save);
      return () => h('div');
    },
  });
  app.mount(document.createElement('div'));
  return draft;
}

afterEach(() => {
  app?.unmount();
  app = undefined;
});

describe('inventory draft', () => {
  it('keeps the previous count when a manual edit is negative or fractional', async () => {
    const save = vi.fn(async () => true);
    const draft = mountDraft(async () => ({ 1: 55 }), save);
    await draft.loadNow();
    const input = document.createElement('input');
    input.addEventListener('input', (event) => draft.handleInput('1', event));
    for (const value of ['-1', '0.5']) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      expect(input.value).toBe('55');
    }
    await draft.flushPendingNow();
    expect(save).not.toHaveBeenCalled();
  });

  it('saves changed IDs only and keeps an unrelated quantity updated after the draft loaded', async () => {
    const inventory = { '1': 5, '2': 5 };
    const save = vi.fn(async (patch: Quantities) => {
      Object.assign(inventory, patch);
      return true;
    });
    const draft = mountDraft(async () => ({ ...inventory }), save);
    await draft.loadNow();
    inventory['1'] = 8; // A screenshot or another editor accepted a newer quantity.

    const input = document.createElement('input');
    input.value = '6';
    input.addEventListener('input', (event) => draft.handleInput('2', event));
    input.dispatchEvent(new Event('input'));
    await draft.flushPendingNow();

    expect(save).toHaveBeenCalledExactlyOnceWith({ '2': 6 });
    expect(inventory).toEqual({ '1': 8, '2': 6 });
  });

  it('persists a direct quantity change to zero and retries it after a failed save', async () => {
    const save = vi
      .fn<(patch: Quantities) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const draft = mountDraft(async () => ({ '1': 5, '2': 5 }), save);
    await draft.loadNow();
    draft.quantities.value['2'] = 0;
    await expect(draft.flushPendingNow()).rejects.toThrow('Failed to save inventory.');
    await draft.flushPendingNow();
    expect(save.mock.calls).toEqual([[{ '2': 0 }], [{ '2': 0 }]]);
  });

  it('keeps a later edit pending while the previous quantity is saving', async () => {
    let finishWrite!: (success: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      finishWrite = resolve;
    });
    const save = vi
      .fn<(patch: Quantities) => Promise<boolean>>()
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(true);
    const draft = mountDraft(async () => ({ '1': 5 }), save);
    await draft.loadNow();

    draft.quantities.value['1'] = 8;
    const firstSave = draft.flushPendingNow();
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ '1': 8 }));
    draft.quantities.value['1'] = 5;
    const nextSave = draft.flushPendingNow();
    finishWrite(true);
    await Promise.all([firstSave, nextSave]);

    expect(save.mock.calls).toEqual([[{ '1': 8 }], [{ '1': 5 }]]);
  });
});
