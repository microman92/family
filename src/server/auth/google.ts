'use server';

import { redirect } from 'next/navigation';
import { createAuthClient } from './client';
import { getSupabaseConfig } from './config';
import { rememberInvite, clearRememberedInvite } from './invite-cookie';
import { authOrigin } from './origin';
import type { AuthState } from '@/shared/lib/auth';

async function googleFlow(link: boolean, invitation?: string): Promise<AuthState> {
  const config = getSupabaseConfig();
  if (!config) return { error: 'Сервис входа пока не настроен.' };
  try {
    const response = await fetch(new URL('/auth/v1/settings', config.url), {
      headers: { apikey: config.key },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return { error: 'Сервис входа временно недоступен.' };
    if ((await response.json()).external?.google !== true)
      return { error: 'Вход через Google пока не включён. Используйте прежний способ входа.' };
  } catch {
    return { error: 'Не удалось проверить доступность Google. Повторите попытку.' };
  }
  const client = await createAuthClient();
  if (link) {
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return { error: 'Сначала войдите в свой аккаунт Family.' };
    if (data.user.identities?.some((i) => i.provider === 'google'))
      return { message: 'Google уже подключён.' };
  }
  if (invitation) {
    if (!(await rememberInvite(invitation))) return { error: 'Приглашение недействительно.' };
  } else await clearRememberedInvite();
  const redirectTo = (await authOrigin()) + '/auth/callback' + (link ? '?next=/settings' : '');
  const options = {
    provider: 'google' as const,
    options: { redirectTo, queryParams: { prompt: 'select_account' } },
  };
  const { data, error } = link
    ? await client.auth.linkIdentity(options)
    : await client.auth.signInWithOAuth(options);
  if (error || !data.url)
    return {
      error: link
        ? 'Не удалось подключить Google. Проверьте, разрешена ли привязка в Supabase.'
        : 'Не удалось перейти в Google.',
    };
  redirect(data.url);
}

export async function signInGoogle(invitation?: string) {
  return googleFlow(false, invitation);
}
export async function linkGoogle() {
  return googleFlow(true);
}
