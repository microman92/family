-- Shared labels. A scoped category is created only when a preset is first used.
create table public.finance_category_presets (
  code text primary key, name text not null, type text not null check(type in ('income','expense'))
);
insert into public.finance_category_presets values
 ('salary','Зарплата','income'),('freelance','Подработка','income'),('gifts','Подарки','income'),
 ('other_income','Другие доходы','income'),('food','Продукты','expense'),('transport','Транспорт','expense'),
 ('utilities','Коммунальные услуги','expense'),('leisure','Развлечения','expense'),('other_expense','Другие расходы','expense');
alter table public.finance_category_presets enable row level security;
revoke all on public.finance_category_presets from public,anon,authenticated;
grant select on public.finance_category_presets to authenticated;
create policy finance_presets_read on public.finance_category_presets for select to authenticated using(true);
alter table public.finance_categories add column preset_code text references public.finance_category_presets(code);
create unique index finance_preset_scope on public.finance_categories(visibility,coalesce(family_id,owner_user_id),preset_code)
  where preset_code is not null;

create table public.finance_comments (
  id uuid primary key, transaction_id uuid not null references public.finance_transactions(id) on delete restrict,
  author_id uuid not null references auth.users(id) on delete restrict,
  body text not null check(char_length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index finance_comment_tx on public.finance_comments(transaction_id,created_at);
create index finance_comment_author on public.finance_comments(author_id);
alter table public.finance_comments enable row level security;
revoke all on public.finance_comments from public,anon,authenticated,service_role;
grant select on public.finance_comments to authenticated;
create policy finance_comment_read on public.finance_comments for select to authenticated
  using(exists(select 1 from public.finance_transactions t where t.id=transaction_id and t.status='posted'));
create trigger comment_immutable before update or delete on public.finance_comments
  for each row execute function private.prevent_financial_audit_change();

-- Consistent membership check and scope lock across account maintenance, purchases and transfers.
create function private.prepare_finance_scope(v text,fam uuid)
returns uuid language plpgsql set search_path='' as $$
begin
  if auth.uid() is null or v is null or v not in ('family','private') or (v='family')<>(fam is not null)
    then raise exception 'Access denied' using errcode='42501'; end if;
  if fam is not null then
    perform 1 from public.family_members where family_id=fam and user_id=auth.uid()
      and status='active' and role in ('admin','member') for share;
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
  end if;
  return private.ensure_finance_accounts(v,fam);
end; $$;
revoke all on function private.prepare_finance_scope(text,uuid) from public,anon,authenticated,service_role;

create function private.manage_finance(
  v text,fam uuid,action_name text,object_id uuid,field_value text,kind_name text,request_key uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid:=case when v='private' then auth.uid() end;
  account public.finance_accounts; nominal uuid; label text:=btrim(field_value);
begin
  perform private.prepare_finance_scope(v,fam);
  if request_key is null then raise exception 'Invalid request' using errcode='22023'; end if;
  if action_name='comment' then
    if not exists(select 1 from public.finance_transactions t where t.id=object_id and t.status='posted'
      and private.same_scope(v,fam,owner_id,t.visibility,t.family_id,t.owner_user_id))
      then raise exception 'Access denied' using errcode='42501'; end if;
    insert into public.finance_comments(id,transaction_id,author_id,body) values(request_key,object_id,auth.uid(),label);
    return request_key;
  end if;
  if action_name in ('archive','restore') then
    select * into account from public.finance_accounts a where a.id=object_id and not a.is_system and a.kind='asset'
      and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id) for update;
    if not found then raise exception 'Access denied' using errcode='42501'; end if;
    if action_name='archive' and exists(
      select 1 from public.ledger_postings p join public.finance_transactions t on t.id=p.transaction_id
      where p.account_id=account.id group by p.account_id
      having sum(p.amount_signed)<>0 or bool_or(t.status<>'posted')
    ) then raise exception 'Account not empty' using errcode='22023'; end if;
    update public.finance_accounts set archived_at=case when action_name='archive' then now() end where id=account.id;
    return account.id;
  end if;
  if label is null or char_length(label) not between 1 and 64 or label ~ '[[:cntrl:]]'
    then raise exception 'Invalid name' using errcode='22023'; end if;
  if action_name='account' and kind_name in ('card','savings','wallet') then
    if exists(select 1 from public.finance_accounts a where a.kind='asset' and lower(a.name)=lower(label)
      and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id))
      then raise exception 'Duplicate name' using errcode='22023'; end if;
    insert into public.finance_accounts(id,visibility,family_id,owner_user_id,name,kind,subtype)
      values(request_key,v,fam,owner_id,label,'asset',kind_name);
  elsif action_name='category' and kind_name in ('income','expense') then
    if exists(select 1 from public.finance_categories c where c.type=kind_name and lower(c.name)=lower(label)
      and private.same_scope(v,fam,owner_id,c.visibility,c.family_id,c.owner_user_id))
      or exists(select 1 from public.finance_category_presets where type=kind_name and lower(name)=lower(label))
      then raise exception 'Duplicate name' using errcode='22023'; end if;
    select a.id into strict nominal from public.finance_accounts a where a.is_system and a.subtype=kind_name||'_nominal'
      and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id);
    insert into public.finance_categories(id,visibility,family_id,owner_user_id,name,type,nominal_account_id)
      values(request_key,v,fam,owner_id,label,kind_name,nominal);
  else raise exception 'Invalid operation' using errcode='22023'; end if;
  return request_key;
