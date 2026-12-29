import { afterEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  cookie: null as string | null,
  options: null as unknown,
  signOut: vi.fn(),
  signInWithPassword: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    set: (_name: string, value: string) => {
      session.cookie = value;
    },
    get: () => (session.cookie ? { value: session.cookie } : undefined),
    delete: () => {
      session.cookie = null;
    },
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/server/auth/client', () => ({
  createAuthClient: async () => ({
    auth: {
      signOut: session.signOut,
      signInWithPassword: session.signInWithPassword,
      signInWithOAuth: async (options: unknown) => {
        session.options = options;
        return { data: { url: 'https://auth.example/start' }, error: null };
      },
    },
  }),
}));
vi.mock('@/server/auth/config', () => ({
  getSupabaseConfig: () => ({ url: 'https://supabase.example', key: 'key' }),
}));
import {
  leaveInvitation,
  authenticateForInvite,
  signInTelegramForInvite,
  switchAccountForInvite,
  signOut,
} from '@/server/auth/actions';

describe('Вход по семейному приглашению', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    session.cookie = null;
    session.options = null;
    session.signOut.mockReset();
    session.signInWithPassword.mockReset();
  });
  it('сохраняет приглашение и передаёт Supabase точный адрес callback', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.example');
    const invite = '/invite/' + 'a'.repeat(32);
    await expect(signInTelegramForInvite(invite)).rejects.toThrow(
      'redirect:https://auth.example/start',
    );
    expect(session.cookie).toBe(invite);
    expect(session.options).toEqual({
      provider: 'custom:telegram',
      options: { redirectTo: 'https://family.example/auth/callback' },
    });
  });
  it('отклоняет внешние и повреждённые адреса', async () => {
    expect(await signInTelegramForInvite('https://example.com')).toMatchObject({
      error: expect.any(String),
    });
    expect(session.cookie).toBeNull();
  });
  it('отказ от приглашения снимает возврат на ссылку без выхода из аккаунта', async () => {
    session.cookie = '/invite/' + 'b'.repeat(32);
    await expect(leaveInvitation()).rejects.toThrow('redirect:/onboarding');
    expect(session.cookie).toBeNull();
    expect(session.signOut).not.toHaveBeenCalled();
  });
  it('проверяет ссылку до входа и возвращает на неё после проверки пароля', async () => {
    const invite = '/invite/' + 'c'.repeat(32);
    const form = new FormData();
    form.set('email', 'guest@example.com');
    form.set('password', 'fixture-password');
    expect(await authenticateForInvite('login', 'https://example.com', {}, form)).toHaveProperty(
      'error',
    );
    expect(session.signInWithPassword).not.toHaveBeenCalled();
    session.signInWithPassword.mockResolvedValue({ error: null });
    await expect(authenticateForInvite('login', invite, {}, form)).rejects.toThrow(
      'redirect:' + invite,
    );
    expect(session.cookie).toBe(invite);
  });
  it('выход очищает приглашение и завершает только текущий сеанс', async () => {
    session.cookie = '/invite/' + 'a'.repeat(32);
    session.signOut.mockResolvedValue({ error: null });
    await expect(signOut()).rejects.toThrow('redirect:/login');
    expect(session.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(session.cookie).toBeNull();
  });
  it('при смене аккаунта завершает только текущий сеанс и сохраняет приглашение', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.example');
    session.signOut.mockResolvedValue({ error: null });
    await expect(switchAccountForInvite('a'.repeat(32))).rejects.toThrow(
      'redirect:/login?next=%2Finvite%2F' + 'a'.repeat(32),
    );
    expect(session.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(session.cookie).toBe('/invite/' + 'a'.repeat(32));
  });
  it('не выходит при повреждённой ссылке и не начинает OAuth после ошибки выхода', async () => {
    expect(await switchAccountForInvite('invalid')).toHaveProperty('error');
    expect(session.signOut).not.toHaveBeenCalled();
    session.signOut.mockResolvedValue({ error: new Error('unavailable') });
    expect(await switchAccountForInvite('a'.repeat(32))).toHaveProperty('error');
    expect(session.options).toBeNull();
  });
});
