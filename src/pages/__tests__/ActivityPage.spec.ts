// @vitest-environment jsdom
import { createApp, nextTick, type SetupContext } from 'vue';
import { expect, it, vi } from 'vitest';
import ActivityPage from '../ActivityPage.vue';

const getActivityReport = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hooks/useAnalytics', () => ({ useAnalytics: () => ({ getActivityReport }) }));
vi.mock('@/lib/hooks/useNavbarSettings', () => ({
  useNavbarSettings: () => ({ currentLanguage: { value: 'en' } }),
}));
vi.mock('@/locales', () => ({ $t: (key: string) => key }));
vi.mock('@/components/navbar/GlobalNavbar.vue', () => ({ default: { render: () => null } }));
vi.mock('@/components/shared/SelectMenu.vue', async () => {
  const { h } = await import('vue');
  return {
    default: (_props: unknown, { emit }: SetupContext) =>
      h('button', { class: 'choose-range', onClick: () => emit('update:modelValue', 90) }),
  };
});

it('keeps the latest range when an earlier request finishes late', async () => {
  const report = (events: number) => ({
    generatedAt: '2026-12-08T00:00:00Z',
    summary: { events, sessions: 1, completed: 1, failed: 0 },
    daily: [{ day: '2026-12-08', events, sessions: 1 }],
    top: [],
    failures: [],
    recent: [],
  });
  let finish!: (result: unknown) => void;
  getActivityReport
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(report(900));
  const app = createApp(ActivityPage);
  const root = document.createElement('div');
  app.mount(root);
  try {
    root.querySelector<HTMLButtonElement>('.choose-range')!.click();
    await vi.waitFor(() =>
      expect(root.querySelector('.activity-stat strong')?.textContent).toBe('900'),
    );
    expect(getActivityReport).toHaveBeenLastCalledWith(90);
    finish(report(70));
    await Promise.resolve();
    await nextTick();
    expect(root.querySelector('.activity-stat strong')?.textContent).toBe('900');
    expect(root.querySelector('.activity-bar-column span')?.textContent).toBe('Dec 8');
  } finally {
    app.unmount();
  }
});
