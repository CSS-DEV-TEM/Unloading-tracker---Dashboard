begin;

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
          jsonb_build_object('version',inv.version,'status',inv.status,
      'asn_shared',coalesce((select a.is_shared from public.asn_updates a where a.invoice_id=inv.id),false),
      'stages',coalesce((select jsonb_agg(jsonb_build_object('system_name',s.system_name,'is_done',s.is_done) order by s.system_name)
        from public.pre_grn_stages s where s.invoice_id=inv.id),'[]'::jsonb)) as progress,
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
    'progress',jsonb_build_object('version',i.version,'status',i.status,
      'asn_shared',coalesce((select a.is_shared from public.asn_updates a where a.invoice_id=i.id),false),
      'stages',coalesce((select jsonb_agg(jsonb_build_object('system_name',s.system_name,'is_done',s.is_done) order by s.system_name)
        from public.pre_grn_stages s where s.invoice_id=i.id),'[]'::jsonb)),
    'users',coalesce((select jsonb_object_agg(s.system_name,s.assigned_user_name) from public.pre_grn_stages s where s.invoice_id=i.id),'{}'::jsonb)
      ||coalesce((select jsonb_build_object('ASN',a.assigned_user_name) from public.asn_updates a where a.invoice_id=i.id),'{}'::jsonb)
  ) order by i.invoice_number,i.id) from public.email_import_batch_invoices m join public.invoices i on i.id=m.invoice_id
    where m.batch_id=p_batch_id),'[]'::jsonb),
  'names',coalesce((select jsonb_agg(full_name order by full_name) from public.profiles where is_active),'[]'::jsonb));
end;
$$;

notify pgrst,'reload schema';
commit;
