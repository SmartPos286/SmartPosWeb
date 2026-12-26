-- Vinculo entre un pedido y la factura que lo cobro.
-- Aditiva y reversible: dos columnas NULLABLE, sin default, asi que no reescribe
-- ni toca ninguna fila existente. Los pedidos viejos quedan con NULL.
-- Reversion:
--   drop index if exists public.pedidos_factura_idx;
--   alter table public.pedidos drop column if exists factura_id, drop column if exists cobrado_en;

alter table public.pedidos
  add column if not exists factura_id text,
  add column if not exists cobrado_en timestamptz;

comment on column public.pedidos.factura_id is
  'id de la venta (pos_sales.id) que cobro este pedido. NULL = todavia no se cobro.';

comment on column public.pedidos.cobrado_en is
  'Momento en que la factura que cobro el pedido quedo emitida.';

create index if not exists pedidos_factura_idx
  on public.pedidos (factura_id)
  where factura_id is not null;
