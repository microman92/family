-- After the purchase tests, still inside the local rollback transaction.
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
do $$
declare
  f uuid:=current_setting('test.fin_other_family')::uuid;
  cash uuid; card uuid; own uuid; savings uuid; custom uuid; tx uuid; key uuid:=gen_random_uuid();
  total_before numeric; invalid_id uuid; receipt uuid;
begin
  cash:=public.ensure_finance_accounts('family',f);
  own:=public.ensure_finance_accounts('private');
  card:=public.manage_finance('family',f,'account',null,'Test card','card',gen_random_uuid());
  savings:=public.manage_finance('family',f,'account',null,'Nest egg','savings',gen_random_uuid());
  custom:=public.manage_finance('family',f,'category',null,'Rail','expense',gen_random_uuid());
  perform public.post_manual_operation('family',f,'income',gen_random_uuid(),now(),'100000',cash::text,null,'salary','Work',null);
  tx:=public.post_manual_operation('family',f,'transfer',key,now(),'40000',cash::text,card,null,'Shift','Transit');
  if public.post_manual_operation('family',f,'transfer',key,now(),'40000',cash::text,card,null,'Shift','Transit')<>tx
    then raise exception 'FAIL: transfer replay';end if;
  if (select balance from public.finance_balances where id=cash)<>'60000'
    or (select balance from public.finance_balances where id=card)<>'40000'
    or (select sum(balance::numeric) from public.finance_balances where family_id=f and kind='income')<>100000
    or (select sum(balance::numeric) from public.finance_balances where family_id=f and kind='expense')<>0
    or (select count(*) from public.ledger_postings where transaction_id=tx)<>2
    then raise exception 'FAIL: transfer counted as income or expense';end if;
  if not exists(select 1 from public.find_finance_entries('family',f,'transit',card) where id=tx and account_id=cash and destination_id=card)
    or not exists(select 1 from public.find_finance_entries('family',f,'shift',cash) where id=tx)
    then raise exception 'FAIL: both account histories';end if;
  begin
    perform public.post_manual_operation('family',f,'transfer',key,now(),'100',cash::text,card,null,'Shift',null);
    raise exception 'FAIL: changed transfer replay';
  exception when invalid_parameter_value then null;end;
  begin
    perform public.post_manual_operation('family',f,'transfer',gen_random_uuid(),now(),'1',cash::text,cash,null,'Self',null);
    raise exception 'FAIL: transfer to self';
  exception when invalid_parameter_value then null;end;
  foreach invalid_id in array array[own,current_setting('test.cash')::uuid] loop
    begin
      perform public.post_manual_operation('family',f,'transfer',gen_random_uuid(),now(),'10',cash::text,invalid_id,null,'Mix',null);
      raise exception 'FAIL: invalid scope';
    exception when insufficient_privilege then null;end;
  end loop;
  begin
    perform public.post_manual_operation('family',f,'income',gen_random_uuid(),now(),'1',card::text,null,custom::text,'Wrong type',null);
    raise exception 'FAIL: invalid category';
  exception when invalid_parameter_value then null;end;
  begin
    perform public.post_manual_operation('family',f,'transfer',gen_random_uuid(),now(),'40001',card::text,cash,null,'Too much',null);
    raise exception 'FAIL: transfer overdraft';
  exception when invalid_parameter_value then null;end;
  begin
    perform public.manage_finance('family',f,'archive',card,null,null,gen_random_uuid());
    raise exception 'FAIL: archived nonempty account';
  exception when invalid_parameter_value then null;end;
  perform public.manage_finance('family',f,'archive',savings,null,null,gen_random_uuid());
  begin
    perform public.post_manual_operation('family',f,'transfer',gen_random_uuid(),now(),'1',cash::text,savings,null,'Archived',null);
    raise exception 'FAIL: archived destination';
  exception when insufficient_privilege then null;end;
  perform public.manage_finance('family',f,'restore',savings,null,null,gen_random_uuid());
  receipt:=public.post_manual_operation('family',f,'expense',gen_random_uuid(),now(),'15000',card::text,null,custom::text,'Ticket',null);
  perform public.manage_finance('family',f,'comment',receipt,'For travel',null,gen_random_uuid());
  if (select sum(balance::numeric) from public.finance_balances where family_id=f and kind='asset')<>85000
     or (select sum(balance::numeric) from public.finance_balances where family_id=f and kind='expense')<>15000
     or not exists(select 1 from public.find_finance_entries('family',f,'travel',card) where id=receipt and category_name='Rail')
    then raise exception 'FAIL: expense category/comment';end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
  if exists(select 1 from public.find_finance_entries('family',f,null,null))
    or exists(select 1 from public.finance_comments where transaction_id=receipt)
    then raise exception 'FAIL: another family read comments';end if;
  begin
    perform public.manage_finance('family',current_setting('test.fin_family')::uuid,'comment',receipt,'Not mine',null,gen_random_uuid());
    raise exception 'FAIL: another family commented';
  exception when insufficient_privilege then null;end;
end $$;
reset role;
select 'PASS: accounts, transfers, categories, history, comments, overdraft and isolation';
