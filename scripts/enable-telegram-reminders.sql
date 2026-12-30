-- Production only. Add family_telegram_reminder_secret to Supabase Vault first.
-- Keep the token out of the job definition and SQL history.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name='family_telegram_reminder_secret' and length(decrypted_secret)>=32)
    then raise exception 'Missing family_telegram_reminder_secret in Vault'; end if;
end $$;

select cron.schedule('family-telegram-reminders','* * * * *',$job$
  select net.http_post(
    url:='https://family-nine-hazel.vercel.app/api/cron/telegram-reminders',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
       (select decrypted_secret from vault.decrypted_secrets where name='family_telegram_reminder_secret')),
    body:='{}'::jsonb,timeout_milliseconds:=18000
  ) where exists (select from private.bot_alerts where retry_at<=now() and due>now()-interval '6 hours'
                    and attempts<4 and sent_at is null)
$job$);

select cron.schedule('family-telegram-cleanup','*/10 * * * *',$job$
  update private.bot_sessions set draft=null,revision=gen_random_uuid()
    where draft is not null and expires<now();
  delete from private.bot_receipts where received<now()-interval '48 hours';
  delete from private.bot_alerts where due<now()-interval '48 hours';
$job$);
