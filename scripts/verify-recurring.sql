-- Disposable local transaction after verify-goals.sql.
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
  fam uuid:=current_setting('test.fin_family')::uuid;
  local_day date:=(now() at time zone 'Asia/Tashkent')::date;
  card uuid; bill uuid; cmd jsonb; job jsonb; pay jsonb; item uuid; skipped uuid; changed uuid;
  req uuid:=gen_random_uuid(); tx uuid;
begin
  card:=public.manage_finance('family',fam,'account',null,'Bills card','card',gen_random_uuid());
  perform public.post_manual_operation('family',fam,'income',gen_random_uuid(),now(),'120000',card::text,null,'salary','Funding',null);
  cmd:=jsonb_build_object('action','create','title','Internet','category','utilities','amount','20000',
    'account',card,'responsible',auth.uid(),'rule','FREQ=DAILY','start',local_day,'reminder',1);
  bill:=public.record_bill('family',fam,req,cmd);
  if public.record_bill('family',fam,req,cmd)<>bill then raise exception 'FAIL: template replay'; end if;
  begin
    perform public.claim_bill_jobs(bill);
    raise exception 'FAIL: user ran scheduler';
  exception when insufficient_privilege then null; end;
  set local role service_role;
  job:=public.claim_bill_jobs(bill)->0;
  if job is null or public.claim_bill_jobs(bill)<>'[]'::jsonb then raise exception 'FAIL: lease'; end if;
  if public.finish_bill_job(bill,(job->>'lease')::uuid,local_day+60,array[local_day,local_day,local_day+1,local_day+2,local_day+3])<>4
    or public.finish_bill_job(bill,(job->>'lease')::uuid,local_day+60,array[local_day])<>0
    then raise exception 'FAIL: duplicate generated rows'; end if;
  set local role authenticated;
  select id into strict item from public.bill_agenda where bill_id=bill and due=local_day and notified;
  select id into strict changed from public.bill_agenda where bill_id=bill and due=local_day+1;
  select id into strict skipped from public.bill_agenda where bill_id=bill and due=local_day+2;
  if public.finance_report('family',fam,'{"source":"recurring"}',0,1)->>'count'<>'0'
    then raise exception 'FAIL: plan changed expenses'; end if;
  perform public.record_bill('family',fam,gen_random_uuid(),jsonb_build_object('action','change','bill',bill,
    'occurrence',changed,'version',1,'amount','17000','due',local_day+5));
  perform public.record_bill('family',fam,gen_random_uuid(),jsonb_build_object('action','skip','bill',bill,'occurrence',skipped,'version',1));
  pay:=jsonb_build_object('action','partial','bill',bill,'occurrence',item,'amount','5000','version',1);
  req:=gen_random_uuid();
  tx:=public.record_bill('family',fam,req,pay);
  if public.record_bill('family',fam,req,pay)<>tx or
    not exists(select 1 from public.bill_agenda where id=item and status='partial' and paid='5000' and notified)
    then raise exception 'FAIL: partial retry'; end if;
  begin
    perform public.record_bill('family',fam,gen_random_uuid(),pay);
    raise exception 'FAIL: stale partial';
  exception when serialization_failure then null; end;
  begin
    perform public.record_bill('family',fam,gen_random_uuid(),pay||'{"action":"pay","amount":"200000","version":2}');
    raise exception 'FAIL: overdraft';
  exception when invalid_parameter_value then null; end;
  pay:=pay||'{"action":"pay","amount":"13000","version":2}';
  req:=gen_random_uuid();
  tx:=public.record_bill('family',fam,req,pay);
  if public.record_bill('family',fam,req,pay)<>tx or
    (select balance from public.finance_balances where id=card)<>'102000'
    or public.finance_report('family',fam,'{"source":"recurring"}',0,10)->>'expense'<>'18000'
    or not exists(select 1 from public.bill_agenda where id=item and paid='18000' and status='paid' and not notified
      and jsonb_array_length(history)=2) then raise exception 'FAIL: final payment or reminder'; end if;
  perform public.record_bill('family',fam,gen_random_uuid(),cmd||jsonb_build_object('action','edit','title','New','bill',bill,'version',1));
  if (select count(*) from public.bill_agenda where bill_id=bill)<>3
    or not exists(select 1 from public.bill_agenda where id=item and title='Internet' and status='paid')
    or not exists(select 1 from public.bill_agenda where id=changed and due=local_day+5 and amount='17000')
    or not exists(select 1 from public.bill_agenda where id=skipped and status='skipped')
    then raise exception 'FAIL: edit rewrote protected history'; end if;
  perform public.record_bill('private',auth.uid(),gen_random_uuid(),cmd||'{"account":"cash"}');
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_member'),true);
  if exists(select 1 from public.bill_templates where visibility='private') or exists(select 1 from public.bill_reminders)
    then raise exception 'FAIL: private information'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
  if exists(select 1 from public.bill_agenda) or exists(select 1 from public.bill_events)
    then raise exception 'FAIL: foreign family'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_child'),true);
  begin
    perform public.record_bill('family',fam,gen_random_uuid(),pay);
    raise exception 'FAIL: child payment';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Midnight moves in UTC across the spring clock change. Keep the local dates.
update public.families set timezone='America/New_York' where id=current_setting('test.fin_family')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
  fam uuid:=current_setting('test.fin_family')::uuid;
  bill uuid; job jsonb;
begin
  bill:=public.record_bill('family',fam,gen_random_uuid(),jsonb_build_object(
    'action','create','title','DST','category','utilities','account','cash','responsible',auth.uid(),
    'start','2024-03-10','end','2024-03-11','rule','FREQ=DAILY'));
  set local role service_role;
  job:=public.claim_bill_jobs(bill)->0;
  perform public.finish_bill_job(bill,(job->>'lease')::uuid,'2024-03-11',array[date '2024-03-10',date '2024-03-11']);
  set local role authenticated;
  if (select max(due_at)-min(due_at) from public.bill_occurrences where bill_id=bill) is distinct from interval '23 hours'
    then raise exception 'FAIL: DST drift'; end if;
end $$;
reset role;
select 'PASS: recurring bills, scheduler lease, due dates, partial payments, overrides, reminders and access';
