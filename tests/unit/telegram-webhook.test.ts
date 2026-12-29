import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { digest, proofFor } from '@/server/telegram/bot';
import { POST } from '../../app/api/telegram/webhook/route';
vi.mock('server-only', () => ({}));
const service = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => service }));

describe('Telegram webhook', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    service.rpc.mockReset();
  });

  it('выдаёт код в том же личном чате и сохраняет только доказательство', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'secret');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'fixture');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'key');
    service.rpc.mockResolvedValue({ data: true, error: null });
    const send = vi.fn().mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', send);
    const token = 'x'.repeat(32);
    const request = (id: number) =>
      new NextRequest('https://family.example/api/telegram/webhook', {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'secret' },
        body: JSON.stringify({
          update_id: 1,
          message: {
            text: '/start link_' + token,
            from: { id },
            chat: { id: 12, type: 'private' },
          },
        }),
      });
    await POST(request(13));
    expect(service.rpc).not.toHaveBeenCalled();
    expect((await POST(request(12))).status).toBe(200);
    const payload = JSON.parse(send.mock.calls[0]![1].body);
    expect(payload.chat_id).toBe('12');
    const code = payload.text.match(/[0-9]{8}/)[0];
    expect(service.rpc).toHaveBeenCalledWith('claim_bot_link', {
      digest: digest(token),
      chat: '12',
      proof: proofFor(code, digest(token)),
    });
    await POST(request(12));
    expect(send.mock.calls[0]![1].body).toEqual(send.mock.calls[1]![1].body);
  });

  it('повтор Telegram update сохраняет уже отправленную ссылку', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'test-secret');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'test-key');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.example');
    service.rpc.mockResolvedValue({ data: true, error: null });
    const send = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', send);
    const request = (id: number) =>
      new NextRequest('https://family.example/api/telegram/webhook', {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'test-secret' },
        body: JSON.stringify({
          update_id: id,
          message: {
            text: '/start invite_' + 'a'.repeat(32),
            from: { id: 123 },
            chat: { id: 123, type: 'private' },
          },
        }),
      });
    expect((await POST(request(10))).status).toBe(200);
    expect((await POST(request(10))).status).toBe(200);
    expect(service.rpc.mock.calls[0]![1].handoff_hash).toBe(
      service.rpc.mock.calls[1]![1].handoff_hash,
    );
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
    expect((await POST(request(11))).status).toBe(200);
    expect(service.rpc.mock.calls[0]![1].handoff_hash).not.toBe(
      service.rpc.mock.calls[2]![1].handoff_hash,
    );
  });

  it('отклоняет запрос с неверным секретом до обращения к сервисам', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'test-secret');
    const response = await POST(
      new NextRequest('http://localhost/api/telegram/webhook', {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
        body: '{}',
      }),
    );
    expect(response.status).toBe(401);
  });

  it('не обрабатывает произвольный или групповой update', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'test-secret');
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
    vi.stubEnv('SUPABASE_SECRET_KEY', 'test-key');
    const response = await POST(
      new NextRequest('http://localhost/api/telegram/webhook', {
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'test-secret' },
        body: JSON.stringify({
          update_id: 1,
          message: { text: '/start invite_foo', from: { id: 1 }, chat: { id: 1, type: 'group' } },
        }),
      }),
    );
    expect(response.status).toBe(200);
  });
});
