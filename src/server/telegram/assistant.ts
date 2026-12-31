import 'server-only';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { botAdmin } from './bot';
import commands from './commands.json';
import { plan, transcribe, providers } from './intelligence';
import { cb, send, web, audio, answer, type Keyboard } from './transport';
import {
  describe,
  draft,
  example,
  kinds,
  manual,
  names,
  sections,
  suggestedTime,
  validate,
  visibility,
  type Action,
  type Draft,
  type Kind,
  type Scope,
} from '@/server/modules/telegram/domain/assistant';

const person = z.object({ id: z.number().positive().int().safe() });
const privateChat = person.extend({ type: z.literal('private') });
const voice = z.object({
  file_id: z.string().max(512),
  duration: z.number().int().nonnegative(),
  file_size: z.number().int().optional(),
});
const input = z.object({
  update_id: z.number().int().nonnegative().safe(),
  callback_query: z
    .object({
      id: z.string().max(256),
      from: person,
      data: z.string().startsWith('fs:').max(64),
      message: z.object({ chat: privateChat }),
    })
    .optional(),
  message: z
    .object({
      from: person,
      chat: privateChat,
      text: z.string().max(4096).optional(),
      voice: voice.optional(),
    })
    .optional(),
});
const state = z.object({
  status: z.literal('ok'),
  ai: z.boolean(),
  mine: z.string(),
  shared: z.string(),
  enabled: z.boolean(),
  revision: z.uuid(),
  draft: draft.nullable(),
});
const shortcuts = new Map(commands.map(({ command, action }) => [command, action]));
const home = [cb('Меню', 'home')];
const cancel = [cb('Отменить', 'cancel')];
const settings = () => web('Настройки Family', '/settings');
const scopes = { family: 'Семья', private: 'Личное' };
const consent =
  'После включения ИИ голосовые сообщения передаются Google Gemini для расшифровки. Текст запроса и уточнения обрабатывает OpenAI или Gemini. Не присылайте пароли и банковские реквизиты. Можно отключить ИИ в меню. Записи создаются только после подтверждения.';
function menu(ai: boolean): Keyboard {
  return [
    [cb('Покупки', 'pick:shopping'), cb('Заметки', 'pick:note')],
    [cb('Я должен', 'pick:payable'), cb('Мне должны', 'pick:receivable')],
    [cb('Календарь', 'pick:event'), cb('Задачи', 'pick:task')],
    [cb(ai ? 'Голос и текст' : 'Включить ИИ', ai ? 'help' : 'info'), cb('Напоминания', 'alerts')],
    ...(ai ? [[cb('Отключить ИИ', 'off')]] : []),
    [cb('Ещё разделы', 'more')],
    ...web('Открыть Family', '/dashboard'),
  ];
}
function consentKeys() {
  return [[cb('Разрешить обработку', 'on')], home];
}
function choices(kind: Kind, scope: Scope): Keyboard {
  const other = scope === 'private' ? 'family' : 'private';
  return [
    [cb('Добавить', 'add:' + kind + ':' + scope), cb('Показать', 'list:' + kind + ':' + scope)],
    [cb('Перейти · ' + scopes[other], 'pick:' + kind + ':' + other)],
    ...web('Открыть раздел', sections[kind] + '?scope=' + scope),
    home,
  ];
}
const help =
  'Напишите или надиктуйте несколько дел. Например, «Купи два литра молока для семьи, запиши, что я должен Али 80 тысяч сум до пятницы, напомни накануне в 18:00». Без указания видимости ИИ выбирает личное. /cancel отменяет черновик.';
const unavailable =
  'Сервис сейчас недоступен. Проверьте последнее сообщение и список в Family перед повтором.';
