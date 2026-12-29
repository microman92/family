import { invitationStatus } from '@/shared/lib/auth';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/server/auth/google', () => ({ signInGoogle: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/_pages/access', () => ({ AccessPage: () => null }));
vi.mock('@/server/auth/index.server', () => ({
  getSupabaseConfig: () => ({ url: 'https://supabase.test', key: 'test' }),
  createAuthClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user' } }, error: null }) },
  }),
  authenticate: () => {},
  authenticateForInvite: () => {},
  signInTelegram: () => {},
  signInTelegramForInvite: () => {},
}));
import Page from '../../app/(auth)/login/page';

describe('Вход по приглашению', () => {
  it('возвращает уже авторизованного пользователя к приглашению', async () => {
    await expect(
      Page({ searchParams: Promise.resolve({ next: '/invite/' + 'a'.repeat(32) }) }),
    ).rejects.toThrow('redirect:/invite/' + 'a'.repeat(32));
  });
  it('не отправляет пользователя на повреждённую ссылку', async () => {
    await expect(
      Page({ searchParams: Promise.resolve({ next: '/invite/invalid' }) }),
    ).rejects.toThrow('redirect:/onboarding');
  });
  it('не перенаправляет на внешний сайт', async () => {
    await expect(
      Page({ searchParams: Promise.resolve({ next: 'https://example.com' }) }),
    ).rejects.toThrow('redirect:/onboarding');
  });
});

describe('Статус приглашения', () => {
  const invite = { accepted_at: null, revoked_at: null, expires_at: '2026-12-01T00:00:00Z' };
  const now = Date.parse(invite.expires_at);
  it('считает приглашение истёкшим ровно на границе срока', () => {
    expect(invitationStatus(invite, now - 1)).toBe('active');
    expect(invitationStatus(invite, now)).toBe('expired');
    expect(invitationStatus({ ...invite, expires_at: 'invalid' }, now)).toBe('expired');
  });
  it('сохраняет причину закрытия после истечения срока', () => {
    expect(invitationStatus({ ...invite, accepted_at: '2026-11-30' }, now)).toBe('accepted');
    expect(invitationStatus({ ...invite, revoked_at: '2026-11-30' }, now)).toBe('revoked');
  });
});
