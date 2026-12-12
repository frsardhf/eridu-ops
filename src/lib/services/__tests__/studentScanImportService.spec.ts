import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';
import type { StudentProps } from '@/types/student';

const state = vi.hoisted(() => ({
  students: [] as StudentProps[],
  equipment: [] as Array<{ Category: string; Tier: number }>,
  forms: new Map<number, FormRecord>(),
  failWrite: false,
  transactions: [] as string[],
  bulkPut: vi.fn(),
  history: vi.fn(),
}));

vi.mock('@/lib/db/database', () => {
  const forms = {
    bulkGet: async (ids: number[]) =>
      ids.map((id) => {
        const value = state.forms.get(id);
        return value ? structuredClone(value) : undefined;
      }),
    bulkPut: async (records: FormRecord[]) => {
      state.bulkPut(records);
      for (const record of records) {
        state.forms.set(record.studentId, structuredClone(record));
        if (state.failWrite) throw new Error('Simulated quota failure');
      }
    },
  };
  return {
    db: {
      forms,
      students: { toArray: async () => structuredClone(state.students) },
      equipment: { toArray: async () => structuredClone(state.equipment) },
      transaction: async (mode: string, ...args: unknown[]) => {
        state.transactions.push(mode);
        const snapshot = structuredClone(state.forms);
        try {
          return await (args.at(-1) as () => Promise<unknown>)();
        } catch (error) {
          state.forms = snapshot;
          throw error;
        }
      },
    },
  };
});
vi.mock('../planHistoryService', () => ({ recordPlanHistoryEvent: state.history }));

import {
  applyStudentScan,
  previewStudentScan,
  scopeStudentScanPreview,
} from '../studentScanImportService';

const EARLY = '2026-11-27T12:00:00Z';
const LATE = '2026-11-28T12:00:00Z';
const LATER = '2026-11-29T12:00:00Z';

function student(Id = 10000): StudentProps {
  return {
    Id,
    Name: `Student ${Id}`,
    StarGrade: 2,
    Equipment: ['Hat', 'Hairpin', 'Watch'],
    Skills: {},
  } as StudentProps;
}

function row(
  id = 10000,
  current: Record<string, unknown> = { level: 80 },
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    name: 'Untrusted display label',
    current,
    observedAt: LATE,
    missing: [],
    conflicts: {},
    ...extra,
  };
}

function scan(characters: unknown[], extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ schemaVersion: 1, characters, ...extra });
}

beforeEach(() => {
  state.students = [student(), student(10001), student(10098), student(10099)];
  state.equipment = ['Hat', 'Hairpin', 'Watch'].map((Category) => ({ Category, Tier: 10 }));
  state.forms = new Map();
  state.failWrite = false;
  state.transactions = [];
  state.bulkPut.mockClear();
  state.history.mockClear();
});

describe('partial student scan imports', () => {
  it('allows different categories from one capture and preserves manual edits to an applied field', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      isOwned: false,
      characterLevels: { current: 80, target: 90 },
      bondDetailData: { currentBond: 12, targetBond: 14 },
    });
    const text = scan([row(10000, { bond: 16, ex: 3, gear1: 4, level: 85 })]);
    const bond = scopeStudentScanPreview(await previewStudentScan(text), ['bond']);
    expect(bond.students[0].changes.map(({ field }) => field)).toEqual(['bond']);
    await applyStudentScan(bond, [10000]);
    const saved = state.forms.get(10000)!;
    expect(saved.bondDetailData).toMatchObject({ currentBond: 16, targetBond: 16 });
    expect(saved).toMatchObject({ isOwned: false, characterLevels: { current: 80, target: 90 } });
    expect(saved.scanObservation).toEqual({
      fieldObservedAt: { bond: new Date(LATE).toISOString() },
    });

    saved.bondDetailData!.currentBond = 17;
    const remaining = await previewStudentScan(text);
    const repeatedBond = scopeStudentScanPreview(remaining, ['bond']);
    expect(repeatedBond.students[0].canApply).toBe(false);
    const skills = scopeStudentScanPreview(remaining, ['skills']);
    expect(skills.students[0].review?.fields.map(({ field }) => field)).toEqual(['ex']);
    await applyStudentScan(skills, [10000]);
    expect(state.forms.get(10000)?.skillLevels?.Ex.current).toBe(3);

    await applyStudentScan(await previewStudentScan(text), [10000]);
    expect(state.forms.get(10000)).toMatchObject({
      isOwned: true,
      characterLevels: { current: 85, target: 90 },
      bondDetailData: { currentBond: 17 },
      equipmentLevels: { Hat: { current: 4 } },
      scanObservation: { observedAt: new Date(LATE).toISOString() },
    });
  });

  it('compares partial fields and legacy whole scans to their own freshness timestamps', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      bondDetailData: { currentBond: 19 },
      scanObservation: { observedAt: EARLY },
    });
    const stale = scopeStudentScanPreview(
      await previewStudentScan(scan([row(10000, { bond: 10 }, { observedAt: EARLY })])),
      ['bond'],
    );
    expect(stale.students[0].canApply).toBe(false);

    const newBond = scopeStudentScanPreview(
      await previewStudentScan(scan([row(10000, { bond: 24 }, { observedAt: LATER })])),
      ['bond'],
    );
    await applyStudentScan(newBond, [10000]);
    const earlierFull = await previewStudentScan(scan([row(10000, { bond: 20, level: 50 })]));
    expect(earlierFull.students[0].changes.map(({ field }) => field)).not.toContain('bond');
    await applyStudentScan(earlierFull, [10000]);
    expect(state.forms.get(10000)).toMatchObject({
      bondDetailData: { currentBond: 24 },
      characterLevels: { current: 50 },
      scanObservation: {
        observedAt: new Date(LATE).toISOString(),
        fieldObservedAt: { bond: new Date(LATER).toISOString() },
      },
    });
  });

  it('requires the saved or included level to support equipped gear and skips unchanged scoped rows', async () => {
    state.forms.set(10000, { studentId: 10000, characterLevels: { current: 1, target: 1 } });
    state.forms.set(10001, { studentId: 10001, bondDetailData: { currentBond: 13 } });
    const base = await previewStudentScan(
      scan([row(10000, { level: 21, gear3: 3 }), row(10001, { bond: 13 })]),
    );
    const emptyScope = scopeStudentScanPreview(base, []);
    expect((await applyStudentScan(emptyScope, [10000])).updatedStudentIds).toEqual([]);
    const gear = scopeStudentScanPreview(base, ['gear']);
    expect(gear.students[0].canApply).toBe(false);
    expect(gear.students[0].warnings.some((warning) => warning.includes('Include Level'))).toBe(
      true,
    );
    const bond = scopeStudentScanPreview(base, ['bond']);
    expect(bond.students[1].canApply).toBe(false);
    expect((await applyStudentScan(bond, [10001])).skippedStudentIds).toEqual([10001]);
    const gearAndLevel = scopeStudentScanPreview(base, ['gear', 'level']);
    await applyStudentScan(gearAndLevel, [10000]);
    expect(state.forms.get(10000)).toMatchObject({
      characterLevels: { current: 21 },
      equipmentLevels: { Watch: { current: 3 } },
    });
  });
});

