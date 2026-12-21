-- Contador fiscal por cuenta, para que dos cajas no emitan el mismo numero.
-- Aditivo y reversible: crea una tabla nueva y una funcion; no toca filas existentes.
-- Reversion:
--   drop function if exists public.next_fiscal_number(text);
--   drop table if exists public."pos_fiscal_counters";

create table if not exists public."pos_fiscal_counters" (
  "ownerEmail" text primary key,
  "lastNumber" integer not null default 0,
  "updatedAt" timestamptz not null default now()
);

alter table public."pos_fiscal_counters" enable row level security;
-- Sin politicas: nadie lee ni escribe la tabla directamente. Solo la funcion de abajo,
-- que es security definer y verifica que el correo del JWT sea el dueno del contador.

create or replace function public.next_fiscal_number(p_owner_email text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_owner_email, '')));
  v_jwt_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_next integer;
begin
  if v_email = '' then
    raise exception 'ownerEmail requerido' using errcode = '22023';
  end if;
  if v_jwt_email = '' or v_jwt_email <> v_email then
    raise exception 'No autorizado para el contador de %', v_email using errcode = '42501';
  end if;

  insert into public."pos_fiscal_counters" ("ownerEmail", "lastNumber")
  values (v_email, 1)
  on conflict ("ownerEmail") do update
    set "lastNumber" = public."pos_fiscal_counters"."lastNumber" + 1,
        "updatedAt" = now()
  returning "lastNumber" into v_next;

  return v_next;
end;
$$;

revoke all on function public.next_fiscal_number(text) from public;
grant execute on function public.next_fiscal_number(text) to authenticated;
