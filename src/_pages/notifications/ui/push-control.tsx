'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/shared/ui';
import type { Scope } from '@/server/notifications/index.server';
import s from './center.module.scss';

type Mode = 'checking' | 'off' | 'on' | 'denied' | 'unsupported' | 'error';
export function PushControl({
  family,
  scope,
  publicKey,
}: {
  family: string;
  scope: Scope;
  publicKey: string | null;
}) {
  const [state, set] = useState<Mode>('checking');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function detect(): Promise<Mode> {
      if (
        !window.isSecureContext ||
        !('Notification' in window) ||
        !('PushManager' in window) ||
        !('serviceWorker' in navigator)
      )
        return 'unsupported';
      if (Notification.permission === 'denied') return 'denied';
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager.getSubscription();
      if (!sub) return 'off';
      const response = await fetch('/api/v1/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ family, scope, action: 'device', endpoint: sub.endpoint }),
      });
      if (!response.ok) throw new Error();
      return (await response.json()).enabled ? 'on' : 'off';
    }
    detect()
      .then((value) => {
        if (active) set(value);
      })
      .catch(() => {
        if (active) set('error');
      });
    return () => {
      active = false;
    };
  }, [family, scope]);
  async function change() {
    if (!publicKey) return;
    setBusy(true);
    try {
      const enable = state !== 'on';
      if (enable) {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          set(permission === 'denied' ? 'denied' : 'off');
          return;
        }
      }
      await navigator.serviceWorker.register('/notifications-sw.js');
      const reg = await navigator.serviceWorker.ready;
      const current = await reg.pushManager.getSubscription();
      if (!enable && !current) {
        set('off');
        return;
      }
      const sub =
        current ??
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        }));
      const payload = enable
        ? { action: 'subscribe', subscription: sub.toJSON() }
        : { action: 'unsubscribe', endpoint: sub.endpoint };
      const res = await fetch('/api/v1/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ family, scope, ...payload }),
      });
      if (!res.ok) throw new Error();
      if (!enable) await sub.unsubscribe();
      set(enable ? 'on' : 'off');
    } catch {
      set('error');
    } finally {
      setBusy(false);
    }
  }
  const text = {
    checking: 'Проверяем браузер…',
    on: 'Включено на этом устройстве.',
    off: 'Разрешите уведомления на этом устройстве. На экране появится только приглашение открыть Family Space.',
    denied:
      'Уведомления запрещены. Откройте настройки сайта в браузере и разрешите уведомления, затем обновите страницу.',
    unsupported: 'Этот браузер не поддерживает Web Push в текущем режиме.',
    error: 'Не удалось проверить или изменить подписку. Обновите страницу и попробуйте ещё раз.',
  };
  return (
    <div className={s.stack}>
      <h3>Web Push</h3>
      <p role="status">{publicKey ? text[state] : 'Сервер Web Push ещё не настроен.'}</p>
      {publicKey && (state === 'off' || state === 'on') && (
        <Button type="button" variant="outline" disabled={busy} onClick={change}>
          {state === 'on' ? 'Выключить Web Push' : 'Включить Web Push'}
        </Button>
      )}
    </div>
  );
}
