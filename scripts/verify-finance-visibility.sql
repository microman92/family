-- Snapshot the expected visibility using the original permission function as an independent oracle.
reset role;
do $$
declare
 t text; person uuid; expected uuid[]; actual uuid[];
begin
 foreach person in array array[current_setting('test.fin_admin')::uuid,current_setting('test.fin_member')::uuid,
   current_setting('test.fin_child')::uuid,current_setting('test.fin_other')::uuid] loop
   perform set_config('request.jwt.claim.sub',person::text,true);
   foreach t in array array['finance_accounts','finance_transactions','finance_categories','budgets'] loop
     execute format('select array_agg(id order by id) from public.%I where private.can_read_finance(visibility,family_id,owner_user_id)',t) into expected;
     set local role authenticated;
     execute format('select array_agg(id order by id) from public.%I',t) into actual;
     reset role;
     if expected is distinct from actual then raise exception 'Finance visibility mismatch in %',t; end if;
   end loop;
 end loop;
end $$;
select 'PASS: financial policies match the original access model for four users';
