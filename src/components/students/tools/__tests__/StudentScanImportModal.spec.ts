// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import type { FormRecord } from '@/lib/db/database';
import type { StudentScanImportPreview } from '@/lib/hooks/useStudentScanImport';
import {
  previewStudentScan,
  scopeStudentScanPreview,
} from '@/lib/services/studentScanImportService';
import StudentScanImportModal from '../StudentScanImportModal.vue';

const { previewScan, scopeScanPreview, applyScan, db, recordPlanHistoryEvent } = vi.hoisted(() => ({
  previewScan: vi.fn(),
  scopeScanPreview: vi.fn(),
  applyScan: vi.fn(),
  db: {
    students: { toArray: vi.fn() },
    equipment: { toArray: vi.fn() },
    forms: { bulkGet: vi.fn(), bulkPut: vi.fn() },
    transaction: vi.fn(),
  },
  recordPlanHistoryEvent: vi.fn(),
}));

vi.mock('@/lib/db/database', () => ({ db }));
vi.mock('@/lib/services/planHistoryService', () => ({ recordPlanHistoryEvent }));

vi.mock('@/lib/stores/localizationStore', () => ({ currentLanguage: { value: 'en' } }));
vi.mock('@/lib/hooks/useStudentScanImport', () => ({
  useStudentScanImport: () => ({ previewScan, scopeScanPreview, applyScan }),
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
  scopeScanPreview.mockImplementation(scopeStudentScanPreview);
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
    expect(root.textContent).toContain('Student scan imported');
  });

  it('accepts a single file identified by JSON MIME type', async () => {
    await drop([file('scan-export', 'application/json', '{"source":"mime"}')]);
    expect(previewScan).toHaveBeenCalledExactlyOnceWith('{"source":"mime"}');
    expect(root.textContent).toContain('Test student');
    expect(applyScan).not.toHaveBeenCalled();
  });

  it('uses the same file picker when replacing a file from the compact preview', async () => {
    const input = control<HTMLInputElement>('#student-scan-file');
    async function select(source: File) {
      Object.defineProperty(input, 'files', { configurable: true, value: [source] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    await select(file('selected.json', 'application/json', '{"source":"picker"}'));

    expect(previewScan).toHaveBeenCalledExactlyOnceWith('{"source":"picker"}');
    expect(control('.scan-dropzone').classList.contains('scan-dropzone--compact')).toBe(true);
    expect(control('.file-name').textContent?.trim()).toBe('selected.json');
    expect(input.style.display).toBe('none');
    const replace = control<HTMLButtonElement>('.scan-replace-file');
    expect(replace.textContent?.trim()).toBe('Replace');
    const openPicker = vi.spyOn(input, 'click');
    replace.click();
    expect(openPicker).toHaveBeenCalledTimes(1);

    await select(file('replacement.json', 'application/json', '{"source":"replacement"}'));

    expect(previewScan).toHaveBeenLastCalledWith('{"source":"replacement"}');
    expect(control('.file-name').textContent?.trim()).toBe('replacement.json');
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
      'Choose or drop one student scan JSON file.',
    );
    expect(previewScan).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('valid.json');
    expect(root.textContent).toContain('Test student');
    expect(control<HTMLButtonElement>('.primary-button').disabled).toBe(false);
    expect(applyScan).not.toHaveBeenCalled();
  });
});

it('previews one mock student with saved, scanned, and target values without writing', async () => {
  const student = {
    Id: 550000,
    Name: 'Mock Student',
    StarGrade: 3,
    Equipment: ['Hat', 'Hairpin', 'Watch'],
    Skills: { Ex: { Icon: 'mock_ex' } },
  };
  const saved: FormRecord = {
    studentId: student.Id,
    isOwned: true,
    characterLevels: { current: 18, target: 25 },
    bondDetailData: { currentBond: 14, targetBond: 14 },
    equipmentLevels: {
      Hat: { current: 1, target: 4 },
      Hairpin: { current: 2, target: 5 },
      Watch: { current: 0, target: 2 },
    },
  };
  db.students.toArray.mockResolvedValue([student]);
  db.equipment.toArray.mockResolvedValue(
    student.Equipment.map((Category) => ({ Category, Tier: 10 })),
  );
  db.forms.bulkGet.mockResolvedValue([saved]);
  db.transaction.mockImplementation(async (_mode: string, ...args: unknown[]) =>
    (args.at(-1) as () => Promise<unknown>)(),
  );
  previewScan.mockImplementation(previewStudentScan);
  await drop([
    file(
      'one-student.json',
      'application/json',
      JSON.stringify({
        format: 'eridu-ops.student-scan',
        schemaVersion: 1,
        characters: [
          {
            id: student.Id,
            name: 'Untrusted scan name',
            observedAt: '2026-11-28T03:00:00.000Z',
            current: { level: 20, bond: 15, gear1: 0, gear3: 0, ex: 4 },
            missing: ['gear2'],
          },
        ],
      }),
    ),
  ]);

  expect(root.querySelectorAll('.scan-student')).toHaveLength(1);
  expect(root.textContent).toContain('Mock Student');
  expect(root.textContent).not.toContain('Untrusted scan name');

  const details = control<HTMLDetailsElement>('details.scan-review');
  expect(details.querySelector('summary')?.textContent).toContain('Full scan details');
  const inline = control('.scan-inline-review');
  expect(
    Array.from(inline.querySelectorAll('[data-field]'), (tile) => tile.getAttribute('data-field')),
  ).toEqual(expect.arrayContaining(['level', 'bond', 'ex', 'gear1', 'gear3']));
  expect(inline.querySelector('[data-field="gear2"]')).toBeNull();
  expect(details.querySelector('.scan-field')).toBeNull();
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  await settle();

  const values = (field: string) =>
    ['saved', 'observed', 'target'].map((column) =>
      control(`details .scan-field[data-field="${field}"] .scan-${column} dd`)
        .textContent?.replace(/\s+/g, ' ')
        .trim(),
    );

  expect(
    Array.from(
      control('details .scan-field[data-field="level"]').querySelectorAll('dt'),
      (heading) => heading.textContent?.trim(),
    ),
  ).toEqual(['Saved', 'Scanned', 'Target']);
  expect(values('level')).toEqual(['Lv. 18', 'Lv. 20', 'Lv. 25']);
  expect(values('bond')).toEqual(['Lv. 14', 'Lv. 15', 'Lv. 14 → 15']);
  expect(values('gear1')).toEqual(['T1', '↓ Empty', 'T4']);
  const lock = control('details .scan-field[data-field="gear3"] .scan-saved dd');
  expect(lock.querySelector('.scan-locked-value')?.textContent?.trim()).toBe('Lv. 20');
  expect(lock.querySelector('.sr-only')?.textContent?.trim()).toBe('Locked until Lv. 20');
  expect(values('gear3')[1]).toBe('Empty');
  expect(values('gear2')).toEqual(['T2', 'Unread', 'T5']);
  expect(root.querySelectorAll('.scan-retained-hint')).toHaveLength(1);
  expect(control('.scan-retained-hint').textContent?.trim()).toBe(
    'Unread and conflicting fields keep their saved values.',
  );
  expect(control('details .scan-field[data-field="ex"] img').getAttribute('src')).toContain(
    '/skill/mock_ex.webp',
  );

  expect(db.forms.bulkGet).toHaveBeenCalledExactlyOnceWith([student.Id]);
  expect(db.transaction.mock.calls.map(([mode]) => mode)).toEqual(['r']);
  expect(applyScan).not.toHaveBeenCalled();
  expect(db.forms.bulkPut).not.toHaveBeenCalled();
  expect(recordPlanHistoryEvent).not.toHaveBeenCalled();
});

it('filters mock students by changes and search without changing the selection', async () => {
  const students = [
    { id: 550001, name: 'Alpha Bond', current: { level: 25, bond: 15 } },
    { id: 550002, name: 'Alpha Skill', current: { ex: 4 }, missing: ['bond'] },
    { id: 550003, name: 'Beta Gear', current: { gear1: 2 } },
    { id: 550004, name: 'Alpha Unread', current: {}, missing: ['bond'] },
  ];
  const saved: FormRecord[] = students.map(({ id }) => ({
    studentId: id,
    isOwned: true,
    characterLevels: { current: 20, target: 20 },
    bondDetailData: { currentBond: 10, targetBond: 10 },
    equipmentLevels: { Hat: { current: 1, target: 1 } },
  }));
  db.students.toArray.mockResolvedValue(
    students.map(({ id, name }) => ({ Id: id, Name: name, StarGrade: 3, Equipment: ['Hat'] })),
  );
  db.equipment.toArray.mockResolvedValue([{ Category: 'Hat', Tier: 10 }]);
  db.forms.bulkGet.mockResolvedValue(saved);
  db.transaction.mockImplementation(async (_mode: string, ...args: unknown[]) =>
    (args.at(-1) as () => Promise<unknown>)(),
  );
  previewScan.mockImplementation(previewStudentScan);
  await drop([
    file(
      'mock-roster.json',
      'application/json',
      JSON.stringify({
        schemaVersion: 1,
        characters: students.map((student) => ({
          ...student,
          observedAt: '2026-11-28T03:00:00.000Z',
        })),
      }),
    ),
  ]);

  const visibleNames = () =>
    Array.from(root.querySelectorAll('.scan-student .student-selection strong'), (name) =>
      name.textContent?.trim(),
    );
  const pill = (label: string) => {
    const button = Array.from(
      root.querySelectorAll<HTMLButtonElement>('.scan-review-filters button[aria-pressed]'),
    ).find((candidate) => candidate.textContent?.trim() === label);
    if (!button) throw new Error(`Missing filter pill ${label}`);
    return button;
  };
  async function search(value: string) {
    const input = control<HTMLInputElement>('#student-scan-search');
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }

  expect(pill('All').getAttribute('aria-pressed')).toBe('true');
  expect(visibleNames()).toEqual(['Alpha Bond', 'Alpha Skill', 'Beta Gear', 'Alpha Unread']);

  pill('Bond').click();
  await settle();
  expect(visibleNames()).toEqual(['Alpha Bond']);
  expect(
    Array.from(control('.scan-inline-review').querySelectorAll('[data-field]'), (tile) =>
      tile.getAttribute('data-field'),
    ),
  ).toEqual(['bond']);
  expect(control('.scan-hidden-selection').textContent?.trim()).toBe(
    '2 selected outside this view',
  );

  const details = control<HTMLDetailsElement>('details.scan-review');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  await settle();
  expect(
    Array.from(details.querySelectorAll('.scan-field'), (tile) => tile.getAttribute('data-field')),
  ).toEqual(expect.arrayContaining(['bond', 'level']));

  pill('Skills').click();
  await settle();
  expect(visibleNames()).toEqual(['Alpha Bond', 'Alpha Skill']);
  expect(pill('Bond').getAttribute('aria-pressed')).toBe('true');
  expect(pill('Skills').getAttribute('aria-pressed')).toBe('true');
  await search(' AlPhA sk ');
  expect(visibleNames()).toEqual(['Alpha Skill']);
  expect(control<HTMLInputElement>('.scan-student input[type="checkbox"]').checked).toBe(true);
  expect(control('.primary-button').textContent?.trim()).toBe('Apply all changes to 3 selected');

  await search('#550003');
  expect(visibleNames()).toEqual([]);
  expect(root.textContent).toContain('No students match your search and filters.');
  pill('All').click();
  await settle();
  expect(control<HTMLInputElement>('#student-scan-search').value).toBe('#550003');
  expect(visibleNames()).toEqual(['Beta Gear']);
  pill('Gear').click();
  await settle();
  expect(visibleNames()).toEqual(['Beta Gear']);

  pill('All').click();
  await search('Alpha');
  expect(visibleNames()).toEqual(['Alpha Bond', 'Alpha Skill', 'Alpha Unread']);
  control<HTMLButtonElement>('.scan-select-visible').click();
  await settle();
  expect(control('.primary-button').textContent?.trim()).toBe('Apply all changes to 2 selected');
  expect(root.querySelector('.scan-hidden-selection')).toBeNull();
  await search('');
  const checkboxes = root.querySelectorAll<HTMLInputElement>(
    '.scan-student input[type="checkbox"]',
  );
  expect(Array.from(checkboxes, ({ checked, disabled }) => [checked, disabled])).toEqual([
    [true, false],
    [true, false],
    [false, false],
    [false, true],
  ]);
  pill('Level').click();
  await settle();
  expect(visibleNames()).toEqual(['Alpha Bond']);
  expect(db.transaction.mock.calls.map(([mode]) => mode)).toEqual(['r']);
  expect(applyScan).not.toHaveBeenCalled();
  expect(db.forms.bulkPut).not.toHaveBeenCalled();
  expect(recordPlanHistoryEvent).not.toHaveBeenCalled();
});

it('applies only fields from the active pills when scope is explicitly enabled', async () => {
  const students = [
    { id: 550001, name: 'Alpha', current: { level: 24, bond: 15 } },
    { id: 550002, name: 'Beta', current: { level: 25 } },
  ];
  const saved: FormRecord[] = students.map(({ id }) => ({
    studentId: id,
    isOwned: true,
    characterLevels: { current: 20, target: 25 },
    bondDetailData: { currentBond: 10, targetBond: 20 },
  }));
  db.students.toArray.mockResolvedValue(
    students.map(({ id, name }) => ({ Id: id, Name: name, StarGrade: 3, Equipment: [] })),
  );
  db.equipment.toArray.mockResolvedValue([]);
  db.forms.bulkGet.mockResolvedValue(saved);
  db.transaction.mockImplementation(async (_mode: string, ...args: unknown[]) =>
    (args.at(-1) as () => Promise<unknown>)(),
  );
  previewScan.mockImplementation(previewStudentScan);
  await drop([
    file(
      'weekly-roster.json',
      'application/json',
      JSON.stringify({
        schemaVersion: 1,
        characters: students.map((student) => ({
          ...student,
          observedAt: '2026-12-07T13:00:00.000Z',
        })),
      }),
    ),
  ]);

  const bondPill = Array.from(
    root.querySelectorAll<HTMLButtonElement>('.scan-review-filters button'),
  ).find((button) => button.textContent?.trim() === 'Bond');
  expect(bondPill).toBeDefined();
  bondPill?.click();
  await settle();

  const scope = control<HTMLInputElement>('#student-scan-scoped-apply');
  expect(scope.checked).toBe(false);
  expect(control('.primary-button').textContent?.trim()).toBe('Apply all changes to 2 selected');
  expect(scopeScanPreview).not.toHaveBeenCalled();
  scope.click();
  await settle();
  expect(control('.primary-button').textContent?.trim()).toBe(
    'Apply selected fields to 1 selected',
  );
  expect(root.querySelector('.scan-hidden-selection')).toBeNull();

  const levelPill = Array.from(
    root.querySelectorAll<HTMLButtonElement>('.scan-review-filters button'),
  ).find((button) => button.textContent?.trim() === 'Level');
  expect(levelPill).toBeDefined();
  levelPill?.click();
  await settle();
  expect(control('.primary-button').textContent?.trim()).toBe(
    'Apply selected fields to 2 selected',
  );
  expect(scopeScanPreview).toHaveBeenLastCalledWith(expect.anything(), ['bond', 'level']);
  levelPill?.click();
  await settle();
  expect(control('.primary-button').textContent?.trim()).toBe(
    'Apply selected fields to 1 selected',
  );

  const scoped = scopeScanPreview.mock.results.at(-1)?.value as StudentScanImportPreview;
  expect(scopeScanPreview).toHaveBeenCalledWith(expect.anything(), ['bond']);
  expect(
    scoped.students
      .find(({ studentId }) => studentId === 550001)
      ?.changes.map(({ field }) => field),
  ).toEqual(['bond']);
  control<HTMLButtonElement>('.primary-button').click();
  await settle();
  expect(applyScan).toHaveBeenCalledExactlyOnceWith(scoped, [550001]);
});
