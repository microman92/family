-- Local rollback fixture. Verify both sides, atomic allocations and purchase conversion.
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('test.fin_other'),true);
do $$
declare
  f uuid:=current_setting('test.fin_other_family')::uuid;
  key uuid:=gen_random_uuid(); tx uuid; d uuid; item uuid; ev uuid; cash uuid;
  cmd jsonb:='{"date":"2024-01-01","due":"2024-01-31","count":3,"direction":"payable","kind":"loan",
    "party":"Test","account":"cash","principal":"10000","interest":"900","fee":"60"}';
  pay jsonb; result jsonb; query jsonb:='{"source":"debt"}';
begin
  cash:=public.ensure_finance_accounts('family',f);
  tx:=public.record_debt('family',f,key,cmd);
  select id into strict d from public.debts where opening_tx=tx;
  if public.record_debt('family',f,key,cmd)<>tx or
    (select count(*) from public.debt_installments where debt_id=d)<>3 or
    not exists(select 1 from public.debt_installments where debt_id=d and due_on='2024-02-29') or
    public.finance_report('family',f,query,0,10)->>'income'<>'0'
    then raise exception 'FAIL: receipt, retry, leap day'; end if;
  pay:=jsonb_build_object('account','cash','date','2024-02-01','debt',d,'version',1,'principal','4000','interest','200','fee','20');
  key:=gen_random_uuid();
  tx:=public.record_debt('family',f,key,pay);
  if public.record_debt('family',f,key,pay)<>tx or
    (select count(*) from public.ledger_postings where transaction_id=tx)<>4 or
    (select count(*) from public.debt_payment_allocations where financial_tx_id=tx)<>2 or
    (select sum(amount_signed) from public.ledger_postings where transaction_id=tx)<>0 or
    public.debt_book('family',f,true)#>>'{contracts,0,balance}' is distinct from '6000'
    then raise exception 'FAIL: split or replay'; end if;
  begin
    perform public.record_debt('family',f,gen_random_uuid(),pay);
    raise exception 'FAIL: stale payment';
  exception when serialization_failure then null; end;
  begin
    perform public.record_debt('family',f,gen_random_uuid(),pay||'{"version":2,"principal":"6001"}');
    raise exception 'FAIL: excess principal';
  exception when invalid_parameter_value then null; end;
  perform public.record_debt('family',f,gen_random_uuid(),pay||'{"version":2,"principal":"6000","interest":"700","fee":"40"}');
  result:=public.finance_report('family',f,query,0,10);
  if result->>'expense'<>'960' or result->>'cash_flow'<>'-960' or result->>'count'<>'3'
    or exists(select 1 from public.debt_installments where debt_id=d and principal_left+interest_left+fee_left<>0)
    then raise exception 'FAIL: early settlement or duplicated costs'; end if;

  tx:=public.record_debt('family',f,gen_random_uuid(),cmd||'{"direction":"receivable","interest":"0","fee":"0"}');
  select id into strict d from public.debts where opening_tx=tx;
  perform public.record_debt('family',f,gen_random_uuid(),pay||jsonb_build_object('debt',d,'principal','10000','interest','0','fee','0'));
  if public.finance_report('family',f,query,0,10)->>'cash_flow'<>'-960'
    then raise exception 'FAIL: loan issued/returned'; end if;

  insert into public.shopping_items(visibility,family_id,title,planned_qty,unit) values('family',f,'Credit',1,'kg') returning id into item;
  tx:=public.post_purchase_operation('family',f,gen_random_uuid(),'purchase',now(),item,1,null,'1','10000','payable');
  select id into strict ev from public.purchase_events where financial_tx_id=tx;
  cmd:=cmd||jsonb_build_object('date',public.debt_book('family',f)->>'today','due','2035-01-01','purchase',ev,'kind','purchase','interest','0','fee','0');
  tx:=public.record_debt('family',f,gen_random_uuid(),cmd);
  select id into strict d from public.debts where opening_tx=tx;
  begin
    perform public.record_debt('family',f,gen_random_uuid(),cmd);
    raise exception 'FAIL: purchase linked twice';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.post_purchase_operation('family',f,gen_random_uuid(),'settle',now(),source_event=>ev,payment=>cash::text);
    raise exception 'FAIL: double settlement';
  exception when invalid_parameter_value then
    if sqlerrm<>'Purchase financed' then raise; end if;
  end;
  perform public.record_debt('family',f,gen_random_uuid(),pay||jsonb_build_object('date',cmd->>'date','debt',d,'principal','10000','interest','0','fee','0'));
  if public.finance_report('family',f,query,0,10)->>'expense'<>'960'
    or public.finance_report('family',f,'{}',0,10)->>'expense'<>'30960'
    then raise exception 'FAIL: duplicate financed expense'; end if;
  result:=public.finance_report('family',f,query,0,1);
  perform public.record_debt('family',f,gen_random_uuid(),(cmd-'purchase')||'{"kind":"installment"}');
  if public.finance_report('family',f,query,0,1)->>'cash_flow'<>result->>'cash_flow'
    then raise exception 'FAIL: installment credited as cash'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_admin'),true);
  if exists(select 1 from public.debts) or exists(select 1 from public.debt_schedule)
    or exists(select 1 from public.debt_payment_allocations) then raise exception 'FAIL: foreign debt'; end if;
  cmd:=cmd-'purchase'||'{"kind":"balance"}';
  perform public.record_debt('private',auth.uid(),gen_random_uuid(),cmd);
  f:=current_setting('test.fin_family')::uuid;
  perform public.record_debt('family',f,gen_random_uuid(),cmd);
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_member'),true);
  if (select count(*) from public.debts)<>1 or exists(select 1 from public.debts where visibility='private')
    then raise exception 'FAIL: member privacy'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('test.fin_child'),true);
  if exists(select 1 from public.debt_installments) or exists(select 1 from public.debts)
    then raise exception 'FAIL: child read'; end if;
  begin
    perform public.record_debt('family',f,gen_random_uuid(),cmd);
    raise exception 'FAIL: child write';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: debt posting, installments, partial payment, replay, purchase, closure and RLS';
