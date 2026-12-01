begin;

-- Narrow read API: exact invoice numbers only; never expose records to anon.
create or replace function public.preview_existing_invoice_updates(p_numbers jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.profiles where id=auth.uid() and is_active and role in ('ADMIN','USER');
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  if jsonb_typeof(p_numbers) is distinct from 'array' then
    raise exception 'Expected invoice numbers' using errcode='22023';
  end if;
  if jsonb_array_length(p_numbers) not between 1 and 100 or exists (
    select 1 from jsonb_array_elements(p_numbers) n
    where jsonb_typeof(n) <> 'string' or length(btrim(n #>> '{}')) not between 1 and 100
  ) then raise exception 'Invalid invoice numbers' using errcode='22023'; end if;
  return jsonb_build_object(
    'invoices', coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'invoice_number',i.invoice_number,'supplier',i.supplier,'version',i.version,
      'values',jsonb_build_object('ROLL',i.roll_quantity::text)
        || coalesce((select jsonb_object_agg(s.system_name,s.assigned_user_name)
            from public.pre_grn_stages s where s.invoice_id=i.id),'{}'::jsonb)
        || coalesce((select jsonb_build_object('ASN',a.assigned_user_name)
            from public.asn_updates a where a.invoice_id=i.id),'{}'::jsonb)
    )) from public.invoices i where lower(btrim(i.invoice_number)) in (
      select lower(btrim(n)) from jsonb_array_elements_text(p_numbers) n
    )), '[]'::jsonb),
    'names',coalesce((select jsonb_agg(full_name order by full_name)
      from public.profiles where is_active),'[]'::jsonb)
  );
end;
$$;

-- One transaction per reviewed batch: conflicts/invalid fields roll back all rows.
create or replace function public.apply_existing_invoice_updates(p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  actor public.profiles%rowtype;
  inv public.invoices%rowtype;
  item jsonb;
  changes jsonb;
  entry record;
  new_roll integer;
  result jsonb;
  count_saved integer := 0;
begin
  select * into actor from public.profiles
    where id=auth.uid() and is_active and role in ('ADMIN','USER') for share;
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Expected update rows' using errcode='22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'Update 1 to 100 invoices' using errcode='22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) j group by j->>'id' having count(*)>1) then
    raise exception 'Duplicate invoice' using errcode='22023';
  end if;
  -- Stable lock order avoids deadlocks between overlapping batches.
  for item in select value from jsonb_array_elements(p_items) order by value->>'id' loop
    select * into inv from public.invoices where id=(item->>'id')::uuid for update;
    if not found then raise exception 'Invoice no longer exists' using errcode='P0002'; end if;
    if (item->>'version')::integer is distinct from inv.version then
      raise exception 'Invoice changed. Preview the batch again.' using errcode='40001';
    end if;
    changes := item->'changes';
    if jsonb_typeof(changes) is distinct from 'object' or changes='{}'::jsonb then
      raise exception 'No changes supplied' using errcode='22023';
    end if;
    for entry in select key,value from jsonb_each(changes) order by key loop
      if entry.key not in ('ROLL','AX','D365','ASN') or jsonb_typeof(entry.value)<>'string'
        or length(btrim(entry.value #>> '{}'))=0 then
        raise exception 'Invalid update field' using errcode='22023';
      end if;
      if entry.key='ROLL' then
        if (entry.value #>> '{}') !~ '^[0-9]{1,10}$' then
          raise exception 'Invalid roll quantity' using errcode='22023';
        end if;
        new_roll := (entry.value #>> '{}')::integer;
        if new_roll is distinct from inv.roll_quantity then
          update public.invoices set roll_quantity=new_roll,version=version+1,
            updated_by=actor.id,updated_at=now() where id=inv.id;
          insert into public.activity_logs(invoice_id,actor_id,actor_name,action,entity_type,entity_id,changes)
          values(inv.id,actor.id,actor.full_name,'INVOICE_DETAILS_UPDATED','invoice',inv.id,
            jsonb_build_object('roll_quantity',jsonb_build_object('old',inv.roll_quantity,'new',new_roll)));
          inv.roll_quantity := new_roll;
          inv.version := inv.version+1;
        end if;
      else
        -- Lock matching profiles through commit; reject duplicate or unknown names.
        perform 1 from public.profiles where is_active and full_name=(entry.value #>> '{}') for share;
        if (select count(*) from public.profiles where is_active
          and lower(btrim(full_name))=lower(btrim(entry.value #>> '{}'))) <> 1 then
          raise exception 'Select a unique active user' using errcode='22023';
        end if;
        result := public.invoice_quick_assign_users(inv.id,entry.key,entry.value #>> '{}',inv.version);
        inv.version := (result->>'version')::integer;
      end if;
    end loop;
    count_saved := count_saved+1;
  end loop;
  return count_saved;
end;
$$;

revoke all on function public.preview_existing_invoice_updates(jsonb) from public,anon;
revoke all on function public.apply_existing_invoice_updates(jsonb) from public,anon;
grant execute on function public.preview_existing_invoice_updates(jsonb) to authenticated;
grant execute on function public.apply_existing_invoice_updates(jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
