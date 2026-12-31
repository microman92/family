import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { dispatch, status } from '@/server/notifications/dispatch';
import { endpoint, push, seal } from '@/server/notifications/push';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), send: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/telegram/bot', () => ({ botAdmin: () => ({ rpc: mocks.rpc }) }));
vi.mock('web-push', () => ({ sendNotification: mocks.send }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});
it('stores a device encrypted and sends no record or user details', async () => {
  vi.stubEnv('PUSH_STORAGE_KEY', randomBytes(32).toString('base64url'));
  const raw = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/fixture',
    keys: {
      auth: randomBytes(16).toString('base64url'),
      p256dh: randomBytes(65).toString('base64url'),
    },
  };
  const user = randomUUID(),
    id = randomUUID();
  const sealed = seal(raw, user);
  expect(sealed).not.toContain('googleapis');
  await expect(push(sealed, randomUUID(), id, true)).rejects.toThrow();
  await push(sealed, user, id, true);
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(mocks.send.mock.calls[0]?.[1]).toEqual(JSON.stringify({ id, personal: true }));
  expect(endpoint.safeParse('https://example.org/data').success).toBe(false);
});
it('honours retry delay, retires dead devices and never retries uncertain sends', async () => {
  expect(status(429, 120)).toEqual({ result: 'retry', delay: 120 });
  expect(status(410).result).toBe('blocked');
  expect(status(403).result).toBe('blocked');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'fixture');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.example.org');
  const lease = { id: randomUUID(), token: randomUUID(), device: randomUUID() };
  const fetchMock = vi.fn().mockRejectedValue(new Error('timeout'));
  vi.stubGlobal('fetch', fetchMock);
  mocks.rpc
    .mockResolvedValueOnce({ data: [lease] })
    .mockResolvedValueOnce({
      data: {
        channel: 'telegram',
        notification: randomUUID(),
        recipient: lease.device,
        personal: true,
        address: '123',
        kind: 'debt',
        title: 'private label',
      },
    })
    .mockResolvedValueOnce({ data: true });
  await dispatch();
  const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
  expect(body.text).not.toContain('private label');
  expect(body.reply_markup.inline_keyboard[0][0].url).toBe(
    'https://family.example.org/notifications?scope=private',
  );
  expect(mocks.rpc.mock.calls[2]?.[1].body.result).toBe('unknown');
});
