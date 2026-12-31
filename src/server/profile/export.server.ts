import 'server-only';
import { createAuthClient } from '@/server/auth/index.server';
import { internalLoginEmail } from '@/server/auth/password-login';

const metadata = 'id,filename,mime,bytes';
const sections = {
  shopping_categories: 'id,name,color,icon,archived_at',
  shopping_items:
    'id,title,category_id,preset_id,planned_qty,unit,planned_unit_price::text,purchased_qty,remaining_qty,description,priority,due_date,location,record_files(' +
    metadata +
    ')',
  tasks:
    'id,title,description,category,priority,due_on,status,state,recurrence,archived,record_files(' +
    metadata +
    ')',
  notes:
    'id,title,body_markdown,document,folder,pinned,archived,updated_at,note_attachments(' +
    metadata +
    ')',
  calendar_events:
    'id,title,event_kind,description,location,start_day,year_known,local_time,end_time,is_all_day,timezone,rrule,reminders,task_id,note_id',
  finance_balances: 'id,name,kind,subtype,balance::text,archived_at',
  finance_categories: 'id,name,type,archived_at',
  finance_journal:
    'id,type,occurred_at,description,amount::text,category_name,account,destination_name,quantity,unit,comments,adjustment,reason',
  finance_transactions: 'id,record_files(' + metadata + ')',
  budgets: 'id,month_key,category_id,limit_amount::text',
  debts: 'id,counterparty,direction,kind,principal_amount::text,started_on',
  goal_overview: 'id,name,target::text,saved::text,due,status,account_name',
  bill_templates: 'id,title,amount::text,category,account,start,end,rule,timezone,reminder',
  bill_agenda: 'id,bill_id,title,due,amount::text,paid::text,status',
};
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
export async function exportPersonal() {
  const client = await createAuthClient(false);
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) return Response.json({ error: 'Войдите снова.' }, { status: 401, headers });
  try {
    const { data: profile, error: readError } = await client
      .from('profiles')
      .select('display_name,timezone,created_at')
      .eq('user_id', user.id)
      .single();
    if (readError) throw readError;
    const records: Record<string, unknown[]> = {};
    for (const [table, fields] of Object.entries(sections)) {
      const rows: unknown[] = [];
      while (true) {
        let query = client
          .from(table)
          .select(fields)
          .eq('owner_user_id', user.id)
          .eq('visibility', 'private');
        if (table === 'shopping_items') query = query.is('deleted_at', null);
        const { data, error } = await query.order('id').range(rows.length, rows.length + 499);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 500) break;
      }
      records[table] = rows;
    }
    return Response.json(
      {
        exported_at: new Date().toISOString(),
        profile: { ...profile, email: internalLoginEmail(user.email) ? null : user.email },
        records,
      },
      {
        headers: {
          ...headers,
          'Content-Disposition': 'attachment; filename="family-personal.json"',
        },
      },
    );
  } catch {
    return Response.json(
      { error: 'Не удалось собрать все личные записи. Попробуйте позже.' },
      { headers, status: 503 },
    );
  }
}
