import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { signInGoogle, linkGoogle } from '@/server/auth/google';

const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  linkIdentity: vi.fn(),
  signInWithOAuth: vi.fn(),
}));
const rememberInvite = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/invite-cookie', () => ({ rememberInvite, clearRememberedInvite: vi.fn() }));
vi.mock('@/server/auth/client', () => ({ createAuthClient: async () => ({ auth }) }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw Error('redirect:' + url);
  },
}));
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'public');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.example');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ external: { google: true } })),
  );
  auth.getUser.mockResolvedValue({ data: { user: { id: 'original' } } });
  rememberInvite.mockResolvedValue(true);
  for (const method of [auth.linkIdentity, auth.signInWithOAuth])
    method.mockResolvedValue({ data: { url: 'https://oauth.example' } });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('сохраняет приглашение для входа Google', async () => {
  const dest = '/invite/' + 'a'.repeat(32);
  await expect(signInGoogle(dest)).rejects.toThrow('redirect:https://oauth.example');
  expect(rememberInvite).toHaveBeenCalledWith(dest);
  expect(auth.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'google',
    options: {
      redirectTo: 'https://family.example/auth/callback',
      queryParams: { prompt: 'select_account' },
    },
  });
  expect(auth.linkIdentity).not.toHaveBeenCalled();
});
it('подключает Google к текущей учётной записи без создания нового сеанса входа', async () => {
  await expect(linkGoogle()).rejects.toThrow('redirect:https://oauth.example');
  expect(auth.linkIdentity).toHaveBeenCalledWith({
    provider: 'google',
    options: {
      redirectTo: 'https://family.example/auth/callback?next=/settings',
      queryParams: { prompt: 'select_account' },
    },
  });
  expect(auth.signInWithOAuth).not.toHaveBeenCalled();
});
it('не начинает привязку без пользователя и показывает отключённого провайдера', async () => {
  auth.getUser.mockResolvedValue({ data: { user: null } });
  expect(await linkGoogle()).toHaveProperty('error');
  expect(auth.linkIdentity).not.toHaveBeenCalled();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ external: { google: false } })),
  );
  expect((await signInGoogle()).error).toContain('не включён');
  expect(auth.signInWithOAuth).not.toHaveBeenCalled();
});
