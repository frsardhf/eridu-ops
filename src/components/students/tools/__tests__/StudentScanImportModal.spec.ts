// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import type { StudentScanImportPreview } from '@/lib/hooks/useStudentScanImport';
import StudentScanImportModal from '../StudentScanImportModal.vue';

const { previewScan, applyScan } = vi.hoisted(() => ({
  previewScan: vi.fn(),
  applyScan: vi.fn(),
}));

vi.mock('@/locales', () => ({ $t: (key: string) => key }));
vi.mock('@/lib/hooks/useStudentScanImport', () => ({
  useStudentScanImport: () => ({ previewScan, applyScan }),
}));

let app: App;
let root: HTMLElement;
let preview: StudentScanImportPreview;

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await nextTick();
}

function control<T extends HTMLElement>(selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

function file(name = 'roster.json', type = 'application/json', text = '{"students":[]}'): File {
  const result = new File([text], name, { type });
  // jsdom's File does not expose Blob.text in every supported Node version.
  Object.defineProperty(result, 'text', { value: vi.fn().mockResolvedValue(text) });
  return result;
}

function drag(type: string, files: File[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: ['Files'],
      files,
      items: files.map((item) => ({ kind: 'file', type: item.type, getAsFile: () => item })),
      dropEffect: 'none',
    },
  });
  control('.scan-dropzone').dispatchEvent(event);
  return event;
}

async function drop(files: File[]): Promise<Event> {
  const event = drag('drop', files);
  await settle();
  return event;
}

beforeEach(() => {
  preview = {
    students: [
      {
        studentId: 10001,
        name: 'Test student',
        observedAt: '2026-11-28T03:00:00.000Z',
        changes: [{ field: 'level', before: 80, after: 90 }],
        warnings: [],
        canApply: true,
      },
    ],
    warnings: [],
    skippedRows: 0,
  };
  previewScan.mockResolvedValue(preview);
  applyScan.mockResolvedValue({
    updatedStudentIds: [10001],
    skippedStudentIds: [],
    updatedRecords: {},
  });
  root = document.createElement('div');
  document.body.appendChild(root);
  app = createApp(StudentScanImportModal);
  app.mount(root);
});

afterEach(() => {
  app.unmount();
  root.remove();
  vi.resetAllMocks();
});

describe('student scan file drop', () => {
  it('prevents browser file navigation, highlights the drop target, and only applies after a click', async () => {
    const source = file('ROSTER.JSON', '', '{"source":"drop"}');
    const over = drag('dragover', [source]);
    await nextTick();
    expect(over.defaultPrevented).toBe(true);
    expect(control('.scan-dropzone').classList.contains('scan-dropzone--active')).toBe(true);

    const event = await drop([source]);
    expect(event.defaultPrevented).toBe(true);
    expect(control('.scan-dropzone').classList.contains('scan-dropzone--active')).toBe(false);
    expect(previewScan).toHaveBeenCalledExactlyOnceWith('{"source":"drop"}');
    expect(root.textContent).toContain('ROSTER.JSON');
    expect(root.textContent).toContain('Test student');
    expect(applyScan).not.toHaveBeenCalled();

    const apply = control<HTMLButtonElement>('.primary-button');
    expect(apply.disabled).toBe(false);
    apply.click();
    await settle();
    expect(applyScan).toHaveBeenCalledExactlyOnceWith(preview, [10001]);
    expect(root.textContent).toContain('studentScan.complete');
  });

  it('accepts a single file identified by JSON MIME type', async () => {
    await drop([file('scan-export', 'application/json', '{"source":"mime"}')]);
    expect(previewScan).toHaveBeenCalledExactlyOnceWith('{"source":"mime"}');
    expect(root.textContent).toContain('Test student');
    expect(applyScan).not.toHaveBeenCalled();
  });

  it('uses the same preview pipeline for the browser file picker', async () => {
    const input = control<HTMLInputElement>('#student-scan-file');
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [file('selected.json', 'application/json', '{"source":"picker"}')],
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();

    expect(previewScan).toHaveBeenCalledExactlyOnceWith('{"source":"picker"}');
    expect(root.textContent).toContain('selected.json');
    expect(root.textContent).toContain('Test student');
    expect(control<HTMLButtonElement>('.primary-button').disabled).toBe(false);
    expect(applyScan).not.toHaveBeenCalled();
  });

  it.each([
    ['a non-JSON file', () => [file('screenshot.png', 'image/png')]],
    ['multiple JSON files', () => [file('one.json'), file('two.json')]],
  ])('rejects %s without replacing an existing valid preview', async (_label, rejectedFiles) => {
    await drop([file('valid.json')]);
    const event = await drop(rejectedFiles());

    expect(event.defaultPrevented).toBe(true);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      'studentScan.chooseOneJsonFile',
    );
    expect(previewScan).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('valid.json');
    expect(root.textContent).toContain('Test student');
    expect(control<HTMLButtonElement>('.primary-button').disabled).toBe(false);
    expect(applyScan).not.toHaveBeenCalled();
  });
});
