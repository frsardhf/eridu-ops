import { describe, expect, it } from 'vitest';
import {
  isScanUpgradeReady,
  isUpcomingOnServer,
  resolveFourthGearState,
} from '../studentAvailabilityUtils';
import { MAX_GRADE, WEAPON_STAR_THRESHOLD } from '@/lib/constants/gameConstants';

describe('fourth gear availability', () => {
  it('treats a known tier as equipped even when a saved ready marker lingers', () => {
    const availability = { observedAt: '', fourthGear: 'available' } as const;
    expect(resolveFourthGearState(undefined, 2)).toBe('equipped');
    expect(resolveFourthGearState(availability.fourthGear, 2)).toBe('equipped');
    expect(isScanUpgradeReady('fourthGear', availability, 2)).toBe(false);
    expect(isScanUpgradeReady('fourthGear', availability, 0)).toBe(true);
  });

  it('keeps equipped without a readable tier distinct from empty and unknown', () => {
    expect(resolveFourthGearState('equipped', 0)).toBe('equipped');
    expect(resolveFourthGearState(undefined, 0)).toBe('empty');
    expect(resolveFourthGearState(undefined)).toBeUndefined();
  });
});

describe('weapon upgrade availability', () => {
  it.each(Array.from({ length: MAX_GRADE - WEAPON_STAR_THRESHOLD }, (_, i) => i + 1))(
    'shows the UE%i action only at its exact stored prerequisite grade',
    (next) => {
      const availability = { observedAt: '', weaponUpgrade: next };
      const prerequisite = WEAPON_STAR_THRESHOLD + next - 1;
      expect(isScanUpgradeReady('weaponUpgrade', availability, undefined, prerequisite)).toBe(true);
      expect(isScanUpgradeReady('weaponUpgrade', availability, undefined, prerequisite - 1)).toBe(
        false,
      );
      expect(isScanUpgradeReady('weaponUpgrade', availability, undefined, prerequisite + 1)).toBe(
        false,
      );
      expect(isScanUpgradeReady('weaponUpgrade', availability)).toBe(false);
    },
  );

  it('hides absent, unavailable and invalid readiness values', () => {
    expect(isScanUpgradeReady('weaponUpgrade', undefined, undefined, WEAPON_STAR_THRESHOLD)).toBe(
      false,
    );
    for (const next of [
      undefined,
      false,
      0,
      -1,
      1.5,
      Number.NaN,
      MAX_GRADE - WEAPON_STAR_THRESHOLD + 1,
    ] as const) {
      expect(
        isScanUpgradeReady(
          'weaponUpgrade',
          { observedAt: '', weaponUpgrade: next },
          undefined,
          WEAPON_STAR_THRESHOLD,
        ),
      ).toBe(false);
    }
  });
});

describe('regional student availability', () => {
  it('uses the server release flag independently of ownership or language', () => {
    const student = { IsReleased: [true, false, false] };
    expect(isUpcomingOnServer(student, 'jp')).toBe(false);
    expect(isUpcomingOnServer(student, 'global')).toBe(true);
    expect(isUpcomingOnServer(student, 'cn')).toBe(true);
    expect(isUpcomingOnServer({ IsReleased: [true, true, false] }, 'global')).toBe(false);
  });

  it('does not label unknown release metadata as upcoming', () => {
    expect(isUpcomingOnServer({}, 'global')).toBe(false);
    expect(isUpcomingOnServer({ IsReleased: [true] }, 'global')).toBe(false);
  });
});
