-- An outdated UI version is a permanent conflict, not a retryable serialization failure.
-- Preserve the existing signatures, grants, ownership and implementation of each RPC.
do $migration$
declare
  fn regprocedure;
  original text;
  amended text;
begin
  foreach fn in array array[
    'private.set_budget(text,uuid,text,text,text,integer)'::regprocedure,
    'private.pay_debt(text,uuid,uuid,uuid,jsonb,date,timestamptz,uuid)'::regprocedure,
    'private.save_goal(text,uuid,uuid,jsonb)'::regprocedure,
    'private.record_bill(text,uuid,uuid,jsonb)'::regprocedure,
    'private.save_calendar(jsonb)'::regprocedure,
    'private.task_command(jsonb)'::regprocedure
  ] loop
    original := pg_get_functiondef(fn);
    amended := replace(original, 'using errcode=''40001''', 'using errcode=''PT409''');
    if original = amended then
      raise exception 'Missing expected version check in %', fn;
    end if;
    execute amended;
  end loop;
end
$migration$;
