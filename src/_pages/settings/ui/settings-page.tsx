import { GoogleConnection, TelegramConnection } from '@/features/auth';
import Link from 'next/link';
import { Install } from '@/features/pwa';
import { TimeZone } from './time-zone';
import { ThemeSwitcher } from '@/features/theme-switcher';
import { Badge, Icon, PageHeading } from '@/shared/ui';
import { ProfileSettings } from '@/features/profile';
import type { ComponentProps } from 'react';
import styles from './settings-page.module.scss';

export function SettingsPage({
  preferences,
  admin,
  member,
  birthday,
  profile,
  google,
  telegram,
}: {
  preferences?: ComponentProps<typeof TimeZone>;
  admin?: boolean;
  member?: string | null;
  birthday?: string;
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
      <section className={styles.panel} aria-labelledby="personal-title">
        <div className={styles.panelHeader}>
          <h2 id="personal-title">Время и напоминания</h2>
        </div>
        {preferences && <TimeZone {...preferences} />}
        <div className={styles.links}>
          {member && (
            <Link href={'/calendar?scope=family&subject=' + member}>
              День рождения{birthday ? ' · ' + birthday : ''} и три напоминания
            </Link>
          )}
          {member && <Link href="/notifications">Каналы уведомлений</Link>}
        </div>
      </section>
      <section className={styles.panel} aria-labelledby="device-title">
        <div className={styles.panelHeader}>
          <h2 id="device-title">Приложение и данные</h2>
        </div>
        <Install />
        {profile && (
          <>
            <p>
              В выгрузку входят профиль и личные записи. Общие записи и содержимое файлов в неё не
              входят. Храните копию в безопасном месте.
            </p>
            <div className={styles.links}>
              <a href="/api/v1/export/personal" download>
                Скачать личные данные (JSON)
              </a>
              {admin && <Link href="/demo">Попробовать демоверсию</Link>}
            </div>
          </>
        )}
      </section>
      <div className={styles.meta}>
        <span>Валюта: UZS (сум)</span>

        <span>Язык: русский</span>
      </div>
    </div>
  );
}
