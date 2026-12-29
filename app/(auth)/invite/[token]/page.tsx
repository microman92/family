import { TelegramConnection } from '@/features/auth';
import { manageBot } from '@/server/telegram/actions';
import { botStatus } from '@/server/telegram/notifications';
import { AccessPage } from '@/_pages/access';
import { AcceptInvitation } from '@/features/family';
import {
  acceptInvite,
  leaveInvitation,
  createAuthClient,
  getSupabaseConfig,
  confirmTelegramIdentity,
  isTelegramInviteConfigured,
  switchAccountForInvite,
} from '@/server/auth/index.server';
import { internalLoginEmail } from '@/server/auth/password-login';
import { Button } from '@/shared/ui';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { redirect } from 'next/navigation';

export const metadata = { title: 'Приглашение в семью' };
function ExitInvitation({ label = 'Продолжить без приглашения' }: { label?: string }) {
  return (
    <form action={leaveInvitation}>
      <Button className="w-full" type="submit" variant="ghost">
        {label}
      </Button>
    </form>
  );
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string; reason?: string }>;
}) {
  const { token } = await params;
  const { error: flowError, reason } = await searchParams;
  if (!getSupabaseConfig())
    return (
      <AccessPage kind="invite">
        <p>Приглашения пока не подключены.</p>
        <ExitInvitation label="Вернуться ко входу" />
      </AccessPage>
    );
  if (!/^[A-Za-z0-9_-]{32}$/.test(token))
    return (
      <AccessPage kind="invite">
        <p>
          {flowError === 'lost'
            ? 'Не удалось продолжить подтверждение. Откройте последнюю ссылку от бота в браузере, в котором входили, и попробуйте снова.'
            : 'Ссылка недействительна или истекла.'}
        </p>
        <ExitInvitation />
      </AccessPage>
    );
  const client = await createAuthClient(false);
  const {
    data: { user },
    error: userError,
  } = await client.auth.getUser();
  if (userError || !user) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);
  const hash = createHash('sha256').update(token).digest('hex');
  const { data, error } = await client.rpc('inspect_telegram_invite', { handoff_hash: hash });
  if (error || !Array.isArray(data)) throw new Error('Не удалось проверить приглашение');
  if (data.length === 0 && isTelegramInviteConfigured()) {
    const service = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
      {
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
    const { data: active, error: statusError } = await service.rpc('telegram_handoff_is_active', {
      handoff_hash: hash,
    });
    if (statusError) throw new Error('Не удалось проверить срок приглашения');
    if (!active)
      return (
        <AccessPage kind="invite" inviteHeading="Ссылка недействительна">
          <p>
            Ссылка истекла, уже использована или отозвана. Откройте исходное приглашение в Telegram.
            Если бот не выдаст новую ссылку, попросите администратора пригласить вас ещё раз.
          </p>
          <ExitInvitation />
        </AccessPage>
      );
  }
  const username = user.user_metadata?.preferred_username;
  const account =
    typeof username === 'string' && username.trim()
      ? '@' + username.trim()
      : user.email && !internalLoginEmail(user.email)
        ? user.email
        : 'профиль без публичной почты';
  const identity = (
    <p>
      Вы вошли как <strong>{account}</strong>.
    </p>
  );
  const switchProfile = (
    <AcceptInvitation
      action={switchAccountForInvite.bind(null, token)}
      label="Сменить аккаунт"
      secondary
    />
  );
  const { data: member, error: membershipError } = await client
    .from('family_members')
    .select('id')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (membershipError) throw new Error('Не удалось проверить участие в семье');
  if (member)
    return (
      <AccessPage kind="invite" inviteHeading="Вы уже состоите в семье">
        {identity}
        <p>
          У каждого профиля может быть только одна семья. Для вступления по этой ссылке используйте
          другой профиль.
        </p>
        {switchProfile}
        <ExitInvitation label="Вернуться в свою семью" />
      </AccessPage>
    );

  if (data.length === 0 && isTelegramInviteConfigured()) {
    return (
      <AccessPage
        kind="invite"
        inviteDestination={`/invite/${token}`}
        error={
          flowError === 'telegram'
            ? reason === 'account'
              ? 'Telegram подтверждён, но в Family открыт другой аккаунт. Смените аккаунт и выберите Telegram, в котором открыли бота.'
              : reason === 'recipient'
                ? 'Подтверждён другой Telegram. Выберите аккаунт, в котором получили эту ссылку от бота.'
                : reason === 'subject'
                  ? 'Telegram получателя подтверждён, но его идентификатор не совпал с сохранённым входом. Попробуйте войти заново через этот Telegram.'
                  : reason === 'binding'
                    ? 'Не удалось связать Telegram с приглашением. Убедитесь, что вошли через тот же аккаунт, в котором открыли бота.'
                    : 'Не удалось подтвердить Telegram. Откройте приглашение и попробуйте ещё раз в том же браузере.'
            : undefined
        }
      >
        {identity}
        <TelegramConnection status={await botStatus(user.id)} action={manageBot} invite />
        {user.identities?.some((i) => i.provider === 'custom:telegram') &&
          process.env.TELEGRAM_OIDC_CLIENT_ID &&
          process.env.TELEGRAM_OIDC_CLIENT_SECRET && (
            <AcceptInvitation action={confirmTelegramIdentity.bind(null, token)} confirmIdentity />
          )}
        {switchProfile}
        <ExitInvitation />
      </AccessPage>
    );
  }
  if (
    data.length !== 1 ||
    typeof data[0]?.family_name !== 'string' ||
    !['member', 'child'].includes(data[0]?.invited_role)
  )
    return (
      <AccessPage kind="invite">
        <p>
          Приглашение недоступно. Убедитесь, что вошли через тот же Telegram-аккаунт, и запросите
          новую ссылку.
        </p>
        <ExitInvitation />
      </AccessPage>
    );
  return (
    <AccessPage kind="invite" inviteHeading="Вступить в семью?">
      {identity}
      <p>
        Семья: {data[0].family_name}. Роль:{' '}
        {data[0].invited_role === 'child' ? 'ребёнок' : 'участник'}.
      </p>
      <AcceptInvitation action={acceptInvite.bind(null, token)} />
      {switchProfile}
      <ExitInvitation label="Не сейчас" />
    </AccessPage>
  );
}
