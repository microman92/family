-- Temporary synthetic ledger on the isolated local stage. No real families are used.
begin;
set local statement_timeout='90s';
select gen_random_uuid() as actor,gen_random_uuid() as fam,gen_random_uuid() as cash,gen_random_uuid() as costs \gset
insert into auth.users(id,aud,role,raw_user_meta_data) values(:'actor','authenticated','authenticated','{"name":"Bench"}');
insert into public.families(id,name,created_by) values(:'fam','Benchmark',:'actor');
insert into public.family_members(family_id,user_id,role) values(:'fam',:'actor','admin');
insert into public.finance_accounts(id,visibility,family_id,name,kind,subtype) values
(:'cash','family',:'fam','Cash','asset','cash'),(:'costs','family',:'fam','Expense','expense','expense_nominal');
insert into public.finance_transactions(visibility,family_id,actor_user_id,type,request_id,occurred_at)
select 'family',:'fam',:'actor','expense',gen_random_uuid(),timestamptz '2026-10-01 10:00+00'+(n%100)*interval '1 day' from generate_series(1,3000) n;
insert into public.ledger_postings(transaction_id,account_id,amount_signed)
select t.id,p.id,p.amount from public.finance_transactions t cross join (values(:'cash'::uuid,-1000),(:'costs'::uuid,1000)) p(id,amount)
where family_id=:'fam';
update public.finance_transactions set status='posted' where family_id=:'fam';
set constraints all immediate;
analyze public.finance_transactions;
analyze public.ledger_postings;
set local role authenticated;
set local request.jwt.claim.sub=:'actor';
select set_config('test.bench',:'fam',true) as bench \gset
do $$
declare f uuid:=current_setting('test.bench')::uuid; res jsonb; start_at timestamptz; ms numeric[]; n integer;
begin
 foreach n in array array[0,30] loop
 ms:='{}';
 for i in 1..4 loop
 start_at:=clock_timestamp();
 res:=public.finance_report('family',f,'{"from":"2026-10-01","to":"2026-10-30"}',0,n);
 if res->>'count'<>'900' or res->>'expense'<>'900000' or jsonb_array_length(res->'entries')<>n then raise exception 'Wrong totals';end if;
 ms:=array_append(ms,round(extract(epoch from clock_timestamp()-start_at)*1000,1));
 end loop;
 raise notice 'page % (ms) %',n,ms;
 end loop;
end $$;
explain (analyze,buffers,summary) select sum(p.amount_signed) from public.finance_transactions t
join public.ledger_postings p on p.transaction_id=t.id join public.finance_accounts a on a.id=p.account_id
where t.family_id=:'fam' and t.occurred_at>='2026-10-01' and t.occurred_at<'2026-10-31' and a.kind='expense';
rollback;
