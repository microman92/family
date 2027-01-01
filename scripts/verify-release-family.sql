-- One family, one month. Run in a disposable transaction, with no external dispatch.
do $$
declare
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
 cash uuid; card uuid; milk uuid; key uuid; tx uuid; d uuid; g uuid; bill uuid; job jsonb; occurrence uuid;
 day0 date:=(now() at time zone 'Asia/Tashkent')::date; period text:=to_char(day0,'YYYY-MM');
 command jsonb; r jsonb; birthday uuid; nov date:=make_date(extract(year from day0)::int+1,11,15);
begin
 insert into auth.users(id,aud,role,raw_user_meta_data) select id,'authenticated','authenticated','{}' from unnest(array[a,b,c]) id;
 insert into public.families(id,name,created_by) values(f,'Release drill',a);
 insert into public.family_members(family_id,user_id,role) values(f,a,'admin'),(f,b,'member'),(f,c,'child');
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',a::text,true);
 cash:=public.ensure_finance_accounts('family',f);
 card:=public.manage_finance('family',f,'account',null,'Card','card',gen_random_uuid());
 perform public.post_manual_operation('family',f,'income',gen_random_uuid(),now(),'1000000',cash::text,null,'salary','Salary',null);
 perform public.post_manual_operation('family',f,'transfer',gen_random_uuid(),now(),'100000',cash::text,card,null,'Transfer',null);
 perform public.set_budget('family',f,period,'food','50000',0);
 insert into public.shopping_items(visibility,family_id,preset_id,title,planned_qty,unit,planned_unit_price,due_date)
 values('family',f,'food','Milk',2,'l',14000,day0) returning id into milk;
 perform set_config('request.jwt.claim.sub',b::text,true);
 if (select planned_qty*planned_unit_price from public.shopping_items where id=milk) is distinct from 28000 then raise exception 'plan';end if;
 key:=gen_random_uuid();
 tx:=public.post_purchase_operation('family',f,key,'purchase',now(),milk,1,null,'1','30000');
 if public.post_purchase_operation('family',f,key,'purchase',now(),milk,1,null,'1','30000') is distinct from tx
 or (select remaining_qty from public.shopping_items where id=milk) is distinct from 1 then raise exception 'partial purchase';end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.post_manual_operation('family',f,'expense',gen_random_uuid(),now(),'10000',cash::text,null,'food','Food',null);
 if public.monthly_budgets('family',f,period,true)#>>'{limits,0,spent}' is distinct from '40000' then raise exception 'food budget';end if;
 tx:=public.record_debt('family',f,gen_random_uuid(),jsonb_build_object('date',day0,'due',day0+30,'count',1,'direction','payable','kind','loan','party','Example','account','cash','principal','500000','interest','5000','fee','0'));
 select id into strict d from public.debts where opening_tx=tx;
 perform public.record_debt('family',f,gen_random_uuid(),jsonb_build_object('account','cash','date',day0,'debt',d,'version',1,'principal','100000','interest','5000','fee','0'));
 if public.debt_book('family',f,true)#>>'{contracts,0,balance}' is distinct from '400000' then raise exception 'principal';end if;
 g:=public.save_goal('family',f,gen_random_uuid(),jsonb_build_object('action','create','name','Trip','icon','trip','responsible',a,'target','300000','account','new'));
 perform public.save_goal('family',f,gen_random_uuid(),jsonb_build_object('action','contribute','goal',g,'account',cash,'amount','200000','version',1));
 if (select saved from public.goal_overview where id=g) is distinct from '200000' then raise exception 'goal';end if;
 bill:=public.record_bill('family',f,gen_random_uuid(),jsonb_build_object('action','create','title','Internet','category','utilities','amount','20000','account',card,'responsible',a,'rule','FREQ=MONTHLY','start',day0,'reminder',1));
 set local role service_role;
 job:=public.claim_bill_jobs(bill)->0;
 perform public.finish_bill_job(bill,(job->>'lease')::uuid,day0+20,array[day0]);
 set local role authenticated;
 select id into strict occurrence from public.bill_agenda where bill_id=bill and due=day0;
 if public.finance_report('family',f,'{}',0,1)->>'expense' is distinct from '45000' then raise exception 'before payment'; end if;
 command:=jsonb_build_object('action','pay','bill',bill,'occurrence',occurrence,'amount','20000','version',1);
 key:=gen_random_uuid();
 tx:=public.record_bill('family',f,key,command);
 if public.record_bill('family',f,key,command) is distinct from tx then raise exception 'bill replay'; end if;
 r:=public.finance_report('family',f,'{}',0,1);
 if r->>'income' is distinct from '1000000' or r->>'expense' is distinct from '65000'
 or (select sum(balance::numeric) from public.finance_balances where family_id=f and kind='asset') is distinct from 1335000
 then raise exception 'report mismatch'; end if;
 birthday:=public.save_calendar(jsonb_build_object('action','save','family',f,'scope','family','kind','birthday','title','Test birthday','start','2000-11-15','timezone','Asia/Tashkent','rule','FREQ=YEARLY','people',jsonb_build_array(b),'reminders','["early","soon","today"]'::jsonb));
 if (select array_agg(scheduled_at at time zone 'Asia/Tashkent' order by scheduled_at) from public.birthday_schedule where event_id=birthday and occurs=nov)
 is distinct from array[nov-1+time '12:00',nov-1+time '22:00',nov+time '10:00'] then raise exception 'birthday'; end if;
 perform set_config('request.jwt.claim.sub',c::text,true);
 if exists(select from public.finance_transactions where family_id=f) then raise exception 'child access'; end if;
 reset role;
 update public.family_members set status='removed' where family_id=f and user_id=b;
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',b::text,true);
 if exists(select from public.finance_transactions where family_id=f) then raise exception 'removed access'; end if;
 perform set_config('request.jwt.claim.sub',a::text,true);
 if public.finance_report('family',f,'{}',0,1)->>'expense' is distinct from '65000' then raise exception 'history';end if;
 reset role;
end $$;
select 'PASS: release family, food 40000, expenses 65000, debt 400000, assets 1335000, birthday, removal';
