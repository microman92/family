import 'server-only';
import { Temporal } from '@js-temporal/polyfill';
import { requireCurrentFamilyCapability } from '@/server/access/index.server';
import { agenda } from '@/server/recurring/index.server';
import { loadDebts } from '@/server/debts/index.server';
import { expandOccurrences } from '@/server/modules/recurring/domain/schedule';
import {
  birthday,
  plain,
  windowFor,
  localTime,
  type Scope,
  type CalendarEvent,
  type Person,
  type kinds,
} from '@/server/modules/calendar/domain/dates';
import { sums } from '@/entities/budget';
export type Context = Awaited<ReturnType<typeof requireCurrentFamilyCapability>>;
export type Query = {
  scope?: string;
  date?: string;
  view?: string;
  kind?: string;
  who?: string;
  edit?: string;
  subject?: string;
  day?: string;
};
export type Item = {
  day: string;
  time?: string;
  kind: keyof typeof kinds;
  title: string;
  url: string;
  detail: string;
  key: string;
  users: string[];
};
export async function records(ctx: Context, scope: Scope) {
  const { client, user, familyId } = ctx;
  const col = scope === 'private' ? 'owner_user_id' : 'family_id';
  const id = scope === 'private' ? user.id : familyId;
  const [tasks, notes] = await Promise.all([
    client
      .from('tasks')
      .select('id,title,due_on,status,assigned_to,member_ids,profile_ids')
      .eq(col, id)
      .eq('archived', false)
      .order('due_on'),
    client.from('notes').select('id,title').eq('archived', false).eq(col, id).order('title'),
  ]);
  if (tasks.error || notes.error) throw new Error('Не удалось загрузить связанные записи');
  return {
    tasks: tasks.data as {
      id: string;
      title: string;
      due_on: string | null;
      member_ids: string[];
      profile_ids: string[];
      status: string;
      assigned_to: string;
    }[],
    notes: notes.data as { id: string; title: string }[],
  };
}
type EventTiming = Pick<
  CalendarEvent,
  | 'event_kind'
  | 'start_day'
  | 'year_known'
  | 'rrule'
  | 'event_exceptions'
  | 'local_time'
  | 'timezone'
>;
function eventDates(e: EventTiming, first: string, last: string, zone: string) {
  let dates: string[];
  try {
    if (e.event_kind === 'birthday') {
      const d = plain(e.start_day);
      dates = Array.from(new Set([plain(first).year, plain(last).year]))
        .map((year) => birthday(year, d.month, d.day).toString())
        .filter((day) => !e.year_known || day >= e.start_day);
    } else dates = e.rrule ? expandOccurrences(e.start_day, e.rrule, first, last) : [e.start_day];
  } catch {
    return [];
  }
  return dates.flatMap((day) => {
    if (e.event_exceptions.some((x) => x.skipped_day === day)) return [];
    const local = e.local_time
      ? localTime(day, e.local_time, e.timezone, zone)
      : { day, time: undefined };
    return [{ day, local }];
  });
}
export async function upcomingEvents(ctx: Context, scope: Scope, today: string, zone: string) {
  const { data, error } = await ctx.client
    .from('calendar_events')
    .select(
      'id,title,event_kind,start_day,year_known,rrule,local_time,timezone,event_exceptions(skipped_day)',
    )
    .eq(
      scope === 'private' ? 'owner_user_id' : 'family_id',
      scope === 'private' ? ctx.user.id : ctx.familyId,
    );
  if (error) return null;
  const first = plain(today).subtract({ days: 2 }).toString(),
    last = plain(today).add({ days: 8 }).toString(),
    end = plain(today).add({ days: 6 }).toString();
  return data
    .flatMap((e) =>
      eventDates(e, first, last, zone).map(({ day, local }) => ({
        ...local,
        title: e.title,
        url:
          '/calendar?scope=' +
          scope +
          '&date=' +
          local.day +
          '&edit=' +
          e.id +
          '&day=' +
          day +
          '&view=week',
      })),
    )
    .filter((e) => e.day >= today && e.day <= end)
    .sort((a, b) => (a.day + (a.time ?? '')).localeCompare(b.day + (b.time ?? '')))
    .slice(0, 5);
}

