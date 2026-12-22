-- Fase 1: descuento por pagar en divisas, configurable por cuenta.
-- Es un descuento sobre el total (no un impuesto): se resta, y queda separado del IGTF del 3%.
-- 0 = sin descuento. Se guarda en el perfil del negocio, igual que el logo y la imprenta.
alter table public.pos_company_profiles
  add column if not exists "descuentoDivisasPct" numeric(5,2) not null default 0;

comment on column public.pos_company_profiles."descuentoDivisasPct" is
  'Porcentaje de descuento (0-100) que se aplica cuando el cliente paga en divisas. No incluye IGTF.';
