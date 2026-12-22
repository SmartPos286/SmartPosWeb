alter table public.pedidos
  add column if not exists nombre text not null default '',
  add column if not exists cedula text not null default '',
  add column if not exists metodo_pago text not null default '',
  add column if not exists correo text not null default '',
  add column if not exists descuento_pct numeric(6,3) not null default 0,
  add column if not exists descuento_usd numeric(14,4) not null default 0;
