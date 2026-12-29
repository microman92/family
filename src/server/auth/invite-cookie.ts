import 'server-only';
import { isInvitePath } from '@/shared/lib/auth';
import { cookies } from 'next/headers';

const cookieName = 'family-invite-return';

export async function rememberInvite(destination: string) {
  if (!isInvitePath(destination)) return false;
  const store = await cookies();
  const secure =
    process.env.NODE_ENV !== 'development' &&
    (process.env.NEXT_PUBLIC_APP_URL || '').startsWith('https://');
  store.set(cookieName, destination, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 900,
  });
  return true;
}

export async function getRememberedInvite() {
  const store = await cookies();
  const value = store.get(cookieName)?.value;
  return value && isInvitePath(value) ? value : null;
}

export async function clearRememberedInvite() {
  const store = await cookies();
  store.delete(cookieName);
}