describe('student scanner preview', () => {
  it('recognizes only v1 scanner files, not backups or third-party plans', async () => {
    await expect(previewStudentScan('{broken')).rejects.toThrow('valid JSON');
    for (const value of [
      null,
      { characters: [] },
      { version: '3.0', userData: {} },
      { schemaVersion: 2, characters: [] },
      { schemaVersion: 1, characters: [], format: 'another-format' },
    ]) {
      await expect(previewStudentScan(JSON.stringify(value))).rejects.toThrow('schemaVersion 1');
    }
    expect(
      (await previewStudentScan(scan([], { format: 'eridu-ops.student-scan' }))).students,
    ).toEqual([]);
  });

  it('previews without writing and resolves identity from the pinned catalog', async () => {
    const preview = await previewStudentScan(
      scan([row(), row(999999), row(10001, { level: 80 }, { observedAt: '2026-02-31T12:00:00Z' })]),
    );
    expect(preview.students).toHaveLength(1);
    expect(preview.students[0]).toMatchObject({
      studentId: 10000,
      name: 'Student 10000',
      canApply: true,
    });
    expect(preview.skippedRows).toBe(2);
    expect(state.forms.size).toBe(0);
    expect(state.bulkPut).not.toHaveBeenCalled();
    expect(state.history).not.toHaveBeenCalled();
  });

  it('normalizes linked styles and skips ambiguous duplicate primary IDs', async () => {
    const linked = await previewStudentScan(scan([row(10099)]));
    expect(linked.students[0].studentId).toBe(10098);
    await applyStudentScan(linked, [10098]);
    expect(state.forms.has(10098)).toBe(true);
    expect(state.forms.has(10099)).toBe(false);
    const duplicates = await previewStudentScan(scan([row(10098), row(10099)]));
    expect(duplicates.students).toEqual([]);
    expect(duplicates.skippedRows).toBe(2);
  });

  it('uses authoritative missing/conflict flags and rejects invalid values without guessing', async () => {
    const preview = await previewStudentScan(
      scan([
        row(
          10000,
          {
            level: 90,
            bond: 30,
            ex: 4,
            basic: '10',
            passive: 10.1,
            sub: 11,
            gear1: 11,
            gear2: 9,
            talent_hp: 26,
            talent_atk: null,
            star: 1,
            ue: 5,
          },
          { missing: ['level'], conflicts: { bond: [29, 30], ex: [3, 4] } },
        ),
      ]),
    );
    await applyStudentScan(preview, [10000]);
    const saved = state.forms.get(10000)!;
    expect(saved.characterLevels?.current).toBe(1);
    expect(saved.bondDetailData?.currentBond).toBe(1);
    expect(saved.skillLevels?.Ex.current).toBe(1);
    expect(saved.skillLevels?.Public.current).toBe(1);
    expect(saved.potentialLevels?.maxhp.current).toBe(0);
    expect(saved.gradeLevels?.current).toBe(2);
    expect(saved.equipmentLevels?.Hairpin?.current).toBe(9);
    expect(saved.equipmentLevels?.Hat?.current).toBe(1);
    expect(preview.students[0].warnings.length).toBeGreaterThan(5);
  });

  it('does not create owned/default records for a row with no usable observations', async () => {
    const preview = await previewStudentScan(scan([row(10000, { level: 150, basic: 99 })]));
    expect(preview.students[0].canApply).toBe(false);
    expect(preview.skippedRows).toBe(1);
    expect((await applyStudentScan(preview, [10000])).skippedStudentIds).toEqual([10000]);
    expect(state.forms.size).toBe(0);
  });
});

