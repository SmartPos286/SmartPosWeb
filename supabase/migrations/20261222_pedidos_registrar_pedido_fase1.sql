drop function if exists public.registrar_pedido(uuid, jsonb, numeric, text, text, text);

create or replace function public.registrar_pedido(
  p_negocio_id uuid,
  p_detalle jsonb,
  p_total numeric,
  p_nota text default null,
  p_estado text default 'pendiente',
  p_telefono text default null,
  p_nombre text default null,
  p_cedula text default null,
  p_metodo_pago text default null,
  p_correo text default null,
  p_descuento_pct numeric default 0,
  p_descuento_usd numeric default 0
) returns uuid
language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_id uuid; v_item jsonb; v_var uuid; v_prod uuid; v_cant integer; v_pub boolean;
  v_nombre text; v_cedula text; v_pago text; v_nota text;
  v_parts text[]; v_i integer; v_part text;
begin
  select publicado into v_pub from public.negocios where id = p_negocio_id;
  if v_pub is not true then
    raise exception 'La tienda no esta disponible' using errcode = '42501';
  end if;

  v_nota := nullif(btrim(coalesce(p_nota, '')), '');
  v_nombre := nullif(btrim(coalesce(p_nombre, '')), '');
  v_cedula := nullif(btrim(coalesce(p_cedula, '')), '');
  v_pago := nullif(btrim(coalesce(p_metodo_pago, '')), '');

  -- La tienda actual manda nombre, whatsapp, cedula, pago y nota dentro de la nota,
  -- separados por " · ". Se separan aca para guardarlos en sus columnas, sin
  -- obligar a cambiar la tienda. Si la tienda los manda por parametro, esos ganan.
  if v_nota is not null and (v_nombre is null or v_cedula is null or v_pago is null) then
    v_parts := string_to_array(v_nota, ' · ');
    v_i := 1;
    while v_i <= coalesce(array_length(v_parts, 1), 0) loop
      v_part := btrim(v_parts[v_i]);
      if v_part <> '' then
        if v_nombre is null and v_i = 1 then
          v_nombre := v_part;
        elsif v_cedula is null and v_part ~* '^(v|e|j|g|p|c)[- ]?[0-9]' then
          v_cedula := v_part;
        elsif v_pago is null and v_part ~* '(efectivo|pago m[oó]vil|transferencia|punto de venta|punto|divisa|zelle|cashea|tarjeta|pago)' then
          v_pago := v_part;
        end if;
      end if;
      v_i := v_i + 1;
    end loop;
  end if;

  insert into public.pedidos (
    negocio_id, detalle, total, nota, estado, telefono,
    nombre, cedula, metodo_pago, correo, descuento_pct, descuento_usd
  ) values (
    p_negocio_id,
    coalesce(p_detalle, '[]'::jsonb),
    coalesce(p_total, 0),
    p_nota,
    coalesce(nullif(p_estado, ''), 'pendiente'),
    nullif(regexp_replace(coalesce(p_telefono, ''), '\D', '', 'g'), ''),
    coalesce(v_nombre, ''),
    coalesce(v_cedula, ''),
    coalesce(v_pago, ''),
    coalesce(nullif(btrim(coalesce(p_correo, '')), ''), ''),
    coalesce(p_descuento_pct, 0),
    coalesce(p_descuento_usd, 0)
  ) returning id into v_id;

  for v_item in select * from jsonb_array_elements(coalesce(p_detalle, '[]'::jsonb)) loop
    v_cant := greatest(0, coalesce((v_item ->> 'cantidad')::integer, 0));
    begin
      v_var := nullif(v_item ->> 'variante_id', '')::uuid;
    exception when others then
      v_var := null;
    end;
    if v_cant > 0 and v_var is not null then
      update public.producto_variantes
         set existencia = greatest(0, coalesce(existencia, 0) - v_cant)
       where id = v_var and negocio_id = p_negocio_id;
    else
      begin
        v_prod := nullif(v_item ->> 'producto_id', '')::uuid;
      exception when others then
        v_prod := null;
      end;
      if v_cant > 0 and v_prod is not null then
        update public.productos
           set existencia = greatest(0, existencia - v_cant)
         where id = v_prod and negocio_id = p_negocio_id and existencia is not null;
      end if;
    end if;
  end loop;

  return v_id;
end;
$function$;

revoke all on function public.registrar_pedido(uuid, jsonb, numeric, text, text, text, text, text, text, text, numeric, numeric) from public;
grant execute on function public.registrar_pedido(uuid, jsonb, numeric, text, text, text, text, text, text, text, numeric, numeric) to anon, authenticated;
