-- SmartPOS286 — Esquema completo de Supabase (Auth + PostgREST + Realtime + RLS)
-- Ejecutar una vez en el SQL Editor del proyecto Supabase de SmartPOS286.
-- NOTA: No uses service_role en el frontend; solo la clave pública anon.

-- 1) Registro de administradores globales (solo lectura del propio dueño, gestión manual / service_role)
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
create policy "admins_read_own" on public.admins
  for select using (auth.uid() = user_id);

-- Función helper para validar admin global
create or replace function public.is_global_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins where user_id = auth.uid()
  );
$$;

-- 2) Licencias por correo (fail-closed)
create table if not exists public.userlicenses (
  id text primary key,
  email text not null unique,
  owner_uid uuid references auth.users(id) on delete set null,
  active boolean not null default false,
  status text not null default 'LIMITED' check (status in ('ACTIVE', 'EXPIRED', 'DISABLED', 'LIMITED')),
  plan_code text not null default 'NONE' check (plan_code in ('NONE', '1_MONTH', '3_MONTHS', '6_MONTHS', '1_YEAR', '5_YEARS', 'LIFETIME', 'CUSTOM')),
  plan_label text not null default 'Prueba Limitada',
  duration_months integer not null default 0,
  activated_at_ms bigint not null default 0,
  expiry_timestamp_ms bigint not null default 0,
  unlimited_inventory boolean not null default false,
  custom_product_limit integer not null default 10,
  unlimited_daily_invoices boolean not null default false,
  custom_daily_invoice_limit integer not null default 5,
  max_devices integer,
  full_time boolean not null default false,
  notes text not null default '',
  updated_by_email text not null default '',
  assistant_mode text not null default 'OFF' check (assistant_mode in ('OFF', 'LOCAL', 'TEXT', 'LIVE')),
  assistant_web_search boolean not null default false,
  assistant_daily_turns integer not null default 0,
  assistant_daily_live_minutes integer not null default 0,
  assistant_turns_per_minute integer not null default 5,
  assistant_roles text not null default 'ADMIN,SUPERVISOR',
  assistant_when_exhausted text not null default 'LOCAL' check (assistant_when_exhausted in ('LOCAL', 'BLOCK')),
  orders_enabled boolean not null default false,
  orders_label text not null default 'Pedidos',
  orders_roles text not null default 'ADMIN,SUPERVISOR,CASHIER',
  catalog_enabled boolean default false,
  catalog_label text default 'SmartList286',
  catalog_roles text default 'ADMIN,SUPERVISOR',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.userlicenses enable row level security;

create policy "licenses_select_own_or_admin" on public.userlicenses
  for select using (
    public.is_global_admin()
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

-- Auto-registro solo como licencia LIMITED inactiva (nunca auto-activación)
create policy "licenses_insert_self_limited_or_admin" on public.userlicenses
  for insert with check (
    public.is_global_admin()
    or (
      lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and owner_uid = auth.uid()
      and active = false
      and status = 'LIMITED'
      and plan_code = 'NONE'
      and full_time = false
      and expiry_timestamp_ms = 0
      and unlimited_inventory = false
      and unlimited_daily_invoices = false
      and orders_enabled = false
      and coalesce(catalog_enabled, false) = false
      and assistant_mode = 'OFF'
    )
  );

create policy "licenses_update_admin_only" on public.userlicenses
  for update using (public.is_global_admin())
  with check (public.is_global_admin());

create policy "licenses_delete_admin_only" on public.userlicenses
  for delete using (public.is_global_admin());

-- 3) Productos por documento (aislamiento estricto por user_id)
create table if not exists public.products (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  code text not null default '',
  name text not null,
  category text not null default 'General',
  price_usd numeric(14,4) not null default 0 check (price_usd >= 0),
  stock numeric(14,4) not null default 0 check (stock >= 0),
  cost_price_usd numeric(14,4) not null default 0 check (cost_price_usd >= 0),
  invoice_number text not null default '',
  tax_exempt boolean not null default false,
  has_commission boolean not null default false,
  commission_percentage numeric(8,4) not null default 0,
  commission_amount_usd numeric(14,4) not null default 0,
  recipe boolean not null default false,
  combo boolean not null default false,
  combo_items_json text not null default '',
  allow_decimal_quantity boolean not null default false,
  price_modifiable boolean not null default false,
  wholesale_price_usd numeric(14,4) not null default 0 check (wholesale_price_usd >= 0),
  aisle_number text not null default '',
  aisle_quantity numeric(14,4) not null default 0,
  depot_quantity numeric(14,4) not null default 0,
  counter_quantity numeric(14,4) not null default 0,
  min_stock_alert_quantity numeric(14,4) not null default 0,
  low_stock_alert_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.products enable row level security;
create policy "products_owner_or_admin" on public.products
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- RPC atómica para ajustar stock por delta entre múltiples cajas
create or replace function public.adjust_product_stock(
  p_user_id uuid,
  p_cloud_id text,
  p_delta numeric
)
returns numeric
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_next numeric;
begin
  if auth.uid() is distinct from p_user_id and not public.is_global_admin() then
    raise exception 'No autorizado';
  end if;
  update public.products
    set stock = greatest(0, round((stock + p_delta)::numeric, 4)),
        updated_at = now()
    where user_id = p_user_id and cloud_id = p_cloud_id
    returning stock into v_next;
  return v_next;
end;
$$;

-- 4) Ventas y sus líneas
create table if not exists public.sales (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  customer_name text not null default 'Consumidor Final',
  customer_document text not null default 'V-00000000',
  timestamp_ms bigint not null,
  rate_bcv numeric(14,4) not null default 1 check (rate_bcv > 0),
  total_usd numeric(14,4) not null default 0 check (total_usd >= 0),
  total_bs numeric(18,4) not null default 0 check (total_bs >= 0),
  payment_cash_usd numeric(14,4) not null default 0,
  payment_mobile_bs numeric(18,4) not null default 0,
  payment_card_bs numeric(18,4) not null default 0,
  payment_credit_usd numeric(14,4) not null default 0,
  payment_cashea_usd numeric(14,4) not null default 0,
  credit_paid boolean not null default false,
  credit_paid_amount_usd numeric(14,4) not null default 0,
  credit_due_date bigint not null default 0,
  credit_notes text not null default '',
  igtf_usd numeric(14,4) not null default 0,
  igtf_bs numeric(18,4) not null default 0,
  base_taxable_usd numeric(14,4) not null default 0,
  base_exempt_usd numeric(14,4) not null default 0,
  iva_usd numeric(14,4) not null default 0,
  discount_usd numeric(14,4) not null default 0 check (discount_usd >= 0),
  cashier_name text not null default 'Sistema',
  cash_register_number text not null default '01',
  total_commission_usd numeric(14,4) not null default 0,
  retencion_iva_usd numeric(14,4) not null default 0,
  retencion_iva_percentage numeric(8,4) not null default 0,
  retencion_islr_usd numeric(14,4) not null default 0,
  retencion_islr_percentage numeric(8,4) not null default 0,
  withholding_voucher_number text not null default '',
  withholding_status text not null default 'SIN_RETENCION',
  device_id text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.sales enable row level security;
create policy "sales_owner_or_admin" on public.sales
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

create table if not exists public.sale_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  sale_cloud_id text not null,
  product_cloud_id text not null default '',
  product_name text not null default '',
  quantity numeric(14,4) not null default 0 check (quantity >= 0),
  price_usd numeric(14,4) not null default 0 check (price_usd >= 0),
  tax_exempt boolean not null default false,
  commission_usd numeric(14,4) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.sale_items enable row level security;
create policy "sale_items_owner_or_admin" on public.sale_items
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- 5) Notas de entrega y sus líneas
create table if not exists public.delivery_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  note_number text not null,
  customer_name text not null default '',
  customer_document text not null default '',
  recipient_name text not null default '',
  reason_or_observation text not null default '',
  timestamp_ms bigint not null,
  total_estimated_usd numeric(14,4) not null default 0 check (total_estimated_usd >= 0),
  total_estimated_bs numeric(18,4) not null default 0,
  rate_bcv numeric(14,4) not null default 1,
  status text not null default 'ENTREGADO' check (status in ('ENTREGADO', 'FACTURADO', 'ANULADO')),
  cashier_name text not null default '',
  cash_register_number text not null default '01',
  display_currency text not null default 'USD',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.delivery_notes enable row level security;
create policy "delivery_notes_owner_or_admin" on public.delivery_notes
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

create table if not exists public.delivery_note_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  delivery_note_cloud_id text not null,
  product_cloud_id text not null default '',
  product_name text not null default '',
  quantity numeric(14,4) not null default 0 check (quantity >= 0),
  price_usd numeric(14,4) not null default 0 check (price_usd >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.delivery_note_items enable row level security;
create policy "delivery_note_items_owner_or_admin" on public.delivery_note_items
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- 6) Pedidos y sus líneas
create table if not exists public.orders (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  order_number text not null,
  origin text not null default 'MANUAL',
  status text not null default 'PENDIENTE' check (status in ('PENDIENTE', 'EN_REVISION', 'ENTREGADO', 'CANCELADO')),
  payment_status text not null default 'POR_COBRAR' check (payment_status in ('POR_COBRAR', 'COBRADO')),
  customer_name text not null default 'Consumidor Final',
  customer_document text not null default '',
  customer_phone text not null default '',
  notes text not null default '',
  rate_bcv numeric(14,4) not null default 1,
  total_usd numeric(14,4) not null default 0 check (total_usd >= 0),
  total_bs numeric(18,4) not null default 0,
  cashier_name text not null default '',
  device_id text not null default '',
  created_at_ms bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.orders enable row level security;
create policy "orders_owner_or_admin" on public.orders
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

create table if not exists public.order_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  cloud_id text not null,
  order_cloud_id text not null,
  product_cloud_id text not null default '',
  product_name text not null default '',
  quantity numeric(14,4) not null default 0 check (quantity >= 0),
  price_usd numeric(14,4) not null default 0 check (price_usd >= 0),
  tax_exempt boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, cloud_id)
);
alter table public.order_items enable row level security;
create policy "order_items_owner_or_admin" on public.order_items
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- 7) Dispositivos vinculados
create table if not exists public.devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id text not null,
  device_model text not null default '',
  account_email text not null default '',
  last_active_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id)
);
alter table public.devices enable row level security;
create policy "devices_owner_or_admin" on public.devices
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- 8) Índice compacto de catálogo SmartList286
create table if not exists public.catalog_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  v integer not null default 1 check (v >= 1),
  slug text not null default '',
  negocio_id text not null default '',
  pub jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.catalog_state enable row level security;