describe('student scanner weapon readiness', () => {
  it.each([
    { current: { star: 5 }, availability: { exclusiveWeapon: 'absent' }, grade: 5, nextRank: 1 },
    {
      current: { star: 5, ue: 2, ue_level: 1 },
      availability: { exclusiveWeapon: 'equipped', limitBreakthrough: true },
      grade: 7,
      nextRank: 3,
    },
  ])(
    'previews and persists readiness for UE$nextRank independently of weapon level',
    async (test) => {
      const { current, availability, grade, nextRank } = test;
      state.forms.set(10000, { studentId: 10000, isOwned: true, gradeLevels: { current: grade } });
      const preview = await previewStudentScan(scan([row(10000, current, { availability })]));
      expect(preview.students[0].changes).toContainEqual({
        field: 'weapon_upgrade',
        before: null,
        after: nextRank,
      });
      expect(preview.students[0].review?.fields).toContainEqual({
        field: 'weapon_upgrade',
        saved: null,
        scanned: nextRank,
        target: null,
        targetAfter: null,
      });
      const gear = scopeStudentScanPreview(preview, ['gear']);
      expect(gear.students[0].changes.map(({ field }) => field)).not.toContain('weapon_upgrade');
      const result = await applyStudentScan(preview, [10000]);
      expect(result.updatedRecords[10000].scanObservation?.availability?.weaponUpgrade).toBe(
        nextRank,
      );
      expect(result.updatedRecords[10000].gradeLevels?.current).toBe(grade);
    },
  );

  it.each([
    ['four-star student', { star: 4 }, { exclusiveWeapon: 'absent' }],
    ['numeric absence without an explicit badge state', { star: 5, ue: 0 }, {}],
    ['breakthrough without an explicit equipped state', { ue: 2 }, { limitBreakthrough: true }],
    [
      'breakthrough with an unread rank',
      {},
      { exclusiveWeapon: 'equipped', limitBreakthrough: true },
    ],
    [
      'breakthrough at the rank cap',
      { ue: 4 },
      { exclusiveWeapon: 'equipped', limitBreakthrough: true },
    ],
    [
      'invalid breakthrough flag',
      { ue: 2 },
      { exclusiveWeapon: 'equipped', limitBreakthrough: 'true' },
    ],
  ])('does not infer positive readiness from %s', async (_case, current, availability) => {
    const preview = await previewStudentScan(
      scan([row(10000, { level: 80, ...current }, { availability })]),
    );
    const result = await applyStudentScan(preview, [10000]);
    expect(result.updatedStudentIds).toEqual([10000]);
    expect(
      typeof result.updatedRecords[10000].scanObservation?.availability?.weaponUpgrade,
    ).not.toBe('number');
  });

  it('retains same-rank readiness through a newer unread scan and clears it on explicit false', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      isOwned: true,
      gradeLevels: { current: 7, target: 8 },
      scanObservation: { observedAt: EARLY, availability: { observedAt: EARLY, weaponUpgrade: 3 } },
    });
    const unread = await previewStudentScan(
      scan([
        row(
          10000,
          { ue: 2 },
          { availability: { exclusiveWeapon: 'equipped', unlockMystic: true } },
        ),
      ]),
    );
    await applyStudentScan(unread, [10000]);
    expect(state.forms.get(10000)?.scanObservation?.availability).toMatchObject({
      weaponUpgrade: 3,
      unlockMystic: true,
      fieldObservedAt: { weaponUpgrade: new Date(EARLY).toISOString() },
    });
    const unavailable = (observedAt: string) =>
      scan([
        row(
          10000,
          { ue: 2 },
          {
            observedAt,
            availability: { exclusiveWeapon: 'equipped', limitBreakthrough: false },
          },
        ),
      ]);
    const stale = await previewStudentScan(unavailable(LATE));
    expect(stale.students[0].canApply).toBe(false);
    expect((await applyStudentScan(stale, [10000])).skippedStudentIds).toEqual([10000]);
    expect(state.forms.get(10000)?.scanObservation?.availability?.weaponUpgrade).toBe(3);

    const confirmed = await previewStudentScan(unavailable(LATER));
    expect(confirmed.students[0].changes).toContainEqual({
      field: 'weapon_upgrade',
      before: 3,
      after: false,
    });
    await applyStudentScan(confirmed, [10000]);
    expect(state.forms.get(10000)?.scanObservation?.availability?.weaponUpgrade).toBe(false);
  });

  it('backfills readiness from an already imported capture without reverting manual edits', async () => {
    const saved: FormRecord = {
      studentId: 10000,
      isOwned: true,
      gradeLevels: { current: 7, target: 8 },
      characterLevels: { current: 80, target: 90 },
      bondDetailData: { currentBond: 24, targetBond: 30 },
      scanObservation: { observedAt: LATE },
    };
    state.forms.set(10000, saved);
    const file = scan([
      row(
        10000,
        { level: 70, bond: 20, star: 5, ue: 2 },
        { availability: { exclusiveWeapon: 'equipped', limitBreakthrough: true } },
      ),
    ]);
    const backfill = await previewStudentScan(file);
    expect(backfill.students[0].changes).toEqual([
      { field: 'weapon_upgrade', before: null, after: 3 },
    ]);
    expect((await applyStudentScan(backfill, [10000])).updatedStudentIds).toEqual([10000]);
    expect(state.forms.get(10000)).toMatchObject({
      ...saved,
      scanObservation: { observedAt: LATE, availability: { weaponUpgrade: 3 } },
    });

    const repeated = await previewStudentScan(file);
    expect(repeated.students[0].canApply).toBe(false);
    expect((await applyStudentScan(repeated, [10000])).skippedStudentIds).toEqual([10000]);
  });

  it.each([
    { priorGrade: 5, priorReadiness: 1, current: { level: 80, star: 5 }, appliedGrade: 5 },
    { priorGrade: 7, priorReadiness: 3, current: { star: 5, ue: 3 }, appliedGrade: 8 },
  ])('invalidates the old UE$priorReadiness marker after equipping or ranking up', async (test) => {
    const { priorGrade, priorReadiness, current, appliedGrade } = test;
    state.forms.set(10000, {
      studentId: 10000,
      isOwned: true,
      gradeLevels: { current: priorGrade },
      scanObservation: {
        observedAt: EARLY,
        availability: { observedAt: EARLY, weaponUpgrade: priorReadiness },
      },
    });
    const preview = await previewStudentScan(
      scan([row(10000, current, { availability: { exclusiveWeapon: 'equipped' } })]),
    );
    await applyStudentScan(preview, [10000]);
    const saved = state.forms.get(10000);
    expect(saved?.gradeLevels?.current).toBe(appliedGrade);
    expect(saved?.scanObservation?.availability?.weaponUpgrade).not.toBe(priorReadiness);
  });
});

