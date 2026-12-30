import { afterEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../../app/api/telegram/webhook/route';
import { POST as deliver } from '../../app/api/cron/telegram-reminders/route';
import { manual, validate } from '@/server/modules/telegram/domain/assistant';
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), gemini: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    interactions = { create: mocks.gemini };
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const chat = { id: 25, type: 'private' };
const from = { id: 25 };
const rev = '533a026a-44c2-4a89-af3d-3e3e124534cd';
const initial = {
  status: 'ok',
  revision: rev,
  enabled: true,
  ai: true,
  mine: 'Asia/Tashkent',
  shared: 'Asia/Tashkent',
  draft: null,
};
function post(data: object, update = 1) {
  return POST(
    new NextRequest('https://family.test/api/telegram/webhook', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'fixture' },
      body: JSON.stringify({ update_id: update, ...data }),
    }),
  );
}
const press = (value: string) => ({
  callback_query: { id: '42', from, data: 'fs:' + value, message: { chat } },
});
const spoken = { message: { from, chat, voice: { file_id: 'test', duration: 10 } } };
function setup() {
  for (const key of [
    'TELEGRAM_WEBHOOK_SECRET',
    'TELEGRAM_BOT_TOKEN',
    'SUPABASE_SECRET_KEY',
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
  ])
    vi.stubEnv(key, 'fixture');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.test');
  vi.stubEnv('OPENAI_MODEL', '');
  vi.stubEnv('GEMINI_MODEL', '');
}
it('voice to Gemini transcript to Luna to preview, then a separate confirmed write', async () => {
  setup();
  const actions = [
    ...manual('shopping', 'family', 'Хлеб, молоко').actions,
    ...manual('receivable', 'private', 'Анна | 55000 | 2099-01-03').actions,
  ];
  actions[2]!.reminder = '2099-01-02T18:00';
  const transcript =
    'Хлеб и молоко в общий список, Анна должна мне 55 тысяч сум до третьего января, напомни накануне';
  mocks.gemini.mockResolvedValue({ output_text: transcript });
  const sent: { text: string; reply_markup: { inline_keyboard: { callback_data: string }[][] } }[] =
    [];
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/getFile'))
      return Response.json({ ok: true, result: { file_path: 'voice/record.oga' } });
    if (url.endsWith('record.oga')) return new Response('OggSfixture');
    if (url === 'https://api.openai.com/v1/responses') {
      const body = JSON.parse(String(init.body));
      expect(body.model).toBe('gpt-6-luna');
      expect(body.store).toBe(false);
      expect(JSON.parse(body.input).message).toBe(transcript);
      return Response.json({
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: JSON.stringify({ actions, question: '' }) }],
          },
        ],
      });
    }
    if (url.endsWith('/sendMessage')) sent.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  });
  vi.stubGlobal('fetch', fetcher);
  mocks.rpc.mockResolvedValueOnce({ data: initial }).mockResolvedValueOnce({ data: initial });
  await post(spoken);
  expect(mocks.gemini.mock.calls[0]![0]).toMatchObject({ store: false, model: 'gemini-3.8-flash' });
  expect(mocks.rpc.mock.calls.map((c) => c[1].op)).toEqual(['begin', 'draft']);
  expect(sent[0]?.text).toContain('Мне должны');
  expect(sent[0]?.text).toContain('18:00');
  const command = sent[0]?.reply_markup.inline_keyboard[0]?.[0]?.callback_data;
  expect(command).toBe('fs:save:' + rev);
  mocks.rpc
    .mockResolvedValueOnce({ data: { ...initial, draft: { mode: 'ready', actions } } })
    .mockResolvedValueOnce({ data: { status: 'saved' } });
  await post(press('save:' + rev), 2);
  expect(mocks.rpc.mock.calls.at(-1)?.[1]).toEqual({
    chat: '25',
    op: 'confirm',
    args: { revision: rev },
  });
  expect(sent.at(-1)?.text).toContain('Сохранено');
});
it('blocks audio before consent and ignores another Telegram user’s callback', async () => {
  setup();
  const fetcher = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  mocks.rpc.mockResolvedValue({ data: { ...initial, ai: false } });
  await post(spoken);
  expect(fetcher.mock.calls).toHaveLength(1);
  expect(mocks.gemini).not.toHaveBeenCalled();
  const wrong = press('save:' + rev);
  wrong.callback_query.from = { id: 99 };
  await post(wrong, 3);
  expect(mocks.rpc.mock.calls).toHaveLength(1);
  const r = await deliver(
    new Request('https://family.test/api/cron/telegram-reminders', { method: 'POST' }),
  );
  expect(r.status).toBe(401);
});
it('asks for a missing deadline and separates the two debt directions', () => {
  const p = manual('payable', 'private', 'Али | 70000 | 2099-03-11');
  expect(p.actions[0]?.kind).toBe('payable');
  p.actions[0]!.date = '';
  expect(validate(p, initial)).toContain('дату');
});

it('offers an inline reminder and saves a revised preview without either AI key', async () => {
  setup();
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY', '');
  const actions = manual('event', 'family', 'Врач | 2099-03-10 | 12:00').actions;
  const session = { ...initial, ai: false, draft: { mode: 'ready', actions } };
  mocks.rpc.mockResolvedValue({ data: session });
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      requests.push(url);
      return Response.json({ ok: true });
    }),
  );
  await post(press('notify:' + rev));
  expect(mocks.rpc.mock.calls[1]?.[1].args.draft.actions[0].reminder).toBe('2099-03-10T11:00');
  expect(requests.every((url) => url.startsWith('https://api.telegram.org/'))).toBe(true);
  expect(mocks.gemini).not.toHaveBeenCalled();
});
