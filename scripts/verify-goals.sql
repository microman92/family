-- Local fixtures only. The surrounding verification transaction rolls back.
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
  fam uuid:=current_setting('test.fin_family')::uuid;
  actor uuid:=auth.uid(); goal uuid; savings uuid; card uuid; personal uuid; tx uuid;
  key uuid:=gen_random_uuid(); report jsonb; details jsonb; transfer jsonb; private_goal uuid;
begin
  card:=public.manage_finance('family',fam,'account',null,'Goal funding','card',gen_random_uuid());
  perform public.post_manual_operation('family',fam,'income',gen_random_uuid(),now(),'400000',card::text,null,'salary','Funding',null);
  details:=jsonb_build_object('action','create','name','Trip','icon','trip','responsible',actor,'target','250000','account','new');
  goal:=public.save_goal('family',fam,key,details);
  select account_id into strict savings from public.goal_overview where id=goal;
  if public.save_goal('family',fam,key,details)<>goal then raise exception 'FAIL: creation retry'; end if;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),details||jsonb_build_object('account',savings));
    raise exception 'FAIL: two goals per account';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.manage_finance('family',fam,'archive',savings,null,null,gen_random_uuid());
    raise exception 'FAIL: archive linked account';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),details||jsonb_build_object('account',card));
    raise exception 'FAIL: card as savings';
  exception when insufficient_privilege then null; end;
  private_goal:=public.save_goal('private',actor,gen_random_uuid(),details);
  select account_id into strict personal from public.goal_overview where id=private_goal;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),details||jsonb_build_object('account',personal));
    raise exception 'FAIL: mixed account scope';
  exception when insufficient_privilege then null; end;
  transfer:=jsonb_build_object('action','contribute','goal',goal,'account',card,'amount','200000','version',1);
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),transfer||'{"amount":"-5"}');
    raise exception 'FAIL: negative contribution';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),transfer||jsonb_build_object('account',personal));
    raise exception 'FAIL: private funding';
  exception when insufficient_privilege then null; end;
  key:=gen_random_uuid();
  tx:=public.save_goal('family',fam,key,transfer);
  report:=public.finance_report('family',fam,'{"source":"goal"}',0,10);
  if public.save_goal('family',fam,key,transfer)<>tx or report->>'expense'<>'0' or report->>'income'<>'0'
    or report->>'cash_flow'<>'0' or report->>'count'<>'1'
    or (select saved from public.goal_overview where id=goal)<>'200000'
    or (select balance from public.finance_balances where id=card)<>'200000'
    then raise exception 'FAIL: transfer or duplicate'; end if;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),transfer);
    raise exception 'FAIL: stale version';
  exception when serialization_failure then null; end;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),transfer||'{"action":"complete","version":2}');
    raise exception 'FAIL: completion below target';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),transfer||'{"action":"withdraw","version":2,"amount":"200001"}');
    raise exception 'FAIL: overdraft';
  exception when invalid_parameter_value then null; end;
  perform public.save_goal('family',fam,gen_random_uuid(),transfer||'{"action":"withdraw","version":2,"amount":"50000"}');
  perform public.save_goal('family',fam,gen_random_uuid(),details||jsonb_build_object('action','edit','version',3,'goal',goal,'target','120000','due','2030-06-30'));
  if (select saved from public.goal_overview where id=goal)<>'150000' or
    (select balance from public.finance_balances where id=card)<>'250000' then raise exception 'FAIL: withdrawal/edit'; end if;
  perform public.save_goal('family',fam,gen_random_uuid(),transfer||'{"action":"complete","version":4}');
  perform public.post_manual_operation('family',fam,'transfer',gen_random_uuid(),now(),'50000',savings::text,card,null,'Release',null);
  tx:=public.save_goal('family',fam,gen_random_uuid(),details||jsonb_build_object('account',savings,'name','Second'));
  if (select saved from public.goal_overview where id=tx)<>'100000'
    or not exists(select 1 from public.goal_overview where id=goal and status='completed' and saved='150000')
    then raise exception 'FAIL: live vs closing balance'; end if;
  perform public.save_goal('family',fam,gen_random_uuid(),jsonb_build_object('action','archive','goal',tx,'version',1));
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_member'),true);
  if exists(select 1 from public.goal_overview where id=private_goal) or
    not exists(select 1 from public.saving_goals where id=goal)
    then raise exception 'FAIL: same-family private isolation'; end if;
  begin
    perform public.save_goal('private',actor,gen_random_uuid(),transfer||jsonb_build_object('goal',private_goal));
    raise exception 'FAIL: foreign private write';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
  if exists(select 1 from public.goal_overview) then raise exception 'FAIL: other family'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_child'),true);
  if exists(select 1 from public.saving_goals) then raise exception 'FAIL: child'; end if;
  begin
    perform public.save_goal('family',fam,gen_random_uuid(),details);
    raise exception 'FAIL: child creation';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: saving goal transfers, snapshots, history, version and access';
