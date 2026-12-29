import 'server-only';
import { headers } from 'next/headers';

export function callbackOrigin(origin?: string | null) {
  if (
    process.env.NODE_ENV === 'development' &&
    (origin === 'http://127.0.0.1:3000' || origin === 'http://localhost:3000')
  )
    return origin;
  return new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://127.0.0.1:3000').origin;
}

export async function authOrigin() {
  return callbackOrigin(
    process.env.NODE_ENV === 'development' ? (await headers()).get('origin') : null,
  );
}