describe('student scanner apply', () => {
  it('imports confirmed empty gear and zero talents while retaining existing targets', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      equipmentLevels: {
        Hat: { current: 1, target: 5 },
        Hairpin: { current: 1, target: 4 },
        Watch: { current: 1, target: 1 },
      },
      potentialLevels: {
        attack: { current: 15, target: 25 },
        maxhp: { current: 10, target: 25 },
        healpower: { current: 5, target: 25 },
      },
    });
    const preview = await previewStudentScan(
      scan([
        row(10000, { level: 1, gear1: 0, gear2: 0, gear3: 1, talent_atk: 0 }),
        row(10001, { level: 1, gear1: 0, gear2: 0, gear3: 0 }),
      ]),
    );
    expect(preview.students[0].warnings).toContain(
      'Observed level leaves gear3 locked; the tier was ignored.',
    );
    await applyStudentScan(preview, [10000, 10001]);
    expect(state.forms.get(10000)?.equipmentLevels).toEqual({
      Hat: { current: 0, target: 5 },
      Hairpin: { current: 0, target: 4 },
      Watch: { current: 1, target: 1 },
    });
    expect(state.forms.get(10000)?.potentialLevels?.attack).toEqual({ current: 0, target: 25 });
    expect(state.forms.get(10001)?.equipmentLevels?.Hat).toEqual({ current: 0, target: 0 });
    expect(state.forms.get(10001)?.equipmentLevels?.Watch).toEqual({ current: 0, target: 0 });
  });

  it('clears a confirmed unequipped weapon and fourth gear while keeping their upgrade targets', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      gradeLevels: { current: 8, target: 9 },
      exclusiveGearLevel: { current: 2, target: 2 },
      scanObservation: { observedAt: EARLY, weaponLevel: 50 },
    });
    const preview = await previewStudentScan(
      scan([
        row(
          10000,
          { star: 5 },
          {
            availability: { exclusiveWeapon: 'absent', fourthGear: 'available' },
            missing: ['ue', 'ue_level', 'gear_bond'],
          },
        ),
      ]),
    );
    expect(preview.students[0].changes).toEqual(
      expect.arrayContaining([
        { field: 'grade', before: 8, after: 5 },
        { field: 'ue_level', before: 50, after: 0 },
        { field: 'gear_bond', before: 2, after: 0 },
      ]),
    );
    await applyStudentScan(preview, [10000]);
    const saved = state.forms.get(10000);
    expect(saved?.gradeLevels).toEqual({ current: 5, target: 9 });
    expect(saved?.exclusiveGearLevel).toEqual({ current: 0, target: 2 });
    expect(saved?.exclusiveWeaponLevels).toBeUndefined();
    expect(saved?.scanObservation).not.toHaveProperty('weaponLevel');
    expect(saved?.scanObservation?.availability?.fourthGear).toBe('available');
  });

  it('preserves known weapon and marker data when new evidence is contradictory or unreadable', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      gradeLevels: { current: 8, target: 9 },
      scanObservation: {
        observedAt: EARLY,
        weaponLevel: 50,
        availability: { observedAt: EARLY, fourthGear: 'available' },
      },
    });
    const preview = await previewStudentScan(
      scan([
        row(
          10000,
          { star: 5, ue_level: 50 },
          {
            availability: { exclusiveWeapon: 'absent', fourthGear: 'unknown' },
          },
        ),
      ]),
    );
    expect(preview.students[0].warnings).toContain(
      'Exclusive Weapon values and availability contradict each other; the weapon was ignored.',
    );
    await applyStudentScan(preview, [10000]);
    expect(state.forms.get(10000)).toMatchObject({
      gradeLevels: { current: 8, target: 9 },
      exclusiveWeaponLevels: { current: 50 },
      scanObservation: {
        availability: { observedAt: EARLY, fourthGear: 'available' },
      },
    });
  });

  it('maps all supported values, preserves unrelated data and goals, floors goals at current', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      characterLevels: { current: 70, target: 90 },
      bondDetailData: { currentBond: 20, currentBondExp: 13, targetBond: 25, targetBondExp: 7 },
      skillLevels: {
        Ex: { current: 3, target: 4 },
        Public: { current: 5, target: 8 },
        Passive: { current: 4, target: 5 },
        ExtraPassive: { current: 4, target: 10 },
      },
      potentialLevels: {
        attack: { current: 1, target: 25 },
        maxhp: { current: 2, target: 20 },
        healpower: { current: 0, target: 0 },
      },
      equipmentLevels: {
        Hat: { current: 5, target: 10 },
        Hairpin: { current: 4, target: 5 },
        Watch: { current: 3, target: 10 },
      },
      gradeLevels: { current: 5, target: 9 },
      exclusiveGearLevel: { current: 1, target: 1 },
      gradeInfos: { owned: 123, price: 3, purchasable: 7 },
      giftFormData: { '23': 8 },
      boxFormData: { '11': 4 },
      planEnabled: false,
      isOwned: false,
      scanObservation: { observedAt: EARLY },
    });
    const preview = await previewStudentScan(
      scan([
        row(
          10000,
          {
            level: 85,
            bond: 30,
            ex: 5,
            basic: 7,
            passive: 10,
            sub: 9,
            gear1: 9,
            gear2: 8,
            gear3: 7,
            gear_bond: 2,
            star: 5,
            ue: 3,
            ue_level: 50,
            talent_atk: 20,
            talent_hp: 25,
            talent_healing: 5,
          },
          { availability: { unlockMystic: true, fourthGear: 'equipped' } },
        ),
      ]),
    );
    const result = await applyStudentScan(preview, [10000]);
    const saved = result.updatedRecords[10000];
    expect(saved.characterLevels).toEqual({ current: 85, target: 90 });
    expect(saved.bondDetailData).toEqual({
      currentBond: 30,
      currentBondExp: 0,
      targetBond: 30,
      targetBondExp: 0,
    });
    expect(saved.skillLevels?.Ex).toEqual({ current: 5, target: 5 });
    expect(saved.skillLevels?.Public).toEqual({ current: 7, target: 8 });
    expect(saved.skillLevels?.Passive).toEqual({ current: 10, target: 10 });
    expect(saved.skillLevels?.ExtraPassive).toEqual({ current: 9, target: 10 });
    expect(saved.potentialLevels?.attack).toEqual({ current: 20, target: 25 });
    expect(saved.potentialLevels?.maxhp).toEqual({ current: 25, target: 25 });
    expect(saved.potentialLevels?.healpower).toEqual({ current: 5, target: 5 });
    expect(saved.equipmentLevels?.Hat).toEqual({ current: 9, target: 10 });
    expect(saved.equipmentLevels?.Hairpin).toEqual({ current: 8, target: 8 });
    expect(saved.equipmentLevels?.Watch).toEqual({ current: 7, target: 10 });
    expect(saved.gradeLevels).toEqual({ current: 8, target: 9 });
    expect(saved.exclusiveGearLevel).toEqual({ current: 2, target: 2 });
    expect(saved.exclusiveWeaponLevels).toEqual({ current: 50 });
    expect(saved.scanObservation).toEqual({
      observedAt: new Date(LATE).toISOString(),
      availability: {
        observedAt: new Date(LATE).toISOString(),
        unlockMystic: true,
        fieldObservedAt: { fourthGear: new Date(LATE).toISOString() },
      },
    });
    expect(saved).toMatchObject({
      isOwned: true,
      planEnabled: false,
      giftFormData: { '23': 8 },
      boxFormData: { '11': 4 },
      gradeInfos: { owned: 123, price: 3, purchasable: 7 },
    });
    expect(state.transactions).toEqual(['r', 'rw']);
    expect(state.history).toHaveBeenCalledOnce();
    expect(state.history.mock.calls[0][0]).toBe('bulk');
  });

  it('preserves unread slices and known weapon grade when no weapon badge was read', async () => {
    const legacyObservation = { observedAt: EARLY, weaponLevel: 50, recruitmentConfirmed: true };
    const initial: FormRecord = {
      studentId: 10000,
      isOwned: true,
      gradeLevels: { current: 8, target: 9 },
      exclusiveGearLevel: { current: 2, target: 2 },
      scanObservation: legacyObservation,
    };
    state.forms.set(10000, structuredClone(initial));
    await applyStudentScan(
      await previewStudentScan(scan([row(10000, { level: 90, star: 5 })])),
      [10000],
    );
    expect(state.forms.get(10000)).toMatchObject({
      gradeLevels: initial.gradeLevels,
      exclusiveGearLevel: initial.exclusiveGearLevel,
      exclusiveWeaponLevels: { current: 50 },
    });
    expect(state.forms.get(10000)?.scanObservation).not.toHaveProperty('recruitmentConfirmed');
  });

  it('saves five student stars and leaves weapon level unset for a ready but unequipped weapon', async () => {
    const preview = await previewStudentScan(
      scan([
        row(
          10000,
          { star: 5 },
          {
            availability: { exclusiveWeapon: 'absent' },
            missing: ['ue', 'ue_level'],
          },
        ),
      ]),
    );
    const result = await applyStudentScan(preview, [10000]);
    expect(result.updatedRecords[10000]?.gradeLevels?.current).toBe(5);
    expect(result.updatedRecords[10000]?.exclusiveWeaponLevels).toBeUndefined();
  });

  it('can resolve a weapon grade from its observed blue-star count, but ignores contradictory rarity', async () => {
    await applyStudentScan(
      await previewStudentScan(scan([row(10000, { ue: 4, ue_level: 1 })])),
      [10000],
    );
    expect(state.forms.get(10000)?.gradeLevels?.current).toBe(9);
    expect(state.forms.get(10000)?.exclusiveWeaponLevels?.current).toBe(1);
    const preview = await previewStudentScan(scan([row(10001, { star: 2, ue: 2, level: 80 })]));
    expect(preview.students[0].warnings).toContain(
      'Student stars and weapon stars contradict each other; both were ignored.',
    );
    await applyStudentScan(preview, [10001]);
    expect(state.forms.get(10001)?.gradeLevels?.current).toBe(2);
  });

  it.each([
    { grade: 6, level: 30, current: { ue_level: 40 }, missing: 'ue', conflict: 'ue_level' },
    { grade: 9, level: 60, current: { ue: 1 }, missing: 'ue_level', conflict: 'grade' },
  ])(
    'keeps a consistent saved pair when $missing is missing and the other value conflicts',
    async ({ grade, level, current, missing, conflict }) => {
      state.forms.set(10000, {
        studentId: 10000,
        gradeLevels: { current: grade, target: 9 },
        exclusiveWeaponLevels: { current: level },
      });
      const preview = await previewStudentScan(
        scan([
          row(
            10000,
            { star: 5, bond: 13, ...current },
            {
              missing: [missing],
              availability: { exclusiveWeapon: 'equipped', limitBreakthrough: true },
            },
          ),
        ]),
      );
      expect(preview.students[0].review?.fields).toContainEqual(
        expect.objectContaining({ field: conflict, status: 'conflicting' }),
      );
      const saved = (await applyStudentScan(preview, [10000])).updatedRecords[10000];
      expect(saved.gradeLevels).toEqual({ current: grade, target: 9 });
      expect(saved.exclusiveWeaponLevels?.current).toBe(level);
      expect(saved.scanObservation?.availability?.weaponUpgrade).toBeUndefined();
      expect(saved.bondDetailData?.currentBond).toBe(13);
    },
  );

  it('accepts a readable level within the saved weapon cap when the rank is missing', async () => {
    state.forms.set(10000, { studentId: 10000, gradeLevels: { current: 7, target: 8 } });
    const preview = await previewStudentScan(
      scan([row(10000, { star: 5, ue_level: 40 }, { missing: ['ue'] })]),
    );
    const saved = (await applyStudentScan(preview, [10000])).updatedRecords[10000];
    expect(saved.exclusiveWeaponLevels?.current).toBe(40);
  });

  it('ignores a level above the read weapon grade cap', async () => {
    const preview = await previewStudentScan(scan([row(10000, { ue: 1, ue_level: 31 })]));
    expect(preview.students[0].warnings).toContain(
      'Invalid ue_level was ignored (above the Exclusive Weapon level cap).',
    );
    await applyStudentScan(preview, [10000]);
    expect(state.forms.get(10000)?.gradeLevels?.current).toBe(6);
    expect(state.forms.get(10000)?.exclusiveWeaponLevels).toBeUndefined();
  });

  it('protects equal and older observations, including retrying a preview', async () => {
    const preview = await previewStudentScan(scan([row()]));
    await applyStudentScan(preview, [10000]);
    expect((await applyStudentScan(preview, [10000])).skippedStudentIds).toEqual([10000]);
    for (const observedAt of [EARLY, LATE]) {
      const stale = await previewStudentScan(scan([row(10000, { level: 1 }, { observedAt })]));
      expect(stale.students[0].canApply).toBe(false);
    }
    expect(state.forms.get(10000)?.characterLevels?.current).toBe(80);
    expect(state.history).toHaveBeenCalledOnce();
  });

  it('persists later freshness without a noisy history event when observations are unchanged', async () => {
    await applyStudentScan(await previewStudentScan(scan([row()])), [10000]);
    state.history.mockClear();
    const preview = await previewStudentScan(
      scan([row(10000, { level: 80 }, { observedAt: LATER })]),
    );
    expect(preview.students[0].changes.map(({ field }) => field)).toEqual(['observedAt']);
    await applyStudentScan(preview, [10000]);
    expect(state.forms.get(10000)?.scanObservation?.observedAt).toBe(new Date(LATER).toISOString());
    expect(state.history).not.toHaveBeenCalled();
  });

  it('saves recruitment directly and retains within-level bond EXP when that level was unchanged', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      bondDetailData: { currentBond: 20, currentBondExp: 10, targetBond: 25, targetBondExp: 30 },
    });
    const preview = await previewStudentScan(scan([row(10000, { bond: 20 })]));
    expect(preview.students[0].changes).toContainEqual({
      field: 'isOwned',
      before: null,
      after: true,
    });
    await applyStudentScan(preview, [10000]);
    const saved = state.forms.get(10000)!;
    expect(saved.isOwned).toBe(true);
    expect(saved.bondDetailData).toEqual({
      currentBond: 20,
      currentBondExp: 10,
      targetBond: 25,
      targetBondExp: 30,
    });
  });

  it.each([
    { description: 'first', previousScan: undefined },
    { description: 'newer', previousScan: { observedAt: EARLY } },
  ])(
    'confirms recruitment from a valid $description scan for an explicitly unowned student',
    async ({ previousScan }) => {
      state.forms.set(10000, {
        studentId: 10000,
        isOwned: false,
        characterLevels: { current: 70, target: 90 },
        ...(previousScan ? { scanObservation: previousScan } : {}),
      });
      const preview = await previewStudentScan(scan([row()]));
      expect(preview.students[0].canApply).toBe(true);
      expect(preview.students[0].changes).toContainEqual({
        field: 'isOwned',
        before: false,
        after: true,
      });

      await applyStudentScan(preview, [10000]);
      expect(state.forms.get(10000)).toMatchObject({
        isOwned: true,
        characterLevels: { current: 80, target: 90 },
        scanObservation: {
          observedAt: new Date(LATE).toISOString(),
        },
      });
    },
  );

  it('skips an identical legacy capture for an explicitly unowned student', async () => {
    const initial: FormRecord = {
      studentId: 10000,
      isOwned: false,
      characterLevels: { current: 85, target: 90 },
      bondDetailData: { currentBond: 30, currentBondExp: 13, targetBond: 50, targetBondExp: 7 },
      skillLevels: {
        Ex: { current: 4, target: 5 },
        Public: { current: 8, target: 10 },
        Passive: { current: 8, target: 10 },
        ExtraPassive: { current: 8, target: 10 },
      },
      exclusiveGearLevel: { current: 2, target: 2 },
      scanObservation: {
        observedAt: new Date(LATE).toISOString(),
        weaponLevel: 40,
        availability: {
          observedAt: new Date(LATE).toISOString(),
          unlockMystic: false,
          fourthGear: 'equipped',
        },
      },
    };
    state.forms.set(10000, structuredClone(initial));
    const preview = await previewStudentScan(
      scan([
        row(
          10000,
          { level: 1, bond: 1, ex: 1, ue_level: 1 },
          {
            availability: { unlockMystic: true, fourthGear: 'empty' },
          },
        ),
      ]),
    );
    expect(preview.students[0].canApply).toBe(false);
    expect(preview.students[0].changes).toEqual([]);

    const result = await applyStudentScan(preview, [10000]);
    expect(result.skippedStudentIds).toEqual([10000]);
    expect(state.forms.get(10000)).toEqual(initial);
    expect(state.history).not.toHaveBeenCalled();
  });

  it('does not let a repeated capture undo a later manual unrecruit', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      isOwned: false,
      characterLevels: { current: 85, target: 90 },
      scanObservation: { observedAt: EARLY },
    });
    await applyStudentScan(await previewStudentScan(scan([row()])), [10000]);
    expect(state.forms.get(10000)?.isOwned).toBe(true);

    const manuallyUnrecruited = { ...state.forms.get(10000)!, isOwned: false };
    state.forms.set(10000, structuredClone(manuallyUnrecruited));
    state.history.mockClear();
    const repeated = await previewStudentScan(scan([row(10000, { level: 1 })]));
    expect(repeated.students[0].canApply).toBe(false);
    expect(repeated.students[0].changes).toEqual([]);
    expect((await applyStudentScan(repeated, [10000])).skippedStudentIds).toEqual([10000]);
    expect(state.forms.get(10000)).toEqual(manuallyUnrecruited);
    expect(state.history).not.toHaveBeenCalled();
  });

  it('preserves recruitment when a capture is older or lacks usable data', async () => {
    for (const [observedAt, current] of [
      [EARLY, { level: 90 }],
      [LATER, { level: 150, basic: 99 }],
    ] as const) {
      const initial: FormRecord = {
        studentId: 10000,
        isOwned: false,
        characterLevels: { current: 85, target: 90 },
        scanObservation: { observedAt: LATE },
      };
      state.forms.set(10000, structuredClone(initial));
      const preview = await previewStudentScan(scan([row(10000, current, { observedAt })]));
      expect(preview.students[0].canApply).toBe(false);
      expect(preview.students[0].changes).toEqual([]);
      expect((await applyStudentScan(preview, [10000])).skippedStudentIds).toEqual([10000]);
      expect(state.forms.get(10000)).toEqual(initial);
    }
    expect(state.history).not.toHaveBeenCalled();
  });

  it('keeps the prior sibling indicator and its capture date across partial snapshots', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      scanObservation: {
        observedAt: EARLY,
        availability: { observedAt: EARLY, unlockMystic: true, fourthGear: 'available' },
      },
    });
    await applyStudentScan(
      await previewStudentScan(
        scan([row(10000, { level: 80 }, { availability: { unlockMystic: false } })]),
      ),
      [10000],
    );
    expect(state.forms.get(10000)?.scanObservation?.availability).toEqual({
      observedAt: new Date(LATE).toISOString(),
      unlockMystic: false,
      fourthGear: 'available',
      fieldObservedAt: { fourthGear: new Date(EARLY).toISOString() },
    });
    await applyStudentScan(
      await previewStudentScan(scan([row(10000, { level: 85 }, { observedAt: LATER })])),
      [10000],
    );
    expect(state.forms.get(10000)?.scanObservation?.availability).toEqual({
      observedAt: new Date(LATE).toISOString(),
      unlockMystic: false,
      fourthGear: 'available',
      fieldObservedAt: { fourthGear: new Date(EARLY).toISOString() },
    });
  });

  it('clears an earlier ready-to-equip marker when a newer scan reads an equipped tier', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      exclusiveGearLevel: { current: 0, target: 2 },
      scanObservation: {
        observedAt: EARLY,
        availability: { observedAt: EARLY, fourthGear: 'available' },
      },
    });
    const preview = await previewStudentScan(scan([row(10000, { gear_bond: 1 })]));
    const result = await applyStudentScan(preview, [10000]);
    expect(result.updatedRecords[10000].exclusiveGearLevel).toEqual({ current: 1, target: 2 });
    expect(preview.students[0].review?.fields).toContainEqual({
      field: 'gear4_state',
      saved: 'available',
      scanned: 'equipped',
      target: null,
      targetAfter: null,
    });
    expect(result.updatedRecords[10000].scanObservation?.availability).toEqual({
      observedAt: new Date(LATE).toISOString(),
      fieldObservedAt: { fourthGear: new Date(LATE).toISOString() },
    });
  });

  it('retains equipped evidence when the tier is unread and clears it on a later explicit zero', async () => {
    const preview = await previewStudentScan(
      scan([row(10000, {}, { availability: { fourthGear: 'equipped' }, missing: ['gear_bond'] })]),
    );
    const result = await applyStudentScan(preview, [10000]);
    expect(result.updatedRecords[10000].exclusiveGearLevel?.current).toBe(0);
    expect(result.updatedRecords[10000].scanObservation?.availability?.fourthGear).toBe('equipped');
    const empty = await previewStudentScan(
      scan([row(10000, { gear_bond: 0 }, { observedAt: LATER })]),
    );
    expect(empty.students[0].review?.fields).toContainEqual({
      field: 'gear4_state',
      saved: 'equipped',
      scanned: 'empty',
      target: null,
      targetAfter: null,
    });
    await applyStudentScan(empty, [10000]);
    expect(state.forms.get(10000)?.scanObservation?.availability?.fourthGear).toBeUndefined();
  });

  it('retains the freshness timestamp for a fourth gear state encoded only by the tier', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      exclusiveGearLevel: { current: 2, target: 2 },
      scanObservation: {
        observedAt: EARLY,
        availability: { observedAt: LATER, fieldObservedAt: { fourthGear: LATER } },
      },
    });
    await applyStudentScan(
      await previewStudentScan(
        scan([row(10000, { level: 90 }, { availability: { fourthGear: 'available' } })]),
      ),
      [10000],
    );
    expect(state.forms.get(10000)?.exclusiveGearLevel?.current).toBe(2);
    expect(state.forms.get(10000)?.scanObservation?.availability).toEqual({
      observedAt: LATER,
      fieldObservedAt: { fourthGear: LATER },
    });
  });

  it('absorbs a redundant equipped state from a legacy record without a false history delta', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      isOwned: true,
      exclusiveGearLevel: { current: 2, target: 2 },
      scanObservation: {
        observedAt: EARLY,
        availability: { observedAt: EARLY, fourthGear: 'equipped' },
      },
    });
    const preview = await previewStudentScan(scan([row(10000, { gear_bond: 2 })]));
    expect(preview.students[0].changes.map(({ field }) => field)).toEqual(['observedAt']);
    await applyStudentScan(preview, [10000]);
    expect(state.forms.get(10000)?.scanObservation?.availability?.fourthGear).toBeUndefined();
    expect(state.history).not.toHaveBeenCalled();
  });

  it('applies selected rows only, and does not trust modified preview changes', async () => {
    const preview = await previewStudentScan(scan([row(), row(10001)]));
    preview.students[0].changes[0].after = 999;
    const result = await applyStudentScan(preview, [10000, 999999]);
    expect(result.updatedStudentIds).toEqual([10000]);
    expect(state.forms.get(10000)?.characterLevels?.current).toBe(80);
    expect(state.forms.get(10000)?.isOwned).toBe(true);
    expect(state.forms.has(10001)).toBe(false);
  });

  it('requires a new preview after concurrent local form changes', async () => {
    const preview = await previewStudentScan(scan([row()]));
    state.forms.set(10000, { studentId: 10000, characterLevels: { current: 50, target: 90 } });
    expect((await applyStudentScan(preview, [10000])).skippedStudentIds).toEqual([10000]);
    expect(state.forms.get(10000)?.characterLevels).toEqual({ current: 50, target: 90 });
    expect(state.history).not.toHaveBeenCalled();
  });

  it('preserves separate availability freshness and ignores contradictory fourth gear information', async () => {
    state.forms.set(10000, {
      studentId: 10000,
      scanObservation: {
        observedAt: EARLY,
        availability: { observedAt: LATER, unlockMystic: false, fourthGear: 'equipped' },
      },
    });
    await applyStudentScan(
      await previewStudentScan(
        scan([
          row(10000, { level: 90 }, { availability: { unlockMystic: true, fourthGear: 'empty' } }),
        ]),
      ),
      [10000],
    );
    expect(state.forms.get(10000)?.scanObservation?.availability).toEqual({
      observedAt: LATER,
      unlockMystic: false,
      fourthGear: 'equipped',
    });
    const preview = await previewStudentScan(
      scan([
        row(10001, { level: 80, gear_bond: 2 }, { availability: { fourthGear: 'available' } }),
      ]),
    );
    expect(preview.students[0].warnings).toContain(
      'Fourth gear tier and availability contradict each other; both were ignored.',
    );
    await applyStudentScan(preview, [10001]);
    expect(state.forms.get(10001)?.exclusiveGearLevel?.current).toBe(0);
    expect(state.forms.get(10001)?.scanObservation?.availability).toBeUndefined();
  });

  it('does not publish any partial batch or history after a transaction failure', async () => {
    const preview = await previewStudentScan(scan([row(), row(10001)]));
    state.failWrite = true;
    await expect(applyStudentScan(preview, [10000, 10001])).rejects.toThrow('quota failure');
    expect(state.forms.size).toBe(0);
    expect(state.history).not.toHaveBeenCalled();
  });
});
