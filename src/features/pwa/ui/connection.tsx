'use client';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Button } from '@/shared/ui';
import s from './connection.module.scss';
type Prompt = Event & { prompt(): Promise<unknown> };
const Installer = createContext<null | (() => void)>(null);
function subscribe(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}
export function AppConnection({ children }: { children: ReactNode }) {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  const [invite, setInvite] = useState<Prompt | null>(null);
  useEffect(() => {
    if ('serviceWorker' in navigator)
      void navigator.serviceWorker
        .register('/notifications-sw.js', { updateViaCache: 'none' })
        .catch(() => undefined);
    function capture(e: Event) {
      e.preventDefault();
      setInvite(e as Prompt);
    }
    function installed() {
      setInvite(null);
    }
    function block(e: Event) {
      if (navigator.onLine) return;
      if (
        e.type === 'click' &&
        (!(e.target instanceof Element) ||
          !e.target.closest('a, button, input, select, textarea, [role=button]'))
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    const types = ['click', 'submit', 'beforeinput', 'change', 'drop'];
    for (const type of types) document.addEventListener(type, block, true);
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installed);
    return () => {
      for (const type of types) document.removeEventListener(type, block, true);
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);
  return (
    <Installer.Provider
      value={
        invite
          ? () => {
              void invite.prompt().catch(() => undefined);
              setInvite(null);
            }
          : null
      }
    >
      {!online && (
        <div role="alert" className={s.offline}>
          Нет сети. Только просмотр. Изменения и платежи не отправляются. После подключения
          проверьте последние операции.
        </div>
      )}
      {children}
    </Installer.Provider>
  );
}
export function Install() {
  const prompt = useContext(Installer);
  return (
    <div className={s.install}>
      {prompt ? (
        <Button type="button" onClick={prompt}>
          Установить Family Space
        </Button>
      ) : (
        <details>
          <summary>Как установить приложение</summary>
          <p>
            На iPhone откройте сайт в Safari и нажмите «Поделиться» → «На экран Домой». В Chrome или
            Edge откройте меню браузера и выберите «Установить приложение» или «Добавить на главный
            экран», если этот пункт доступен.
          </p>
        </details>
      )}
    </div>
  );
}
