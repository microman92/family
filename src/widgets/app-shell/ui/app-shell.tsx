'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  ChevronDown,
  Ellipsis,
  Leaf,
  LogIn,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { navigation } from '@/shared/config';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Icon,
} from '@/shared/ui';
import styles from './app-shell.module.scss';

function SignOutItem() {
  const { pending } = useFormStatus();
  return (
    <DropdownMenuItem asChild onSelect={(event) => event.preventDefault()} disabled={pending}>
      <button type="submit" disabled={pending} aria-busy={pending}>
        <LogOut />
        {pending ? 'Выходим…' : 'Выйти'}
      </button>
    </DropdownMenuItem>
  );
}

export function AppShell({
  children,
  userLabel,
  signOut,
  familyName,
  avatarUrl,
  canReadFinance = false,
}: {
  children: React.ReactNode;
  userLabel?: string | null;
  signOut?: () => Promise<void>;
  familyName?: string | null;
  avatarUrl?: string | null;
  canReadFinance?: boolean;
}) {
  const pathname = usePathname();
  const [compact, setCompact] = useState(false);
  const visibleNavigation = navigation.filter(
    (item) => canReadFinance || (item.href !== '/finance' && item.href !== '/analytics'),
  );
  const primaryOnMobile = visibleNavigation.slice(0, 3);
  const moreOnMobile = visibleNavigation.slice(3);
  const active = (href: string) =>
    pathname === href || (href === '/finance' && pathname.startsWith('/finance/'));
  const moreActive = pathname === '/settings' || moreOnMobile.some((item) => active(item.href));
  const navLink = (item: (typeof navigation)[number]) => (
    <Link
      key={item.href}
      href={item.href}
      aria-label={item.label}
      title={compact ? item.label : undefined}
      className={active(item.href) ? styles.active : styles.navLink}
      aria-current={active(item.href) ? 'page' : undefined}
    >
      <Icon name={item.icon} size={19} />
      <span>{item.label}</span>
    </Link>
  );

  return (
    <div className={[styles.shell, compact && styles.compact].filter(Boolean).join(' ')}>
      <a href="#main-content" className={styles.skipLink}>
        К содержимому
      </a>
      <aside className={styles.sidebar} aria-label="Боковая панель">
        <Link href="/dashboard" className={styles.brand} aria-label="Family Space: главная">
          <span className={styles.brandIcon}>
            <Leaf size={22} aria-hidden="true" />
          </span>
          <span className={styles.wordmark}>
            family<span>space</span>
          </span>
        </Link>
        <nav className={styles.navigation} aria-label="Основная навигация">
          {visibleNavigation.map(navLink)}
        </nav>
        <div className={styles.sidebarBottom}>
          <Link
            href="/settings"
            aria-label="Настройки"
            title={compact ? 'Настройки' : undefined}
            className={pathname === '/settings' ? styles.active : styles.navLink}
            aria-current={pathname === '/settings' ? 'page' : undefined}
          >
            <Icon name="settings" size={19} />
            <span>Настройки</span>
          </Link>
          <button
            type="button"
            className={styles.collapse}
            onClick={() => setCompact(!compact)}
            aria-label={compact ? 'Развернуть меню' : 'Свернуть меню'}
            aria-expanded={!compact}
            title={compact ? 'Развернуть меню' : undefined}
          >
            {compact ? (
              <PanelLeftOpen size={18} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={18} aria-hidden="true" />
            )}
            <span>Свернуть меню</span>
          </button>
        </div>
      </aside>
      <div className={styles.workspace}>
        <header className={styles.topbar}>
          <Link className={styles.familyLink} href="/family">
            <span className={styles.familyIcon}>
              <Icon name="family" size={18} />
            </span>
            <span className={styles.familyName} title={familyName ?? undefined}>
              {familyName ?? 'Семейное пространство'}
            </span>
          </Link>
          <div className={styles.topbarActions}>
            <Button asChild variant="ghost" size="icon">
              <Link href="/notifications" aria-label="Уведомления">
                <Icon name="bell" />
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className={styles.userButton} aria-label="Меню пользователя">
                  <span className={styles.userAvatar}>
                    {avatarUrl ? (
                      <Image
                        src={avatarUrl}
                        alt=""
                        width={34}
                        height={34}
                        unoptimized
                        className={styles.avatarImage}
                      />
                    ) : (
                      <span aria-hidden="true">
                        {(userLabel || 'Г').slice(0, 1).toLocaleUpperCase('ru')}
                      </span>
                    )}
                  </span>
                  <span className={styles.userLabel} title={userLabel ?? 'Гость'}>
                    {userLabel ?? 'Гость'}
                  </span>
                  <ChevronDown className={styles.userChevron} size={14} aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link href="/settings">
                    <Icon name="settings" />
                    Настройки
                  </Link>
                </DropdownMenuItem>
                {!signOut && (
                  <DropdownMenuItem asChild>
                    <Link href="/login">
                      <LogIn />
                      Вход в Family
                    </Link>
                  </DropdownMenuItem>
                )}
                {signOut && (
                  <form action={signOut}>
                    <SignOutItem />
                  </form>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main id="main-content" className={styles.main} tabIndex={-1}>
          {children}
        </main>
      </div>
      <nav className={styles.bottomNav} aria-label="Мобильная навигация">
        {primaryOnMobile.map(navLink)}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className={styles.moreButton} data-current={moreActive || undefined}>
              <Ellipsis size={21} aria-hidden="true" />
              <span>Ещё</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top">
            {moreOnMobile.map((item) => (
              <DropdownMenuItem asChild key={item.href}>
                <Link href={item.href} aria-current={active(item.href) ? 'page' : undefined}>
                  <Icon name={item.icon} />
                  {item.label}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem asChild>
              <Link href="/settings" aria-current={pathname === '/settings' ? 'page' : undefined}>
                <Icon name="settings" />
                Настройки
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>
    </div>
  );
}
