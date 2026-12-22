// @vitest-environment jsdom
import { createApp, h, nextTick, ref } from 'vue';
import { expect, it } from 'vitest';
import Bond100PlayersPanel from '../Bond100PlayersPanel.vue';
import type { Bond100Player } from '@/types/bond100';

it('expands same-name accounts independently across filters', async () => {
  const players: Bond100Player[] = [1, 2].map((id) => ({
    serverRegion: 'global_kr',
    playerName: 'Same',
    studentIds: [id],
    count: 1,
  }));
  const query = ref('');
  const root = document.createElement('div');
  const app = createApp(() =>
    h(Bond100PlayersPanel, {
      players,
      searchQuery: query.value,
      serverFilter: 'all',
      serverOptions: [],
      roster: [],
    }),
  );
  app.mount(root);
  try {
    root.querySelectorAll<HTMLButtonElement>('.b100p-row')[1].click();
    await nextTick();
    expect(root.querySelectorAll('.b100p-detail')).toHaveLength(1);
    expect(root.querySelector('.b100p-detail-name')?.textContent).toBe('2');
    query.value = 'hidden';
    await nextTick();
    query.value = '';
    await nextTick();
    expect(root.querySelector('.b100p-detail-name')?.textContent).toBe('2');
  } finally {
    app.unmount();
  }
});
