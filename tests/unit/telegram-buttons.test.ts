import { spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { it, vi, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '../../app/api/telegram/webhook/route';
import commands from '@/server/telegram/commands.json';
import type { Keyboard } from '@/server/telegram/transport';
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc }) }));

// One PostgreSQL transaction for the entire walk. No network access to Telegram or AI.
it.runIf(process.env.FAMILY_BOT_DB_TEST === '1')(
  'walks the actual Telegram keyboards against local bot_step',
  async () => {
    const child = spawn('docker', [
      'exec',
      '-i',
      'supabase_db_family-space',
      'psql',
      '-U',
      'postgres',
      '-X',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
    ]);
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let dbError = '';
    child.stderr.on('data', (d) => {
      dbError += String(d);
    });
    async function sql(statement: string) {
      child.stdin.write(statement + '\n');
      const next = await lines.next();
      if (next.done) throw Error(dbError || 'Local database stopped');
      return next.value;
    }
    const log: string[] = [];
    let keyboard: Keyboard = [],
      text = '',
      update = 0,
      answered = '',
      chatId = 0;
    const links = new Set<string>();
    try {
      await sql("begin; set local statement_timeout='15s'; select 1;");
      async function fixture() {
        const user = randomUUID(),
          family = randomUUID();
        chatId = randomInt(10000000000, 99999999999);
        await sql(`reset role;
 insert into auth.users(id,aud,role,raw_user_meta_data) values('${user}','authenticated','authenticated','{"name":"Button test"}');
 insert into public.families(id,name,created_by) values('${family}','Buttons','${user}');
 insert into public.family_members(family_id,user_id,role) values('${family}','${user}','admin');
 insert into public.telegram_notification_links(user_id,chat_id,verified_at,enabled) values('${user}','${chatId}',now(),true);
 set local role service_role; select 1;`);
      }
      rpc.mockImplementation(async (name: string, { chat, op, args }) => {
        expect(name).toBe('bot_step');
        expect(chat).toBe(String(chatId));
        const encoded = Buffer.from(JSON.stringify({ chat, op, args })).toString('hex');
        const value = await sql(
          `select public.bot_step(j->>'chat',j->>'op',j->'args') from (select convert_from(decode('${encoded}','hex'),'UTF8')::jsonb j) t;`,
        );
        return { data: JSON.parse(value), error: null };
      });
      for (const key of ['TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_BOT_TOKEN', 'SUPABASE_SECRET_KEY'])
        vi.stubEnv(key, 'fixture');
      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://family.test');
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.invalid');
      vi.stubEnv('OPENAI_API_KEY', '');
      vi.stubEnv('GEMINI_API_KEY', '');
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        if (url.endsWith('/answerCallbackQuery')) answered = body.callback_query_id;
        else {
          expect(url).toBe('https://api.telegram.org/botfixture/sendMessage');
          expect(body.chat_id).toBe(String(chatId));
          keyboard = body.reply_markup.inline_keyboard;
          text = body.text;
        }
        return Response.json({ ok: true });
      });
      async function send(value: string, button = false) {
        const from = { id: chatId },
          chat = { ...from, type: 'private' };
        const update_id = ++update;
        const payload = button
          ? { callback_query: { id: String(update_id), from, data: value, message: { chat } } }
          : { message: { from, chat, text: value } };
        text = '';
        keyboard = [];
        const result = await POST(
          new NextRequest('https://family.test/api/telegram/webhook', {
            method: 'POST',
            headers: { 'x-telegram-bot-api-secret-token': 'fixture' },
            body: JSON.stringify({ update_id, ...payload }),
          }),
        );
        expect(result.status).toBe(200);
        if (button) expect(answered).toBe(String(update_id));
        expect(text, dbError || value).not.toBe('');
        expect(text, dbError || value).not.toMatch(/недоступен|много запросов|Проверьте формат/);
        for (const key of keyboard.flat()) {
          if ('url' in key) {
            const url = new URL(key.url);
            expect(url.origin).toBe('https://family.test');
            links.add(url.pathname);
          } else expect(Buffer.byteLength(key.callback_data)).toBeLessThanOrEqual(64);
        }
      }
      async function press(action: string) {
        const key = keyboard
          .flat()
          .find(
            (k) =>
              'callback_data' in k &&
              (k.callback_data === 'fs:' + action ||
                k.callback_data.startsWith('fs:' + action + ':')),
          );
        if (!key || !('callback_data' in key)) throw Error('Missing ' + action + ' in ' + text);
        log.push(action);
        await send(key.callback_data, true);
      }
      const due = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      const examples = {
        shopping: 'Хлеб',
        note: 'Список',
        task: 'Забрать посылку | ' + due,
        event: 'Врач | ' + due + ' | 15:00',
        payable: 'Али | 150000 | ' + due,
        receivable: 'Анна | 75000 | ' + due,
      };
      for (const [kind, example] of Object.entries(examples)) {
        await fixture();
        await send('/menu');
        await press('pick:' + kind);
        await press('list:' + kind + ':private');
        await press('add:' + kind + ':private');
        await send(example);
        await press('scope');
        await press('scope');
        if (!['note', 'shopping'].includes(kind)) {
          await press('notify');
          await press('quiet');
          await press('notify');
        }
        await press('save');
        expect(text).toContain('Сохранено');
        await press('home');
        await press('pick:' + kind);
        await press('list:' + kind + ':private');
        expect(text).toContain(example.split(' |')[0]);
        await press('pick:' + kind + ':family');
        await press('list:' + kind + ':family');
        expect(text).toContain('Пока нет записей');
        await press('add:' + kind + ':family');
        await send(example);
        await press('save');
        expect(text).toContain('Сохранено');
        await press('home');
        await press('pick:' + kind);
        await press('pick:' + kind + ':family');
        await press('list:' + kind + ':family');
        expect(text).toContain(example.split(' |')[0]);
        await press('pick:' + kind + ':private');
      }
      await fixture();
      await send('/start');
      await press('more');
      await press('home');
      await press('alerts');
      await press('home');
      await press('info');
      expect(text).toContain('пока не подключены');
      vi.stubEnv('GEMINI_API_KEY', 'fixture');
      await press('home');
      await press('info');
      await press('on');
      await send('/menu');
      await press('help');
      await press('home');
      await press('off');
      await send('/notes');
      await press('add:note:private');
      await press('cancel');
      await press('pick:note');
      await press('add:note:private');
      await send('План');
      await press('edit');
      await send('План 2');
      await send('/menu');
      await press('current');
      expect(text).toContain('План 2');
      await press('drop');
      await fixture();
      for (const { command, action } of commands) {
        await send('/' + command);
        expect(text).not.toContain('Используйте /menu');
        if (action.startsWith('pick:')) expect(text).toContain('Личное');
      }
      expect([...links].sort()).toEqual(
        [
          '/calendar',
          '/dashboard',
          '/family',
          '/finance',
          '/finance/budgets',
          '/finance/debts',
          '/finance/goals',
          '/finance/recurring',
          '/notes',
          '/notifications',
          '/settings',
          '/shopping',
          '/tasks',
        ].sort(),
      );
      expect(log.length).toBeGreaterThan(100);
      await sql('rollback; select 1;');
    } finally {
      child.stdin.end();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      rpc.mockReset();
    }
  },
  30000,
);
