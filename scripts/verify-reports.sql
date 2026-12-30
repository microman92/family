-- Runs in the disposable transaction after verify-accounts.sql.
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
do $$
declare
  f uuid:=current_setting('test.fin_other_family')::uuid; u uuid:=auth.uid();
  cash uuid:=public.ensure_finance_accounts('family',f); item uuid; purchase uuid;
  src uuid; edited uuid; req uuid:=gen_random_uuid(); rev uuid; report jsonb;
  boundary timestamptz:='2023-12-31 19:00+00'; filters jsonb:='{"category":"food","from":"2024-01-01","to":"2024-01-01"}';
begin
  perform public.post_manual_operation('private',null,'income',gen_random_uuid(),now(),'700','cash',null,'salary','Private',null);
  src:=public.post_manual_operation('family',f,'expense',gen_random_uuid(),boundary-interval '1 second','3000',cash::text,null,'food','Old',null);
  edited:=public.adjust_finance('family',f,src,'replace','Wrong date',req,boundary,'4000',cash::text,null,'food','New',null);
  if public.adjust_finance('family',f,src,'replace','Wrong date',req,boundary,'4000',cash::text,null,'food','New',null)<>edited
    or public.finance_report('family',f,'{"to":"2023-12-31"}',0,1)->>'expense'<>'0'
    or not exists(select 1 from public.finance_journal where original_id=src and reason='Wrong date' and adjustment='reverse')
    then raise exception 'FAIL: replacement/date/replay'; end if;
  begin
    perform public.adjust_finance('family',f,src,'reverse','Twice',gen_random_uuid(),null,null,null,null,null,null,null);
    raise exception 'FAIL: repeated cancellation';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.adjust_finance('family',f,edited,'replace','Overdraft',gen_random_uuid(),boundary,'999999',cash::text,null,'food','Bad',null);
    raise exception 'FAIL: non-atomic edit';
  exception when invalid_parameter_value then null; end;
  perform public.adjust_finance('family',f,edited,'refund','Partial',gen_random_uuid(),boundary,'1000',null,null,null,null,null);
  begin
    perform public.adjust_finance('family',f,edited,'refund','Too much',gen_random_uuid(),boundary,'3001',null,null,null,null,null);
    raise exception 'FAIL: too much refunded';
  exception when invalid_parameter_value then null; end;
  insert into public.shopping_items(visibility,family_id,title,preset_id,planned_qty,unit)
    values('family',f,'Food','food',1,'kg') returning id into item;
  purchase:=public.post_purchase_operation('family',f,gen_random_uuid(),'purchase',boundary,item,1,null,'1','2000');
  begin
    perform public.adjust_finance('family',f,purchase,'reverse','Bypass',gen_random_uuid(),null,null,null,null,null,null,null);
    raise exception 'FAIL: shopping history bypass';
  exception when insufficient_privilege then null; end;
  report:=public.finance_report('family',f,filters,0,1);
  if report->>'expense'<>'5000' or report->>'cash_flow'<>'-5000' or report->>'count'<>'3'
    or jsonb_array_length(report->'entries')<>1 or public.finance_report('family',f,filters||'{"source":"shopping"}',0,10)->>'expense'<>'2000'
    then raise exception 'FAIL: scoped category, pagination, source, timezone'; end if;
  src:=public.post_manual_operation('family',f,'expense',gen_random_uuid(),now(),'400',cash::text,null,'food','Cancel',null);
  rev:=public.adjust_finance('family',f,src,'reverse','Duplicate',gen_random_uuid(),null,null,null,null,null,null,null);
  if exists(select account_id from public.ledger_postings where transaction_id in (src,rev)
    group by account_id having sum(amount_signed)<>0) then raise exception 'FAIL: inverse legs'; end if;
  report:=public.finance_report('family',f,'{}',0,100);
  if report->>'income'<>'100000' or report->>'expense'<>'20000' or report->>'cash_flow'<>'80000'
    or (report->>'cash_flow')::numeric<>(select sum(balance::numeric) from public.finance_balances where family_id=f and kind='asset')
    or (report->>'expense')::numeric<>(select sum(balance::numeric) from public.finance_balances where family_id=f and kind='expense')
    or public.finance_report('private',u,'{}',0,1)->>'income'<>'700'
    then raise exception 'FAIL: postings, balances and report disagree'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
  if public.finance_report('family',f,'{}',0,1)->>'count'<>'0'
    or public.finance_report('private',u,'{}',0,1)->>'count'<>'0'
    or exists(select 1 from public.finance_origins where transaction_id=rev)
    then raise exception 'FAIL: leaked report'; end if;
  begin
    perform public.adjust_finance('family',f,edited,'refund','Forbidden',gen_random_uuid(),now(),'1',null,null,null,null,null);
    raise exception 'FAIL: foreign refund';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: corrections, partial refunds, backdating, report reconciliation and access';