function preview(
  actions: Action[],
  revision: string,
  s: { mine: string; shared: string; enabled: boolean },
) {
  const text = actions.map((a, i) => i + 1 + '. ' + describe(a, s)).join('\n\n');
  const money = actions.some((a) => a.kind === 'payable' || a.kind === 'receivable');
  const alerts = actions.some((a) => a.reminder);
  const keyboard: Keyboard = [
    [cb('Сохранить', 'save:' + revision), cb('Отмена', 'drop:' + revision)],
  ];
  if (alerts) keyboard.push([cb('Без напоминаний', 'quiet:' + revision)]);
  if (alerts && !s.enabled) keyboard.push(...settings());
  if (actions.length === 1) {
    const a = actions[0]!;
    if (!a.reminder && suggestedTime(a, s))
      keyboard.push([cb(a.time ? 'Напомнить за час' : 'Напомнить в 09:00', 'notify:' + revision)]);
    keyboard.push([
      cb(a.scope === 'family' ? 'Сделать личным' : 'Показать семье', 'scope:' + revision),
    ]);
  }
  keyboard.push([cb('Изменить', 'edit:' + revision)]);
  return {
    keyboard,
    text:
      'Проверьте перед записью\n\n' +
      text +
      (money ? '\n\nСоздам долг без движения денег.' : '') +
      (alerts && !s.enabled
        ? '\nВключите сообщения Telegram в настройках Family или уберите напоминания.'
        : '') +
      '\n\nЧерновик действителен 20 минут.',
  };
}
export async function assistant(raw: unknown) {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return;
  const { message, callback_query: query, update_id } = parsed.data;
  const id = query?.from.id ?? message?.from.id;
  if (
    !id ||
    id !== (query?.message.chat.id ?? message?.chat.id) ||
    (!query && !message?.text && !message?.voice)
  )
    return;
  if (query) await answer(query.id);
  const chat = String(id);
  const db = botAdmin();
  const step = async (op: string, args: object) => {
    const { data, error } = await db.rpc('bot_step', { chat, op, args });
    if (error || !data) throw new Error('Bot session unavailable');
    return data;
  };
  const reply = (text: string, keys: Keyboard = [home]) =>
    send(chat, text, keys).catch(() => {
      console.warn('Telegram assistant reply could not be delivered');
    });
  try {
    const begin = await step('begin', { update: update_id });
    if (begin.status === 'duplicate') return;
    if (begin.status === 'rate') return reply('Слишком много запросов. Попробуйте через минуту.');
    if (begin.status === 'unlinked')
      return reply(
        'Откройте Family → Настройки → Telegram. Привяжите личный чат и подтвердите код в приложении. Помощник доступен взрослым участникам.',
        settings(),
      );
    const s = state.parse(begin);
    const revision = s.revision;
    const stale = () =>
      reply('Этот черновик уже закрыт, заменён или устарел. Откройте актуальный.', [
        [cb('Текущий черновик', 'current')],
        home,
      ]);
    const show = async (actions: Action[], rev: string) => {
      const card = preview(actions, rev, s);
      return reply(card.text, card.keyboard);
    };
    async function saveDraft(d: Draft) {
      const updated = await step('draft', { revision, draft: d });
      if (updated.status !== 'ok') return stale();
      if (d.mode === 'ready') return show(d.actions, updated.revision);
      if (d.mode === 'manual')
        return reply(
          scopes[d.scope] +
            ' · ' +
            names[d.kind] +
            '\n' +
            example[d.kind] +
            '\nМожно добавить в конце « @ 2027-04-10 09:00» для напоминания.',
          [cancel],
        );
    }
    async function propose(actions: Action[]) {
      if (preview(actions, revision, s).text.length > 3900)
        return reply('Слишком много текста для проверки. Разделите сообщение на части.', [cancel]);
      return saveDraft({ mode: 'ready', actions });
    }
    const text = message?.text?.trim() ?? '';
    const command = /^\/(\w+)(?:@\w+)?$/.exec(text)?.[1];
    const route =
      query?.data.slice(3) ?? (command === 'start' ? 'home' : shortcuts.get(command ?? ''));
    const [op, key, area] = route?.split(':') ?? [];
    if (op === 'guide')
      return reply(
        'Выберите раздел → «Добавить» или «Показать». Сначала открыт личный список. Для общих записей нажмите «Перейти · Семья». Перед сохранением проверьте черновик.\n\n/menu — разделы\n/draft — текущий черновик\n/cancel — отменить черновик\n/stop — отвязать Telegram от Family',
        menu(s.ai),
      );
    if (op === 'home') {
      if (s.draft && s.draft.mode !== 'ready') await step('clear', { revision });
      const keyboard = menu(s.ai);
      if (s.draft?.mode === 'ready') keyboard.unshift([cb('Текущий черновик', 'current')]);
      return reply(
        'Family · выберите раздел' +
          (s.ai ? ' или отправьте голосовое сообщение.' : '. Можно работать кнопками без ИИ.'),
        keyboard,
      );
    }
    if (op === 'more')
      return reply('Открыть в Family', [
        ...web('Счета и операции', '/finance'),
        ...web('Бюджеты', '/finance/budgets'),
        ...web('Накопления', '/finance/goals'),
        ...web('Регулярные платежи', '/finance/recurring'),
        ...web('Уведомления', '/notifications'),
        ...web('Семья', '/family'),
        ...settings(),
        home,
      ]);
    const available = providers();
    if ((op === 'info' || op === 'on' || op === 'help') && !available.gemini && !available.openai)
      return reply(
        'Голос и свободный текст пока не подключены. Выберите раздел, нажмите «Добавить» и введите данные по подсказке.',
        [home],
      );
    if (op === 'info') return reply(consent, consentKeys());
    if (op === 'alerts')
      return reply(
        'Напомню в этот личный чат. Укажите день и время в сообщении или введите их после @ при добавлении кнопками. ' +
          (s.enabled ? 'Уведомления включены.' : 'Разрешите уведомления бота в настройках Family.'),
        [...settings(), home],
      );
    if (op === 'help') {
      if (s.draft?.mode === 'manual') await step('clear', { revision });
      return reply(help);
    }
    if (op === 'on' || op === 'off') {
      const r = await step('consent', { revision, ai: op === 'on' });
      if (r.status !== 'ok') return stale();
      return reply(r.ai ? help : 'ИИ отключён. Можно добавлять записи через меню.', menu(r.ai));
    }
    if (op === 'cancel') {
      await step('clear', { revision });
      return reply('Черновик отменён.', menu(s.ai));
    }
    if (op === 'current')
      return s.draft?.mode === 'ready'
        ? show(s.draft.actions, revision)
        : reply('Нет черновика для сохранения.', menu(s.ai));
    if (op === 'pick' || op === 'list' || op === 'add') {
      const kind = kinds.parse(key);
      const scope = visibility.parse(area ?? 'private');
      if (op === 'add') return saveDraft({ mode: 'manual', kind, scope });
      let title = names[kind] + ' · ' + scopes[scope];
      if (op === 'list') {
        const r = await step('list', { revision, kind, scope });
        if (r.status !== 'list') return stale();
        const rows = z.array(z.string()).parse(r.lines);
        title +=
          '\n\n' + (rows.length ? rows.map((l) => '• ' + l).join('\n') : 'Пока нет записей.');
      }
      return reply(title, choices(kind, scope));
    }
    if (op) {
      if (s.draft?.mode !== 'ready' || key !== revision) return stale();
      const actions = s.draft.actions;
      if (op === 'drop') {
        await step('clear', { revision });
        return reply('Черновик отменён.', menu(s.ai));
      }
      if (op === 'quiet') return propose(actions.map((a) => ({ ...a, reminder: '' })));
      if ((op === 'notify' || op === 'scope') && actions.length === 1) {
        const a = { ...actions[0]! };
        if (op === 'scope') a.scope = a.scope === 'family' ? 'private' : 'family';
        else a.reminder = suggestedTime(a, s) ?? '';
        const checked = validate({ question: '', actions: [a] }, s);
        if (typeof checked === 'string') return reply(checked);
        if (checked.mode === 'ready') return propose(checked.actions);
      }
      if (op === 'edit') {
        if (!s.ai || (!available.gemini && !available.openai))
          return saveDraft({ mode: 'manual', kind: actions[0]!.kind, scope: actions[0]!.scope });
        await saveDraft({ mode: 'clarify', context: JSON.stringify(actions) });
        return reply('Что изменить в черновике? Напишите или скажите голосом.', [cancel]);
      }
      if (op !== 'save') return stale();
      const checked = validate({ question: '', actions }, s);
      if (typeof checked === 'string')
        return reply(checked, [
          [cb('Изменить', 'edit:' + revision), cb('Отмена', 'drop:' + revision)],
        ]);
      const r = await step('confirm', { revision });
      if (r.status === 'disabled') return show(actions, revision);
      if (r.status !== 'saved') return stale();
      for (const path of [
        '/dashboard',
        '/notifications',
        '/calendar',
        '/tasks',
        '/notes',
        '/finance',
        '/finance/debts',
        '/shopping',
      ])
        revalidatePath(path);
      const urls = new Map(
        actions.map((a) => [
          sections[a.kind] + '?scope=' + a.scope,
          names[a.kind] + ' · ' + scopes[a.scope],
        ]),
      );
      return reply('Сохранено в Family · ' + actions.length, [
        ...[...urls].flatMap(([path, label]) => web(label, path)),
        home,
      ]);
    }
    if (text.startsWith('/')) return reply('Используйте /menu или /cancel.', menu(s.ai));
    const current = s.draft;
    if (current?.mode === 'manual' && !message?.voice) {
      try {
        const [value, alert, ...extra] = text.split(/\s+@\s+/);
        if (extra.length) throw new Error();
        const p = manual(current.kind, current.scope, value ?? '');
        if (alert)
          for (const a of p.actions)
            a.reminder = z.iso
              .datetime({ local: true, precision: -1 })
              .parse(alert.replace(' ', 'T'));
        const result = validate(p, s);
        if (typeof result === 'string' || result.mode !== 'ready')
          return reply((typeof result === 'string' ? result + '\n' : '') + example[current.kind], [
            cancel,
          ]);
        return propose(result.actions);
      } catch {
        return reply('Проверьте формат. ' + example[current.kind], [cancel]);
      }
    }
    if (!s.ai)
      return reply(consent + '\nПосле включения отправьте сообщение ещё раз.', consentKeys());
    if (!available.gemini && (!available.openai || message?.voice))
      return reply(
        'Для этого запроса нужен ключ ИИ на сервере. Пока используйте меню.',
        menu(s.ai),
      );
    let sentence = text;
    if (message?.voice) {
      const v = message.voice;
      if (v.duration > 120 || (v.file_size ?? 0) > 5242880)
        return reply('Голосовое сообщение должно быть до двух минут и до 5 МБ.');
      try {
        sentence = await transcribe(await audio(v.file_id));
      } catch {
        return reply(
          'Не удалось разобрать голосовое сообщение. Повторите короче или напишите текст.',
        );
      }
    }
    const context =
      current?.mode === 'clarify'
        ? current.context + '\nУточнение: ' + sentence
        : current?.mode === 'manual'
          ? names[current.kind] + ' · ' + scopes[current.scope] + ': ' + sentence
          : sentence;
    if (context.length > 3600)
      return reply('Разделите сообщение на несколько коротких частей.', [cancel]);
    const result = validate(await plan(context, s), s);
    if (typeof result === 'string') {
      await saveDraft({ mode: 'clarify', context });
      return reply(result, [cancel]);
    }
    if (result.mode === 'ready') return propose(result.actions);
  } catch {
    await reply(unavailable).catch(() => undefined);
  }
}