end; $$;
create function public.manage_finance(v text,fam uuid,action_name text,object_id uuid,field_value text,kind_name text,request_key uuid)
returns uuid language sql security invoker set search_path='' as $$
  select private.manage_finance(v,fam,action_name,object_id,field_value,kind_name,request_key);
$$;
revoke all on function private.manage_finance(text,uuid,text,uuid,text,text,uuid),
  public.manage_finance(text,uuid,text,uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function private.manage_finance(text,uuid,text,uuid,text,text,uuid),
  public.manage_finance(text,uuid,text,uuid,text,text,uuid) to authenticated;

-- This also protects historic refunds to an account archived after the original purchase.
create function private.reject_archived_posting() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from public.finance_accounts where id=new.account_id and archived_at is not null)
    then raise exception 'Account archived' using errcode='22023'; end if;
  return new;
end; $$;
revoke all on function private.reject_archived_posting() from public,anon,authenticated;
create trigger ledger_active_account before insert or update on public.ledger_postings
  for each row execute function private.reject_archived_posting();

create function private.post_manual_operation(
  v text,fam uuid,op text,request_key uuid,happened_at timestamptz,amount_uzs text,
  account_ref text,destination uuid,category_ref text,label text,comment_body text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); owner_id uuid:=case when v='private' then auth.uid() end;
  cash uuid; src uuid; debit uuid; credit uuid; nominal uuid; category uuid;
  preset public.finance_category_presets; total bigint; tx uuid; args jsonb; prior private.purchase_commands;
begin
  if op is null or op not in ('income','expense','transfer') or request_key is null
    or happened_at is null or not isfinite(happened_at) or happened_at>now()+interval '5 minutes'
    or amount_uzs is null or amount_uzs !~ '^[1-9][0-9]{0,18}$'
    or label is null or char_length(btrim(label)) not between 1 and 160
    or char_length(comment_body)>500 or char_length(account_ref)>40 or char_length(category_ref)>64
    then raise exception 'Invalid operation' using errcode='22023'; end if;
  total:=amount_uzs::bigint;
  cash:=private.prepare_finance_scope(v,fam);
  args:=jsonb_build_array('manual',op,extract(epoch from happened_at),total,account_ref,destination,category_ref,label,comment_body);
  select * into prior from private.purchase_commands c where c.visibility=v and c.scope_id=coalesce(fam,owner_id) and c.request_id=request_key;
  if found then
    if prior.actor_id<>actor or prior.payload<>args then raise exception 'Request changed' using errcode='22023'; end if;
    return prior.transaction_id;
  end if;
  select a.id into src from public.finance_accounts a where a.kind='asset' and a.archived_at is null
    and a.id::text=case when account_ref='cash' then cash::text else account_ref end
    and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id) for update;
  if src is null then raise exception 'Access denied' using errcode='42501'; end if;
  if op='transfer' then
    if destination is null or destination=src or category_ref is not null
      then raise exception 'Invalid destination' using errcode='22023'; end if;
    select a.id into debit from public.finance_accounts a where a.id=destination and a.kind='asset'
      and a.archived_at is null and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id) for update;
    if debit is null then raise exception 'Access denied' using errcode='42501'; end if;
    credit:=src;
  else
    if destination is not null or category_ref is null then raise exception 'Invalid category' using errcode='22023'; end if;
    select a.id into strict nominal from public.finance_accounts a where a.is_system and a.subtype=op||'_nominal'
      and a.archived_at is null and private.same_scope(v,fam,owner_id,a.visibility,a.family_id,a.owner_user_id);
    select * into preset from public.finance_category_presets where code=category_ref and type=op;
    if found then
      insert into public.finance_categories(visibility,family_id,owner_user_id,name,type,nominal_account_id,preset_code)
        values(v,fam,owner_id,preset.name,op,nominal,preset.code) on conflict do nothing;
    end if;
    select c.id,c.nominal_account_id into category,nominal from public.finance_categories c
      where c.type=op and c.archived_at is null and coalesce(c.preset_code,c.id::text)=category_ref
        and private.same_scope(v,fam,owner_id,c.visibility,c.family_id,c.owner_user_id);
    if category is null or nominal is null then raise exception 'Invalid category' using errcode='22023'; end if;
    debit:=case when op='income' then src else nominal end;
    credit:=case when op='income' then nominal else src end;
  end if;
  if op<>'income' and total>(select coalesce(sum(p.amount_signed),0) from public.ledger_postings p
    join public.finance_transactions t on t.id=p.transaction_id where p.account_id=src and t.status='posted')
    then raise exception 'Insufficient funds' using errcode='22023'; end if;
  insert into public.finance_transactions(visibility,family_id,owner_user_id,actor_user_id,type,category_id,request_id,occurred_at,description)
    values(v,fam,owner_id,actor,op,category,request_key,happened_at,btrim(label)) returning id into tx;
  insert into public.ledger_postings(transaction_id,account_id,amount_signed)
    values(tx,debit,total),(tx,credit,-total);
  insert into public.financial_audit(transaction_id,actor_user_id,action) values(tx,actor,op);
  if nullif(btrim(comment_body),'') is not null then
    insert into public.finance_comments(id,transaction_id,author_id,body) values(gen_random_uuid(),tx,actor,btrim(comment_body));
  end if;
  update public.finance_transactions set status='posted' where id=tx;
  insert into private.purchase_commands values(v,coalesce(fam,owner_id),request_key,actor,args,tx);
  return tx;
