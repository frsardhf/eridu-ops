// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import type { FormRecord } from '@/lib/db/database';
import StudentScanAvailability from '../StudentScanAvailability.vue';

vi.mock('@/locales', () => ({
  $t: (key: string, params?: { date: string }) => (params ? `${key} ${params.date}` : key),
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
});
