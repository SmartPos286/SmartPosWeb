-- Vinculo entre un pedido y la factura que lo cobro.
-- Aditiva y reversible: no toca filas existentes (los pedidos viejos quedan con '' y sin fecha).
-- Reversion:
--   drop index if exists public.pedidos_factura_idx;
--   alter table public.pedidos drop column if exists factura_id, drop column if exists cobrado_en;

alter table public.pedidos
  add column if not exists factura_id text not null default '',
  add column if not exists cobrado_en timestamptz;

comment on column public.pedidos.factura_id is
  'id de la venta (pos_sales.id) que cobro este pedido. Vacio = todavia no se cobro.';

create index if not exists pedidos_factura_idx
  on public.pedidos (factura_id)
  where factura_id <> '';