create policy "catalog_state_owner_or_admin" on public.catalog_state
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- 9) Respaldos cifrados AES-256-GCM (mismo formato CAJAPOS_ENC_GZIP_V2)
create table if not exists public.encrypted_backups (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  google_email text not null default '',
  store_name text not null default '',
  store_rif text not null default '',
  device_id text not null default '',
  device_model text not null default '',
  exported_at_ms bigint not null default 0,
  products_count integer not null default 0 check (products_count >= 0),
  sales_count integer not null default 0 check (sales_count >= 0),
  format_version integer not null default 2 check (format_version in (1, 2)),
  encrypted_payload text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.encrypted_backups enable row level security;
create policy "encrypted_backups_owner_or_admin" on public.encrypted_backups
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- 10) Instancias de respaldo del workspace (para restaurar/listar múltiples puntos)
create table if not exists public.workspace_backups (
  user_id uuid not null references auth.users(id) on delete cascade,
  id text not null,
  label text not null default 'Instancia Principal',
  store_name text not null default '',
  store_rif text not null default '',
  bcv_rate numeric(14,4) not null default 1,
  license_type text not null default 'FREE_TRIAL',
  products_count integer not null default 0 check (products_count >= 0),
  sales_count integer not null default 0 check (sales_count >= 0),
  customers_count integer not null default 0 check (customers_count >= 0),
  payload jsonb not null default '{}'::jsonb,
  encrypted_payload text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.workspace_backups enable row level security;
create policy "workspace_backups_owner_or_admin" on public.workspace_backups
  for all using (auth.uid() = user_id or public.is_global_admin())
  with check (auth.uid() = user_id or public.is_global_admin());

-- Habilitar Realtime en las tablas operativas
alter publication supabase_realtime add table
  public.userlicenses,
  public.products,
  public.sales,
  public.sale_items,
  public.delivery_notes,
  public.delivery_note_items,
  public.orders,
  public.order_items,
  public.devices,
  public.catalog_state,
  public.encrypted_backups;
