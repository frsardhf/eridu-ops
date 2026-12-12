// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';
import StudentScanAvailability from '../StudentScanAvailability.vue';

vi.mock('@/locales', () => ({
  $t: (key: string, params?: Record<string, string | number>) =>
    params ? `${key} ${Object.values(params).join(' ')}` : key,
}));

const timestamp = '2026-11-28T02:17:53.000Z';

describe('StudentScanAvailability', () => {
  it('shows distinct card markers and accessible labels for both observed actions', () => {
    const root = document.createElement('div');
    const app = createApp(StudentScanAvailability, {
      compact: true,
      availability: { observedAt: timestamp, unlockMystic: true, fourthGear: 'available' },
    });
    app.mount(root);
    try {
      const badges = [...root.querySelectorAll('[role="img"]')];
      expect(badges.map((badge) => badge.getAttribute('aria-label'))).toEqual([
        'studentScan.unlockMystic',
        'studentScan.fourthGearAvailable',
      ]);
      expect(badges[0]?.getAttribute('title')).toContain('studentScan.observedAt');
    } finally {
      app.unmount();
    }
  });

  it('clears the card or Info prompt after refreshed observations', async () => {
    const root = document.createElement('div');
    const availability = ref<NonNullable<FormRecord['scanObservation']>['availability']>();
    const app = createApp({
      render: () => h(StudentScanAvailability, { availability: availability.value }),
    });
    app.mount(root);
    try {
      expect(root.querySelector('ul')).toBeNull();

      availability.value = { observedAt: timestamp, unlockMystic: false, fourthGear: 'available' };
      await nextTick();
      expect(root.textContent).toContain('studentScan.availabilityTitle');
      expect(root.textContent).toContain('studentScan.fourthGearAvailable');
      expect(root.textContent).not.toContain('studentScan.unlockMystic');

      availability.value = { observedAt: timestamp, unlockMystic: false, fourthGear: 'equipped' };
      await nextTick();
      expect(root.querySelector('ul')).toBeNull();
    } finally {
      app.unmount();
    }
  });

  it('adds a blue weapon sparkle to the existing compact availability row', () => {
    const root = document.createElement('div');
    const app = createApp(StudentScanAvailability, {
      compact: true,
      currentGrade: 5,
      availability: {
        observedAt: timestamp,
        unlockMystic: true,
        fourthGear: 'available',
        weaponUpgrade: 1,
      },
    });
    app.mount(root);
    try {
      const badges = [...root.querySelectorAll('[role="img"]')];
      expect(root.querySelectorAll('ul')).toHaveLength(1);
      expect(badges.map((badge) => badge.getAttribute('aria-label'))).toEqual([
        'studentScan.unlockMystic',
        'studentScan.fourthGearAvailable',
        'studentScan.equipWeaponReady',
      ]);
      expect(badges[2]?.classList.contains('scan-availability-icon--weapon')).toBe(true);
      expect(badges[2]?.querySelector('path')?.getAttribute('d')).toBe(
        badges[0]?.querySelector('path')?.getAttribute('d'),
      );
    } finally {
      app.unmount();
    }
  });

  it('uses the next weapon rank and its own observation time in the Info prompt', () => {
    const root = document.createElement('div');
    const weaponTimestamp = '2026-12-08T00:00:00.000Z';
    const app = createApp(StudentScanAvailability, {
      currentGrade: 6,
      availability: {
        observedAt: timestamp,
        unlockMystic: true,
        weaponUpgrade: 2,
        fieldObservedAt: { weaponUpgrade: weaponTimestamp },
      },
    });
    app.mount(root);
    try {
      expect(root.textContent).toContain('studentScan.weaponBreakthroughReady 1 2');
      const dates = [...root.querySelectorAll('.scan-availability-date')].map(
        (date) => date.textContent,
      );
      expect(dates).toHaveLength(2);
      expect(dates[0]).not.toBe(dates[1]);
    } finally {
      app.unmount();
    }
  });

  it('hides stale weapon readiness when the stored current grade changes', async () => {
    const root = document.createElement('div');
    const grade = ref<number>();
    const app = createApp({
      render: () =>
        h(StudentScanAvailability, {
          compact: true,
          currentGrade: grade.value,
          availability: { observedAt: timestamp, weaponUpgrade: 3 },
        }),
    });
    app.mount(root);
    try {
      expect(root.querySelector('ul')).toBeNull();
      grade.value = 7;
      await nextTick();
      expect(root.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
        'studentScan.weaponBreakthroughReady 2 3',
      );
      grade.value = 8;
      await nextTick();
      expect(root.querySelector('ul')).toBeNull();
    } finally {
      app.unmount();
    }
  });
});
