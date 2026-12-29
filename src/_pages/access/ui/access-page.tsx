import { HomeScene } from '@/shared/ui';
import Link from 'next/link';
import { Leaf } from 'lucide-react';
import { AuthForm } from '@/features/auth';
import type { AuthState } from '@/shared/lib/auth';
import styles from './access-page.module.scss';

const titles = {
  login: 'С возвращением домой',
  register: 'Создать новое пространство',
  reset: 'Восстановление доступа',
  onboarding: 'Семья начинается с вас',
  invite: 'Приглашение в семью',
  update: 'Новый пароль',
  help: 'Как работает Family',
  credentials: 'Ваш дополнительный вход',
} as const;

type Action = (state: AuthState, data: FormData) => Promise<AuthState>;

export function AccessHelp({ inviteDestination }: { inviteDestination?: string }) {
  return (
    <AccessPage kind="help" inviteDestination={inviteDestination}>
      <div className={styles.helpContent}>
        <section>
          <h2>Создать семью</h2>
          <p>
            Войдите через Google или зарегистрируйтесь по почте. Укажите название семьи, а затем
            пригласите близких по ссылке или QR-коду.
          </p>
        </section>
        <section>
          <h2>Присоединиться к семье</h2>
          <p>
            Получите ссылку или QR-код от близкого. Откройте бота, перейдите по его ссылке, войдите
            в Family и подтвердите свой Telegram перед вступлением.
          </p>
        </section>
      </div>
    </AccessPage>
  );
}
export function AccessPage({
  kind = 'login',
  account,
  switchAccount,
  action,
  google,
  telegram,
  configured = false,
  children,
  error,
  notice,
  inviteDestination,
  inviteHeading,
}: {
  kind?: keyof typeof titles;
  account?: string;
  switchAccount?: () => Promise<void>;
  action?: Action;
  google?: Action;
  telegram?: Action;
  configured?: boolean;
  children?: React.ReactNode;
  error?: string;
  notice?: string;
  inviteDestination?: string;
  inviteHeading?: string;
}) {
  const brand = (
    <>
      <Leaf size={25} aria-hidden="true" />
      Family Space
    </>
  );
  return (
    <main className={styles.page}>
      <HomeScene variant="garden" className={styles.scene} />
      <div className={styles.content}>
        {kind === 'onboarding' ? (
          <span className={styles.logo}>{brand}</span>
        ) : (
          <Link href="/dashboard" className={styles.logo}>
            {brand}
          </Link>
        )}
        <section className={styles.card} aria-labelledby="access-title">
          <h1 id="access-title">
            {kind === 'invite'
              ? (inviteHeading ?? titles.invite)
              : kind === 'register' && inviteDestination
                ? 'Вход по приглашению'
                : titles[kind]}
          </h1>
          {kind !== 'invite' && (
            <p>
              {
                {
                  login: inviteDestination
                    ? 'Войдите в Family, затем подтвердите приглашение через бота.'
                    : 'Войдите в своё семейное пространство.',
                  register: inviteDestination
                    ? 'Войдите в Family, затем подтвердите приглашение через бота.'
                    : 'Зарегистрируйте личный аккаунт, затем создайте новую семью.',
                  reset: 'Укажите почту, чтобы получить ссылку для восстановления.',
                  update: 'Введите новый пароль для своего аккаунта.',
                  onboarding: (
                    <>
                      Вы уже вошли
                      {account && (
                        <>
                          {' '}
                          как <strong className={styles.account}>{account}</strong>
                        </>
                      )}
                      . У этого аккаунта пока нет семьи.
                    </>
                  ),
                  help: 'Выберите подходящий способ начать работу.',
                  credentials: 'В следующий раз можно войти по логину и паролю.',
                }[kind]
              }
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {action && kind !== 'invite' && kind !== 'help' && kind !== 'credentials' && (
            <AuthForm
              mode={kind}
              action={action}
              google={google}
              telegram={telegram}
              configured={configured}
              invited={!!inviteDestination}
              switchAccount={switchAccount}
            />
          )}
          {children}
          {kind === 'onboarding' ? (
            <p className={styles.inviteHint}>
              Вас пригласили в семью? Откройте ссылку из Telegram в этом браузере.
            </p>
          ) : (
            kind !== 'invite' && (
              <nav className={styles.links} aria-label="Способы входа">
                <Link
                  href={
                    inviteDestination
                      ? `/login?next=${encodeURIComponent(inviteDestination)}`
                      : '/login'
                  }
                >
                  Вход
                </Link>
                <Link
                  href={
                    inviteDestination
                      ? `/register?next=${encodeURIComponent(inviteDestination)}`
                      : '/register'
                  }
                >
                  Регистрация
                </Link>
                <Link href="/reset-password">Забыли пароль?</Link>
              </nav>
            )
          )}
          {kind !== 'help' && kind !== 'invite' && (
            <Link
              className={styles.helpLink}
              href={
                inviteDestination
                  ? `/help/access?next=${encodeURIComponent(inviteDestination)}`
                  : '/help/access'
              }
            >
              Как это работает?
            </Link>
          )}
        </section>
        <p className={styles.footer}>У каждого свой вход. Общие записи видны только семье.</p>
      </div>
    </main>
  );
}
