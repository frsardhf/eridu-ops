import { afterEach, expect, it, vi } from 'vitest';
import { getBond100Players, getBond100StudentEntries, getBond100Summary } from '../bond100Service';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('reports Hall failures in production and lets a new request recover', async () => {
  vi.stubEnv('DEV', false);
  const fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
  vi.stubGlobal('fetch', fetch);
  await expect(getBond100Summary()).rejects.toThrow('503');
  await expect(getBond100Players()).rejects.toThrow('503');
  await expect(getBond100StudentEntries(20039)).rejects.toThrow('503');
  fetch.mockResolvedValueOnce(Response.json({ players: [] }));
  await expect(getBond100Players()).resolves.toEqual({ players: [] });
});

it('retains marked demo data for local development', async () => {
  vi.stubEnv('DEV', true);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  await expect(getBond100Players()).resolves.toMatchObject({ isMock: true });
});
