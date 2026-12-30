-- Continuation of verify-reports.sql. All changes roll back.
-- The foundation fixture removes this member to verify revoked access.
update public.family_members set status='active' where user_id=current_setting('test.fin_member')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
do $$
declare
  f uuid:=current_setting('test.fin_other_family')::uuid;
  month text:=public.monthly_budgets('family',f)->>'current';
  info jsonb; food_id uuid;
begin
  perform public.set_budget('family',f,month,null,'25000',0);
  perform public.set_budget('family',f,month,'food','5000',0);
  perform public.set_budget('family',f,month,'food','6000',1);
  perform public.set_budget('family',f,month,'food','6000',1);
  begin
    perform public.set_budget('family',f,month,'food','7000',1);
    raise exception 'FAIL: stale budget version';
  exception when serialization_failure then null; end;
  info:=public.monthly_budgets('family',f,month,true);
  if jsonb_array_length(info->'limits')<>2 or jsonb_array_length(info->'history')<>3
    or info->>'actual' is distinct from public.finance_report('family',f,jsonb_build_object(
       'from',month||'-01','to',to_char((month||'-01')::date+interval '1 month - 1 day','YYYY-MM-DD')),0,1)->>'expense'
    then raise exception 'FAIL: overlap, duplicate or history'; end if;
  if public.monthly_budgets('family',f,'2024-01')->>'actual'<>'5000'
    or public.monthly_budgets('family',f,'2023-12')->>'actual'<>'0'
    then raise exception 'FAIL: month, timezone, refund, replacement'; end if;
  begin
    perform public.set_budget('family',f,'2024-01',null,'1',0);
    raise exception 'FAIL: changed historical limit';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.set_budget('family',f,month,'salary','1',0);
    raise exception 'FAIL: income as expense category';
  exception when invalid_parameter_value then null; end;
  perform public.set_budget('family',f,month,'food',null,2);
  if (select count(*) from public.budget_changes)<>4 then raise exception 'FAIL: remove history'; end if;
  select category_id into strict food_id from public.budgets where family_id=f and category_id is not null;
  begin
    update public.budgets set limit_amount=1 where family_id=f;
    raise exception 'FAIL: direct write';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
  if exists(select 1 from public.budget_changes) or exists(select 1 from public.budgets)
    then raise exception 'FAIL: foreign limit/history'; end if;
  begin
    perform public.monthly_budgets('family',f);
    raise exception 'FAIL: other family totals';
  exception when insufficient_privilege then null; end;
  f:=current_setting('test.fin_family')::uuid;
  month:=public.monthly_budgets('family',f)->>'current';
  begin
    perform public.set_budget('family',f,month,food_id::text,'1',0);
    raise exception 'FAIL: foreign expense category';
  exception when invalid_parameter_value then null; end;
  perform public.set_budget('family',f,month,null,'1000',0);
  perform public.set_budget('private',auth.uid(),month,null,'2000',0);
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_member'),true);
  perform public.set_budget('private',auth.uid(),month,null,'3000',0);
  if (select count(*) from public.budget_changes)<>2 or
    public.monthly_budgets('private',auth.uid())#>>'{limits,0,amount}' is distinct from '3000'
    or public.monthly_budgets('family',f)#>>'{limits,0,amount}' is distinct from '1000'
    then raise exception 'FAIL: same family private budgets'; end if;
  begin
    perform public.set_budget('private',current_setting('test.fin_admin')::uuid,month,null,'1',1);
    raise exception 'FAIL: private write';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_child'),true);
  if exists(select 1 from public.budgets) then raise exception 'FAIL: child read'; end if;
  begin
    perform public.set_budget('family',f,month,null,'1',1);
    raise exception 'FAIL: child write';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: monthly net amounts, history, version conflicts and budget isolation';