end; $$;
create function public.post_manual_operation(v text,fam uuid,op text,request_key uuid,happened_at timestamptz,
  amount_uzs text,account_ref text,destination uuid,category_ref text,label text,comment_body text)
returns uuid language sql security invoker set search_path='' as $$
  select private.post_manual_operation(v,fam,op,request_key,happened_at,amount_uzs,account_ref,destination,category_ref,label,comment_body);
$$;
revoke all on function private.post_manual_operation(text,uuid,text,uuid,timestamptz,text,text,uuid,text,text,text),
  public.post_manual_operation(text,uuid,text,uuid,timestamptz,text,text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function private.post_manual_operation(text,uuid,text,uuid,timestamptz,text,text,uuid,text,text,text),
  public.post_manual_operation(text,uuid,text,uuid,timestamptz,text,text,uuid,text,text,text) to authenticated;

-- Expose both legs for account history. Only allow fixed fields from posted facts.
create view public.finance_journal with(security_invoker=true) as
select f.*, t.actor_user_id, case when e.id is null then 'manual' else 'shopping' end as source,
  e.shopping_item_id,coalesce(c.preset_code,c.id::text) as category_ref,c.name as category_name,
  dst.id as destination_id,dst.name as destination_name,
  coalesce(notes.comments,'[]'::jsonb) as comments,
  concat_ws(' ',f.description,f.account,dst.name,c.name,notes.words) as search_text
from public.finance_activity f join public.finance_transactions t on t.id=f.id
left join public.purchase_events e on e.financial_tx_id=f.id
left join public.finance_categories c on c.id=t.category_id
left join lateral (
  select a.id,a.name from public.ledger_postings p join public.finance_accounts a on a.id=p.account_id
  where p.transaction_id=f.id and p.amount_signed>0 and a.kind='asset' and t.type='transfer' limit 1
) dst on true
left join lateral (
  select jsonb_agg(jsonb_build_object('body',n.body,'author',n.author_id,'at',n.created_at) order by n.created_at,n.id) as comments,
    string_agg(n.body,' ') as words from public.finance_comments n where n.transaction_id=f.id
) notes on true;
revoke all on public.finance_journal from public,anon,authenticated;
grant select on public.finance_journal to authenticated;
create function public.find_finance_entries(
  scope_name text,scope_id uuid,query_text text default null,filter_account uuid default null
) returns setof public.finance_journal language sql stable security invoker set search_path='' as $$
  select j.* from public.finance_journal j
  where j.visibility=scope_name and coalesce(j.family_id,j.owner_user_id)=scope_id
    and (filter_account is null or j.account_id=filter_account or j.destination_id=filter_account)
    and (query_text is null or strpos(lower(j.search_text),lower(query_text))>0);
$$;
revoke all on function public.find_finance_entries(text,uuid,text,uuid) from public,anon;
grant execute on function public.find_finance_entries(text,uuid,text,uuid) to authenticated;
