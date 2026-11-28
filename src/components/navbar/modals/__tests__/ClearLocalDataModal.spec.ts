// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import ClearLocalDataModal from '../ClearLocalDataModal.vue';

vi.mock('@/locales', () => ({ $t: (key: string) => key }));

let app: App;
let root: HTMLElement;
const exportBackup = vi.fn<() => Promise<void>>();
const clearData =
  vi.fn<(scope: { studentPlanner: boolean; inventory: boolean }) => Promise<void>>();
const closed = vi.fn();
const cleared = vi.fn();

function control<T extends HTMLElement>(selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

async function click(selector: string) {
  control(selector).click();
  await nextTick();
}

beforeEach(() => {
  exportBackup.mockReset().mockResolvedValue(undefined);
  clearData.mockReset().mockResolvedValue(undefined);
  closed.mockClear();
  cleared.mockClear();
  root = document.createElement('div');
  document.body.append(root);
  app = createApp(ClearLocalDataModal, {
    exportBackup,
    clearData,
    onClose: closed,
    onCleared: cleared,
  });
  app.mount(root);
});

afterEach(() => {
  app.unmount();
  root.remove();
});

describe('clear local data dialog', () => {
  it('starts with no scope selected and only applies the reviewed choices on confirmation', async () => {
    expect(control<HTMLButtonElement>('.review-clear-button').disabled).toBe(true);
    expect(control<HTMLInputElement>('#clear-student-planner').checked).toBe(false);
    expect(control<HTMLInputElement>('#clear-inventory').checked).toBe(false);

    await click('#clear-student-planner');
    await click('.review-clear-button');
    expect(root.textContent).toContain('clearLocalData.historyWarning');
    expect(clearData).not.toHaveBeenCalled();

    await click('.back-button');
    expect(control<HTMLInputElement>('#clear-student-planner').checked).toBe(true);
    await click('.review-clear-button');
    await click('.clear-selected-button');

    expect(clearData).toHaveBeenCalledExactlyOnceWith({ studentPlanner: true, inventory: false });
    await vi.waitFor(() => expect(cleared).toHaveBeenCalledTimes(1));
  });

  it('offers backup without touching student or inventory data', async () => {
    await click('.export-backup-button');
    expect(exportBackup).toHaveBeenCalledTimes(1);
    expect(clearData).not.toHaveBeenCalled();
    expect(cleared).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(root.querySelector('[role="status"]')?.textContent).toContain(
        'clearLocalData.exported',
      ),
    );
  });

  it('reports a failed inventory reset and lets the user retry the same scope', async () => {
    clearData.mockRejectedValueOnce(new Error('Unavailable'));
    await click('#clear-inventory');
    await click('.review-clear-button');
    expect(root.textContent).not.toContain('clearLocalData.historyWarning');
    await click('.clear-selected-button');

    await vi.waitFor(() =>
      expect(root.querySelector('[role="alert"]')?.textContent).toContain(
        'clearLocalData.clearFailed',
      ),
    );
    expect(cleared).not.toHaveBeenCalled();
    expect(control<HTMLButtonElement>('.clear-selected-button').disabled).toBe(false);

    await click('.clear-selected-button');
    expect(clearData).toHaveBeenCalledTimes(2);
    expect(clearData).toHaveBeenLastCalledWith({ studentPlanner: false, inventory: true });
    await vi.waitFor(() => expect(cleared).toHaveBeenCalledTimes(1));
  });

  it('keeps the confirmation available if the backup fails', async () => {
    exportBackup.mockRejectedValueOnce(new Error('Download failed'));
    await click('#clear-inventory');
    await click('.review-clear-button');
    await click('.export-backup-button');

    await vi.waitFor(() =>
      expect(root.querySelector('[role="alert"]')?.textContent).toContain(
        'clearLocalData.exportFailed',
      ),
    );
    expect(control<HTMLButtonElement>('.clear-selected-button').disabled).toBe(false);
    expect(clearData).not.toHaveBeenCalled();
  });
});
