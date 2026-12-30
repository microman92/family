-- Run after verify-finance-expense.sql, in the same rolled-back transaction.
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
do $$
declare
  fam uuid:=current_setting('test.fin_family')::uuid;
  cash uuid:=current_setting('test.cash')::uuid;
  personal uuid:=current_setting('test.private_cash')::uuid;
  product uuid; personal_product uuid; req uuid:=gen_random_uuid(); tx uuid; first_event uuid; debt uuid;
  original_count bigint; denied text; result uuid;
begin
  insert into public.shopping_items(visibility,family_id,title,planned_qty,unit)
    values('family',fam,'Coffee',2,'kg') returning id into product;
  insert into public.shopping_items(visibility,owner_user_id,title)
    values('private',auth.uid(),'Personal') returning id into personal_product;
  perform public.post_purchase_operation('private',null,gen_random_uuid(),'opening',now(),amount_uzs=>'9007199254740993');
  if (select balance from public.finance_balances where id=personal)<>'9007199254740993'
    then raise exception 'FAIL: precision loss'; end if;
  perform public.post_purchase_operation('private',null,gen_random_uuid(),'purchase',now(),personal_product,1,null,'1','1');
  if (select balance from public.finance_balances where id=personal)<>'9007199254740992'
    then raise exception 'FAIL: private payment'; end if;
  begin
    perform public.post_purchase_operation('family',fam,req,'purchase',now(),product,1,null,'1','15000',personal::text);
    raise exception 'FAIL: mixed account';
  exception when insufficient_privilege then null; end;
  tx:=public.post_purchase_operation('family',fam,req,'purchase',now(),product,1,null,'0.750','15000');
  if public.post_purchase_operation('family',fam,req,'purchase',now(),product,1,null,'0.750','15000')<>tx
    then raise exception 'FAIL: request replay'; end if;
  select id into strict first_event from public.purchase_events where financial_tx_id=tx;
  if (select remaining_qty from public.shopping_items where id=product)<>1.25
    or (select balance from public.finance_balances where id=cash)<>'55000'
    or (select count(*) from public.ledger_postings where transaction_id=tx)<>2
    then raise exception 'FAIL: partial purchase'; end if;
  begin
    perform public.post_purchase_operation('family',fam,req,'purchase',now(),product,1,null,'0.750','15001');
    raise exception 'FAIL: changed request';
  exception when invalid_parameter_value then null; end;
  begin
    update public.shopping_items set purchased_qty=0,version=version+1 where id=product;
    raise exception 'FAIL: forged progress';
  exception when check_violation then null; end;
  begin
    perform public.post_purchase_operation('family',fam,gen_random_uuid(),'purchase',now(),product,1,null,'1','1000');
    raise exception 'FAIL: stale version';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.post_purchase_operation('family',fam,gen_random_uuid(),'purchase',now(),product,2,null,'1.251','1000');
    raise exception 'FAIL: overpurchase';
  exception when invalid_parameter_value then null; end;
  select count(*) into original_count from public.finance_transactions;
  begin
    perform public.post_purchase_operation('family',fam,gen_random_uuid(),'correct',now(),source_event=>first_event,quantity=>'1',amount_uzs=>'80000');
    raise exception 'FAIL: negative balance';
  exception when invalid_parameter_value then null; end;
  if (select count(*) from public.finance_transactions)<>original_count or
    (select balance from public.finance_balances where id=cash)<>'55000' or
    (select reversed from public.finance_activity where id=tx)
    then raise exception 'FAIL: partial rollback'; end if;
  result:=public.post_purchase_operation('family',fam,gen_random_uuid(),'correct',now(),source_event=>first_event,quantity=>'1',amount_uzs=>'20000');
  if not (select reversed from public.finance_activity where id=tx) or
    (select remaining_qty from public.shopping_items where id=product)<>1 or
    (select balance from public.finance_balances where id=cash)<>'50000'
    then raise exception 'FAIL: correction'; end if;
  tx:=public.post_purchase_operation('family',fam,gen_random_uuid(),'purchase',now(),product,3,null,'1','12000','payable');
  select id into strict debt from public.purchase_events where financial_tx_id=tx;
  if (select remaining_qty from public.shopping_items where id=product)<>0 or
    (select balance from public.finance_balances where id=cash)<>'50000' or
    (select balance from public.finance_balances where family_id=fam and subtype='payable')<>'12000'
    then raise exception 'FAIL: deferred purchase'; end if;
  perform public.post_purchase_operation('family',fam,gen_random_uuid(),'settle',now(),source_event=>debt);
  if (select balance from public.finance_balances where id=cash)<>'38000' or
    (select balance from public.finance_balances where family_id=fam and subtype='payable')<>'0' or
    (select sum(case when kind='purchase' then actual_total else -actual_total end)
      from public.purchase_events where shopping_item_id=product and kind<>'settlement')<>32000 or
    (select sum(p.amount_signed) from public.ledger_postings p join public.purchase_events e on e.financial_tx_id=p.transaction_id
      join public.finance_accounts a on a.id=p.account_id where e.shopping_item_id=product and a.kind='expense')<>32000
    then raise exception 'FAIL: settlement counted twice'; end if;
  begin
    perform public.post_purchase_operation('family',fam,gen_random_uuid(),'settle',now(),source_event=>debt);
    raise exception 'FAIL: repeat settlement';
  exception when invalid_parameter_value then null; end;
  perform public.post_purchase_operation('family',fam,gen_random_uuid(),'return',now(),source_event=>debt);
  if (select balance from public.finance_balances where id=cash)<>'50000' or
    (select remaining_qty from public.shopping_items where id=product)<>1 then raise exception 'FAIL: return after settlement'; end if;
  begin
    perform public.post_purchase_operation('family',fam,gen_random_uuid(),'return',now(),source_event=>debt);
    raise exception 'FAIL: repeat return';
  exception when invalid_parameter_value then null; end;
  begin
    delete from public.purchase_events where id=debt;
    raise exception 'FAIL: direct change';
  exception when insufficient_privilege then null; end;
  foreach denied in array array['test.fin_member','test.fin_child','test.fin_other'] loop
    perform set_config('request.jwt.claim.sub',current_setting(denied),true);
    if exists(select 1 from public.finance_activity where family_id=fam or owner_user_id=current_setting('test.fin_admin')::uuid)
      or exists(select 1 from public.purchase_events where shopping_item_id in(product,personal_product))
      then raise exception 'FAIL: unauthorized event read'; end if;
    begin
      perform public.post_purchase_operation('family',fam,gen_random_uuid(),'purchase',now(),product,5,null,'1','1000');
      raise exception 'FAIL: unauthorized checkout';
    exception when insufficient_privilege then null; end;
  end loop;
end; $$;
reset role;
set constraints all immediate;
select 'PASS: purchase quantity, money, retries, correction, debt, settlement, return and RLS';
