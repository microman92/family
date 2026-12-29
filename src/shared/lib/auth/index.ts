import { z } from 'zod';

export const emailSchema = z.email('Введите корректный email').max(254);
export const passwordSchema = z
  .string()
  .min(8, 'Не менее 8 символов')
  .max(128, 'Не более 128 символов');
export const familyNameSchema = z
  .string()
  .trim()
  .min(1, 'Введите название семьи')
  .max(100, 'Не более 100 символов');

export type AuthState = { error?: string; message?: string };
export type InviteState = AuthState & { url?: string; qr?: string; inviteId?: string };

export function isInvitePath(path: string) {
  return /^\/invite\/[A-Za-z0-9_-]{32}$/.test(path);
}

export function safeAuthDestination(value: string | null): string {
  if (
    !value ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    /[\u0000-\u001f]/.test(value)
  )
    return '/dashboard';
  return value;
}
export type BotState = AuthState & { url?: string; pending?: boolean };
export type BotStatus = 'idle' | 'pending' | 'linked' | 'enabled' | 'unavailable';

export function invitationStatus(
  invite: { accepted_at: string | null; revoked_at: string | null; expires_at: string },
  now = Date.now(),
): 'accepted' | 'revoked' | 'expired' | 'active' {
  if (invite.accepted_at) return 'accepted';
  if (invite.revoked_at) return 'revoked';
  return Date.parse(invite.expires_at) > now ? 'active' : 'expired';
}