export async function calendar(ctx: Context, q: Query) {
  const { client, user, familyId } = ctx;
  const scope: Scope = q.scope === 'private' ? 'private' : 'family';
  const shared = scope === 'family';
  const col = shared ? 'family_id' : 'owner_user_id';
  const id = shared ? familyId : user.id;
  const mode = q.view === 'week' || q.view === 'list' ? q.view : 'month';
  const [zones, personal, roster, children, entries, targets, debts, bills] = await Promise.all([
    client.from('families').select('timezone').eq('id', familyId).single(),
    client.from('profiles').select('timezone').eq('user_id', user.id).maybeSingle(),
    client.rpc('family_roster'),
    client
      .from('member_profiles')
      .select('id,display_name')
      .eq('family_id', familyId)
      .is('linked_member_id', null),
    client
      .from('calendar_events')
      .select('*,event_attendees(user_id),event_exceptions(skipped_day)')
      .eq(col, id)
      .order('id'),
    records(ctx, scope),
    loadDebts(ctx, scope),
    agenda(ctx, scope),
  ]);
  if (entries.error || zones.error || personal.error || roster.error || children.error)
    throw new Error('Не удалось загрузить календарь');
  const familyZone = String(zones.data.timezone);
  const myZone = String(personal.data?.timezone ?? 'Asia/Tashkent');
  const zone = shared ? familyZone : myZone;
  const now = Temporal.Now.instant();
  const today = now.toZonedDateTimeISO(zone).toPlainDate().toString();
  let date = today;
  if (q.date && /^(19|20|21)\d{2}-\d\d-\d\d$/.test(q.date))
    try {
      date = plain(q.date).toString();
    } catch {
      date = today;
    }
  const window = windowFor(date, mode);
  const people: Person[] = [];
  for (const p of roster.data)
    people.push({ id: p.member_id, user: p.user_id, name: p.display_name });
  for (const p of children.data) people.push({ id: p.id, user: null, name: p.display_name });
  const events = entries.data as CalendarEvent[];
  const all: Item[] = [];
  const home = '/calendar?scope=' + scope;
  const financial = '?scope=' + scope;
  const first = plain(window.first).subtract({ days: 2 }).toString(),
    last = plain(window.last).add({ days: 2 }).toString();
  for (const e of events) {
    for (const { day, local } of eventDates(e, first, last, zone)) {
      const end = e.end_time ? localTime(day, e.end_time, e.timezone, zone) : null;
      const users = e.event_attendees.map((a) => a.user_id);
      const subject = e.subject_member_id ?? e.subject_member_profile_id;
      if (subject) {
        const id = people.find((p) => p.id === subject)?.user ?? subject;
        if (!users.includes(id)) users.push(id);
      }
      all.push({
        ...local,
        time: local.time && end ? local.time + '–' + end.time : local.time,
        kind: e.event_kind,
        title: e.title,
        url: home + '&date=' + local.day + '&edit=' + e.id + '&day=' + day + '&view=' + mode,
        detail: [
          e.location,
          e.description,
          e.rrule ? 'Повторяется' : '',
          users
            .map((u) => people.find((p) => p.user === u || p.id === u)?.name)
            .filter(Boolean)
            .join(', '),
        ]
          .filter(Boolean)
          .join(' · '),
        key: e.id + day,
        users: users.length ? users : [e.created_by],
      });
    }
  }
  for (const b of bills ?? [])
    all.push({
      kind: 'bill',
      key: b.id,
      title: b.title,
      day: b.due,
      detail: b.amount ? sums((BigInt(b.amount) - BigInt(b.paid)).toString()) : 'Сумма уточняется',
      url: '/finance/recurring' + financial + '&item=' + b.id,
      users: [b.responsible],
    });
  for (const d of debts?.events ?? [])
    all.push({
      kind: 'debt',
      key: d.source_id,
      title: d.party,
      day: d.due,
      detail: (d.direction === 'payable' ? 'К оплате ' : 'К получению ') + sums(d.left),
      url: '/finance/debts' + financial + '#debt-' + d.debt,
      users: [],
    });
  for (const t of targets.tasks)
    if (t.status === 'open' && t.due_on)
      all.push({
        kind: 'task',
        key: t.id,
        title: t.title,
        day: t.due_on,
        detail: '',
        url: '/tasks' + financial + '&item=' + t.id + '#record-' + t.id,
        users: [...t.member_ids, ...t.profile_ids, ...(t.assigned_to ? [t.assigned_to] : [])],
      });
  const items = all
    .filter(
      (i) =>
        i.day >= window.first &&
        i.day <= window.last &&
        (!q.kind || q.kind === i.kind) &&
        (!q.who || i.users.includes(q.who)),
    )
    .sort(
      (a, b) =>
        (a.day + (a.time ?? '')).localeCompare(b.day + (b.time ?? '')) ||
        a.title.localeCompare(b.title, 'ru'),
    );
  return {
    scope,
    mode,
    zone,
    today,
    date,
    window,
    events,
    people,
    items,
    financeError: !debts || !bills,
    now: now.toString(),
    familyZone,
    myZone,
    ...targets,
  };
}

export async function birthdayMessages(ctx: Context, scope: Scope) {
  const now = Date.now();
  return ctx.client
    .from('birthday_schedule')
    .select('event_id,title,occurs,scheduled_at,rule,timezone')
    .eq(
      scope === 'family' ? 'family_id' : 'owner_user_id',
      scope === 'family' ? ctx.familyId : ctx.user.id,
    )
    .lte('scheduled_at', new Date(now).toISOString())
    .gte('scheduled_at', new Date(now - 36 * 3600000).toISOString())
    .order('scheduled_at', { ascending: false });
}
