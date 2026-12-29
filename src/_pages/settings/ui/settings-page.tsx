import { GoogleConnection, TelegramConnection } from '@/features/auth';
import { ThemeSwitcher } from '@/features/theme-switcher';
import { Badge, Icon, PageHeading } from '@/shared/ui';
import { ProfileSettings } from '@/features/profile';
import type { ComponentProps } from 'react';
import styles from './settings-page.module.scss';

export function SettingsPage({
  profile,
  google,
  telegram,
}: {
  profile?: ComponentProps<typeof ProfileSettings>;
  google?: ComponentProps<typeof GoogleConnection>;
  telegram?: ComponentProps<typeof TelegramConnection>;
}) {
  return (
    <div className={styles.page}>
      <PageHeading title="Настройки" />
      <section className={styles.panel} aria-labelledby="appearance-title">
        <div className={styles.panelHeader}>
          <Icon name="settings" />
          <h2 id="appearance-title">Оформление</h2>
        </div>
        <p>Выберите тему. Настройка сохранится в этом браузере.</p>
        <ThemeSwitcher />
      </section>
      <section className={[styles.panel, styles.profile].join(' ')} aria-labelledby="profile-title">
        <div className={styles.panelHeader}>
          <Icon name="family" />
          <h2 id="profile-title">Ваш профиль</h2>
          {!profile && <Badge>После входа</Badge>}
        </div>
        {profile ? <ProfileSettings {...profile} /> : <p>Войдите, чтобы настроить свой профиль.</p>}
      </section>
      {google && (
        <section className={styles.panel} aria-labelledby="google-title">
          <div className={styles.panelHeader}>
            <h2 id="google-title">Вход через Google</h2>
            {google.linked && <Badge>Подключён</Badge>}
          </div>
          <GoogleConnection {...google} />
        </section>
      )}
      <section className={styles.panel} aria-labelledby="telegram-title">
        <div className={styles.panelHeader}>
          <Icon name="bell" />
          <h2 id="telegram-title">Telegram</h2>
        </div>
        {telegram ? <TelegramConnection {...telegram} /> : <p>Войдите, чтобы подключить бота.</p>}
      </section>
      <div className={styles.meta}>
        <span>Валюта: UZS (сум)</span>
        <span>Часовой пояс по умолчанию: Asia/Tashkent</span>
        <span>Язык: русский</span>
      </div>
    </div>
  );
}
