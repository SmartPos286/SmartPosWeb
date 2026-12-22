-- Logo de la tienda compartido entre la app Android y la web.
-- Aditiva y reversible: no toca ninguna fila existente ni ninguna otra tabla.
-- Reversion:
--   alter table public."pos_company_profiles"
--     drop column if exists "logoDataUrl",
--     drop column if exists "logoUpdatedAtMs";

alter table public."pos_company_profiles"
  add column if not exists "logoDataUrl" text not null default '',
  add column if not exists "logoUpdatedAtMs" bigint not null default 0;

-- El logo se escribe con su propia marca de tiempo, en columnas separadas del resto
-- del perfil, para que guardar el perfil desde el telefono no borre el logo de la web
-- ni al reves. Ambas apps lo suben como data URL ya reducida (max 512 px, JPEG).
