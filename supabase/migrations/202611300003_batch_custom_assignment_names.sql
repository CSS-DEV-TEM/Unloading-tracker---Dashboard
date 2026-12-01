begin;

-- Batch assignment stores a display name, not an account grant. Leave the
-- existing single-invoice assignment API unchanged.
create or replace function public.assign_email_import_batch(p_batch_id uuid,p_users jsonb,p_expected jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles%rowtype;
  inv record;
  field record;
  old_name text;
  new_name text;
  changed integer:=0;
  did_change boolean;
begin
  select * into actor from public.profiles where id=auth.uid() and is_active and role in ('ADMIN','USER') for share;
  if not found then raise exception 'Active dashboard access required' using errcode='42501'; end if;
  perform 1 from public.email_import_batches where id=p_batch_id for update;
  if not found then raise exception 'Batch not found' using errcode='P0002'; end if;
  if jsonb_typeof(p_users) is distinct from 'object' or p_users='{}'::jsonb
    or jsonb_typeof(p_expected) is distinct from 'array' then
    raise exception 'Invalid batch assignment' using errcode='22023'; end if;
  if jsonb_array_length(p_expected) not between 1 and 5000 then raise exception 'Invalid batch size' using errcode='22023'; end if;
  if (select count(*) from public.email_import_batch_invoices where batch_id=p_batch_id)<>jsonb_array_length(p_expected)
    or exists(select 1 from jsonb_array_elements(p_expected) e group by (e->>'id')::uuid having count(*)>1)
    or exists(select 1 from jsonb_array_elements(p_expected) e where not exists(
      select 1 from public.email_import_batch_invoices m where m.batch_id=p_batch_id and m.invoice_id=(e->>'id')::uuid)) then
    raise exception 'Batch membership changed. Review again.' using errcode='40001'; end if;
  for field in select key,value from jsonb_each(p_users) order by key loop
    if field.key not in ('AX','D365','ASN') or jsonb_typeof(field.value)<>'string'
      or length(btrim(field.value #>> '{}')) not between 1 and 150 then
      raise exception 'Enter a name of 1 to 150 characters' using errcode='22023'; end if;
  end loop;
  for inv in select i.id,i.version,i.system_type from public.invoices i
    join public.email_import_batch_invoices m on m.invoice_id=i.id where m.batch_id=p_batch_id
    order by i.id for update of i loop
    if inv.version is distinct from (select (e->>'version')::integer from jsonb_array_elements(p_expected) e where (e->>'id')::uuid=inv.id) then
      raise exception 'Invoice changed. Review again.' using errcode='40001'; end if;
    did_change:=false;
    for field in select key,value from jsonb_each_text(p_users) order by key loop
      if field.key='ASN' or inv.system_type=field.key or inv.system_type='AX/D365' then
        new_name:=btrim(field.value);
        if field.key='ASN' then
          select assigned_user_name into old_name from public.asn_updates where invoice_id=inv.id for update;
        else
          select assigned_user_name into old_name from public.pre_grn_stages
            where invoice_id=inv.id and system_name=field.key for update;
        end if;
        if not found then raise exception 'Processing record missing' using errcode='P0002'; end if;
        if old_name is distinct from new_name then
          if field.key='ASN' then
            update public.asn_updates set assigned_user_name=new_name,assigned_user_id=null where invoice_id=inv.id;
          else
            update public.pre_grn_stages set assigned_user_name=new_name,assigned_user_id=null
              where invoice_id=inv.id and system_name=field.key;
          end if;
          insert into public.activity_logs(invoice_id,actor_id,actor_name,action,entity_type,entity_id,changes)
          values(inv.id,actor.id,actor.full_name,'INVOICE_PROCESS_UPDATED','invoice',inv.id,
            jsonb_build_object(case when field.key='ASN' then 'asn.assigned_user_name' else field.key||'.assigned_user_name' end,
              jsonb_build_object('old',old_name,'new',new_name)));
          did_change:=true;
        end if;
      end if;
    end loop;
    if did_change then
      update public.invoices set version=version+1,updated_by=actor.id,updated_at=now() where id=inv.id;
      changed:=changed+1;
    end if;
  end loop;
  return changed;
end;
$$;

revoke all on function public.assign_email_import_batch(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.assign_email_import_batch(uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
