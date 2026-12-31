import { SettingsPage } from '@/_pages/settings';
import { createAuthClient, getSupabaseConfig } from '@/server/auth/index.server';
import {
  updateProfile,
  updateTimeZone,
  updateAvatar,
  removeAvatar,
  requestEmailChange,
  requestPasswordReset,
} from '@/server/profile/index.server';
import { redirect } from 'next/navigation';
import { changePasswordLogin } from '@/server/auth/password-actions';
import { internalLoginEmail, isTelegramUser } from '@/server/auth/password-login';

import { linkGoogle } from '@/server/auth/google';
import { manageBot } from '@/server/telegram/actions';
import { botStatus } from '@/server/telegram/notifications';

export const metadata = { title: 'Настройки' };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ google?: string }>;
}) {
  if (!getSupabaseConfig()) return <SettingsPage />;
  const client = await createAuthClient(false);
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) redirect('/login');
  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('display_name,avatar_path,timezone')
    .eq('user_id', user.id)
    .single();
  if (profileError || !profile) throw new Error('Не удалось загрузить профиль');
  const { data: accountLogin, error: loginError } = await client
    .from('account_logins')
    .select('username')
    .eq('user_id', user.id)
    .maybeSingle();
  if (loginError && !['42P01', 'PGRST205'].includes(loginError.code))
    throw new Error('Не удалось загрузить данные входа');
  const { data: member } = await client
    .from('family_members')
    .select('id,role')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  const adult = member && member.role !== 'child' ? member.id : null;
  const { data: birthday } = adult
    ? await client
        .from('calendar_events')
        .select('start_day,year_known')
        .eq('subject_member_id', adult)
        .maybeSingle()
    : { data: null };
  let avatarUrl: string | null = null;
  if (profile.avatar_path) {
    const { data } = await client.storage
      .from('profile-avatars')
      .createSignedUrl(profile.avatar_path, 3600);
    avatarUrl = data?.signedUrl ?? null;
  }
  return (
    <SettingsPage
      preferences={{
        zone: profile.timezone,
        zones: [...new Set([profile.timezone, 'UTC', ...Intl.supportedValuesOf('timeZone')])],
        save: updateTimeZone,
      }}
      admin={member?.role === 'admin'}
      member={adult}
      birthday={
        birthday
          ? new Date(birthday.start_day + 'T00:00:00Z').toLocaleDateString('ru-RU', {
              timeZone: 'UTC',
              day: 'numeric',
              month: 'long',
              year: birthday.year_known ? 'numeric' : undefined,
            })
          : undefined
      }
      google={{
        linked: !!user.identities?.some((i) => i.provider === 'google'),
        failed: (await searchParams).google === 'failed',
        connect: linkGoogle,
      }}
      telegram={{ status: await botStatus(user.id), action: manageBot }}
      profile={{
        name: profile.display_name,
        avatarUrl,
        email: internalLoginEmail(user.email) ? null : user.email || null,
        emailConfirmed: Boolean(
          user.email && user.email_confirmed_at && !internalLoginEmail(user.email),
        ),
        passwordLogin: accountLogin
          ? { username: accountLogin.username, save: changePasswordLogin }
          : null,
        canCreateLogin: isTelegramUser(user) && !loginError,
        technicalEmail: internalLoginEmail(user.email),
        updateName: updateProfile,
        updateAvatar,
        removeAvatar,
        updateEmail: requestEmailChange,
        resetPassword: requestPasswordReset,
      }}
    />
  );
}
