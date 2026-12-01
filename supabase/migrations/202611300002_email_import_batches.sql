begin;

create table public.email_import_batches (
  id uuid primary key,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create table public.email_import_batch_invoices (
  batch_id uuid not null references public.email_import_batches(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  primary key(batch_id,invoice_id)
);
create index email_import_batches_created_idx on public.email_import_batches(created_at desc,id);
create index email_import_batch_invoice_idx on public.email_import_batch_invoices(invoice_id);
alter table public.email_import_batches enable row level security;
alter table public.email_import_batch_invoices enable row level security;
revoke all on public.email_import_batches,public.email_import_batch_invoices from anon,authenticated;

-- Keep invoice creation and provenance in the same transaction. Manual creation
-- continues to use the existing RPC; only email imports pass batch identifiers.
create or replace function public.create_invoice_in_email_batches(
  p_batch_ids uuid[],p_invoice_number text,p_supplier text,p_roll_quantity integer,
  p_system_type text,p_document_share_date date,p_shipment_type text,
  p_vehicle_number text default null,p_received_date date default null,p_remark text default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid; batch uuid; owner_id uuid; invoice uuid;
begin
  select id into actor from public.profiles where id=auth.uid() and is_active and role in ('ADMIN','USER') for share;
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  if coalesce(cardinality(p_batch_ids),0) not between 1 and 5000 or array_position(p_batch_ids,null) is not null then
    raise exception 'Invalid import batches' using errcode='22023';
  end if;
  for batch in select distinct b from unnest(p_batch_ids) b order by b loop
    insert into public.email_import_batches(id,created_by) values(batch,actor) on conflict(id) do nothing;
    select created_by into owner_id from public.email_import_batches where id=batch for update;
    if owner_id<>actor then raise exception 'Import batch belongs to another user' using errcode='42501'; end if;
  end loop;
  perform public.create_invoice_with_remark(
    p_invoice_number=>p_invoice_number,p_supplier=>p_supplier,p_roll_quantity=>p_roll_quantity,
    p_system_type=>p_system_type,p_document_share_date=>p_document_share_date,
    p_shipment_type=>p_shipment_type,p_vehicle_number=>p_vehicle_number,
    p_received_date=>p_received_date,p_remark=>p_remark);
  select id into strict invoice from public.invoices where lower(btrim(invoice_number))=lower(btrim(p_invoice_number));
  insert into public.email_import_batch_invoices(batch_id,invoice_id)
    select distinct b,invoice from unnest(p_batch_ids) b;
  return invoice;
end;
$$;

create or replace function public.list_email_import_batches(p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cards jsonb;
begin
  perform 1 from public.profiles where id=auth.uid() and is_active and role in ('ADMIN','USER');
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  if p_offset is null or p_offset<0 then raise exception 'Invalid page' using errcode='22023'; end if;
  select coalesce(jsonb_agg(card order by created_at desc,id),'[]'::jsonb) into cards from (
    select b.id,b.created_at,jsonb_build_object('id',b.id,'created_at',b.created_at,'created_by',p.full_name,
      'count',(select count(*) from public.email_import_batch_invoices m where m.batch_id=b.id),
      'invoices',coalesce((select jsonb_agg(to_jsonb(i) order by i.invoice_number,i.id) from (
        select inv.id,inv.invoice_number,inv.supplier,inv.system_type,inv.roll_quantity,inv.status,
          coalesce((select jsonb_object_agg(s.system_name,s.assigned_user_name) from public.pre_grn_stages s where s.invoice_id=inv.id),'{}'::jsonb)
            ||coalesce((select jsonb_build_object('ASN',a.assigned_user_name) from public.asn_updates a where a.invoice_id=inv.id),'{}'::jsonb) users
        from public.email_import_batch_invoices m join public.invoices inv on inv.id=m.invoice_id
        where m.batch_id=b.id order by inv.invoice_number,inv.id limit 5
      ) i),'[]'::jsonb)) card
    from public.email_import_batches b join public.profiles p on p.id=b.created_by
    where exists(select 1 from public.email_import_batch_invoices m where m.batch_id=b.id)
    order by b.created_at desc,b.id offset p_offset limit 12
  ) page;
  return jsonb_build_object('cards',cards,'total',(select count(*) from public.email_import_batches b
    where exists(select 1 from public.email_import_batch_invoices m where m.batch_id=b.id)));
end;
$$;

create or replace function public.read_email_import_batch(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.profiles where id=auth.uid() and is_active and role in ('ADMIN','USER');
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  perform 1 from public.email_import_batches where id=p_batch_id;
  if not found then raise exception 'Batch not found' using errcode='P0002'; end if;
  return jsonb_build_object('invoices',coalesce((select jsonb_agg(jsonb_build_object(
    'id',i.id,'invoice_number',i.invoice_number,'supplier',i.supplier,'system_type',i.system_type,
    'roll_quantity',i.roll_quantity,'status',i.status,'version',i.version,
    'users',coalesce((select jsonb_object_agg(s.system_name,s.assigned_user_name) from public.pre_grn_stages s where s.invoice_id=i.id),'{}'::jsonb)
      ||coalesce((select jsonb_build_object('ASN',a.assigned_user_name) from public.asn_updates a where a.invoice_id=i.id),'{}'::jsonb)
  ) order by i.invoice_number,i.id) from public.email_import_batch_invoices m join public.invoices i on i.id=m.invoice_id
    where m.batch_id=p_batch_id),'[]'::jsonb),
  'names',coalesce((select jsonb_agg(full_name order by full_name) from public.profiles where is_active),'[]'::jsonb));
end;
$$;

-- Lock the batch before its invoices, as the import wrapper does. A batch that
-- gained/lost records or changed after preview must be reviewed again.
create or replace function public.assign_email_import_batch(p_batch_id uuid,p_users jsonb,p_expected jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare inv record; field record; result jsonb; current_version integer; changed integer:=0; did_change boolean;
begin
  perform 1 from public.profiles where id=auth.uid() and is_active and role in ('ADMIN','USER') for share;
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  perform 1 from public.email_import_batches where id=p_batch_id for update;
  if not found then raise exception 'Batch not found' using errcode='P0002'; end if;
  if jsonb_typeof(p_users) is distinct from 'object' or p_users='{}'::jsonb
    or jsonb_typeof(p_expected) is distinct from 'array' then
    raise exception 'Invalid batch assignment' using errcode='22023'; end if;
  if jsonb_array_length(p_expected) not between 1 and 5000 then raise exception 'Invalid batch size' using errcode='22023'; end if;
  if (select count(*) from public.email_import_batch_invoices where batch_id=p_batch_id)<>jsonb_array_length(p_expected)
    or exists(select 1 from jsonb_array_elements(p_expected) e group by e->>'id' having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_expected) e where not exists(
      select 1 from public.email_import_batch_invoices m where m.batch_id=p_batch_id and m.invoice_id=(e->>'id')::uuid)) then
    raise exception 'Batch membership changed. Review again.' using errcode='40001'; end if;
  for field in select key,value from jsonb_each_text(p_users) order by key loop
    if field.key not in ('AX','D365','ASN') or field.value is null or length(btrim(field.value)) not between 1 and 150 then
      raise exception 'Invalid assignment field' using errcode='22023'; end if;
    perform 1 from public.profiles where is_active and full_name=field.value for share;
    if not found or (select count(*) from public.profiles where is_active and lower(btrim(full_name))=lower(btrim(field.value)))<>1 then
      raise exception 'Select a unique active user' using errcode='22023'; end if;
  end loop;
  for inv in select i.id,i.version,i.system_type from public.invoices i
    join public.email_import_batch_invoices m on m.invoice_id=i.id where m.batch_id=p_batch_id
    order by i.id for update of i loop
    if inv.version is distinct from (select (e->>'version')::integer from jsonb_array_elements(p_expected) e where (e->>'id')::uuid=inv.id) then
      raise exception 'Invoice changed. Review again.' using errcode='40001'; end if;
    current_version:=inv.version; did_change:=false;
    for field in select key,value from jsonb_each_text(p_users) order by key loop
      if field.key='ASN' or inv.system_type=field.key or inv.system_type='AX/D365' then
        result:=public.invoice_quick_assign_users(inv.id,field.key,field.value,current_version);
        did_change:=did_change or (result->>'version')::integer<>current_version;
        current_version:=(result->>'version')::integer;
      end if;
    end loop;
    if did_change then changed:=changed+1; end if;
  end loop;
  return changed;
end;
$$;

revoke all on function public.create_invoice_in_email_batches(uuid[],text,text,integer,text,date,text,text,date,text) from public,anon;
revoke all on function public.list_email_import_batches(integer) from public,anon;
revoke all on function public.read_email_import_batch(uuid) from public,anon;
revoke all on function public.assign_email_import_batch(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.create_invoice_in_email_batches(uuid[],text,text,integer,text,date,text,text,date,text) to authenticated;
grant execute on function public.list_email_import_batches(integer) to authenticated;
grant execute on function public.read_email_import_batch(uuid) to authenticated;
grant execute on function public.assign_email_import_batch(uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
