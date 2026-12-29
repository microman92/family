'use client';

import { Pause, Play } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import styles from './home-scene.module.scss';

const key = 'family:pause-scenes';
let sessionOverride: boolean | undefined;

function subscribe(update: () => void) {
  window.addEventListener('storage', update);
  window.addEventListener(key, update);
  return () => {
    window.removeEventListener('storage', update);
    window.removeEventListener(key, update);
  };
}

function isPaused() {
  if (sessionOverride !== undefined) return sessionOverride;
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function togglePause() {
  const paused = !isPaused();
  try {
    localStorage.setItem(key, String(paused));
    sessionOverride = undefined;
  } catch {
    sessionOverride = paused;
  }
  window.dispatchEvent(new Event(key));
}

function Steam() {
  return (
    <svg className={styles.steam} viewBox="0 0 40 80">
      <path d="M19 80C33 59 5 50 20 29S32 12 22 0" />
      <path d="M25 80C7 63 38 48 26 34S10 21 19 0" />
    </svg>
  );
}

export function HomeScene({
  variant,
  className,
}: {
  variant: 'garden' | 'breakfast';
  className?: string;
}) {
  const paused = useSyncExternalStore(subscribe, isPaused, () => true);
  const label = paused ? 'Включить анимацию фотографий' : 'Остановить анимацию фотографий';
  const Control = paused ? Play : Pause;

  return (
    <div className={className}>
      <div className={styles.scene} data-paused={paused}>
        <div aria-hidden="true" className={styles[variant]}>
          {variant === 'garden' ? (
            <>
              <span />
              <span />
              <span />
            </>
          ) : (
            <>
              <Steam />
              <Steam />
            </>
          )}
        </div>
        <button
          type="button"
          className={styles.control}
          aria-label={label}
          title={label}
          onClick={togglePause}
        >
          <Control size={16} fill="currentColor" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
