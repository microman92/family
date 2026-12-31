-- Evaluate membership and finance.read once per family per statement, not once per posting.
-- Keep the same predicates as private.can_read_finance, including the strict shape of a scope.
do $$
declare t text;
begin
 foreach t in array array['finance_accounts','finance_transactions','finance_categories','budgets'] loop
   execute format($policy$
     alter policy %I on public.%I using (
       (visibility='private' and family_id is null and owner_user_id=(select auth.uid()))
       or
       (visibility='family' and owner_user_id is null and family_id in (
         select m.family_id from public.family_members m
         where m.user_id=(select auth.uid()) and m.status='active'
           and private.can_read_finance('family',m.family_id,null)
       ))
     )
   $policy$,t||'_read',t);
 end loop;
end $$;
