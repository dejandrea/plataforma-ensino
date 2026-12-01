begin;

create or replace function private.billing_check_booking(p_student uuid)
returns void language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
  perform private.billing_sync(p_student);
  snapshot:=private.billing_snapshot(p_student);
  if (snapshot->>'overdue_blocked')::boolean then
    raise exception 'Novos agendamentos bloqueados: existe cobrança com mais de 15 dias de atraso.';
  end if;
  if coalesce((snapshot->>'balance_blocked')::boolean,false)
    and not (
      current_setting('role',true) is not distinct from 'authenticated'
      and exists(select 1 from public.profiles where id=auth.uid() and role='admin' and is_active)
    ) then
    raise exception 'Saldo de aulas esgotado. Solicite uma recarga à gestão.';
  end if;
end;
$$;

create function public.assert_admin_can_book_student(p_student_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform private.billing_require_admin();
  perform private.billing_check_booking(p_student_id);
end;
$$;

revoke all on function public.assert_admin_can_book_student(uuid) from public,anon,authenticated;
grant execute on function public.assert_admin_can_book_student(uuid) to authenticated;
notify pgrst,'reload schema';

commit;
