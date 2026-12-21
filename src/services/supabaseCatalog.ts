import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { normalizeCatalogSlugSegment } from '../utils/canonicalIds';

/**
 * Cliente Supabase AISLADO para SmartList286 (catálogo web público).
 * - NUNCA comparte sesión ni storageKey con Supabase principal.
 * - Solo usa clave pública `anon` (NUNCA service_role en el frontend).
 * - Proyecto por defecto: https://rpldrdopicbyunuulgnh.supabase.co
 */

export const PRODUCTION_CATALOG_PROJECT_REF = 'rpldrdopicbyunuulgnh';
export const DEFAULT_CATALOG_SUPABASE_URL = 'https://rpldrdopicbyunuulgnh.supabase.co';
export const PUBLIC_SMARTLIST_BASE_URL = 'https://tienda.smart286.store/?t=';
export const CATALOG_STORAGE_BUCKET = 'catalogo';
export const CATALOG_MAX_ENTRIES = 400;

const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export function getCatalogSupabaseConfig(): {
  url: string;
  anonKey: string;
  configured: boolean;
  entorno: string;
  isProdProject: boolean;
  writesAllowed: boolean;
  writeBlockReason: string;
} {
  const url = (envMeta.VITE_SUPABASE_URL || DEFAULT_CATALOG_SUPABASE_URL).trim();
  const anonKey = (envMeta.VITE_SUPABASE_KEY || '').trim();
  const entorno = (envMeta.VITE_SUPABASE_ENTORNO || 'prod').trim().toLowerCase();
  const isProdProject = url.toLowerCase().includes(PRODUCTION_CATALOG_PROJECT_REF);
  const writesAllowed = entorno === 'dev' && !isProdProject;
  const writeBlockReason =
    entorno !== 'dev'
      ? `Escrituras deshabilitadas: VITE_SUPABASE_ENTORNO="${entorno}" (se requiere "dev" con un proyecto Supabase de pruebas).`
      : isProdProject
        ? `Escrituras bloqueadas: la URL apunta al proyecto de producción (${PRODUCTION_CATALOG_PROJECT_REF}). Configura un proyecto de pruebas en VITE_SUPABASE_URL.`
        : '';
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
    entorno,
    isProdProject,
    writesAllowed,
    writeBlockReason,
  };
}

function assertCatalogWritesAllowed(): void {
  const cfg = getCatalogSupabaseConfig();
  if (!cfg.writesAllowed) {
    throw new Error(cfg.writeBlockReason || 'Escrituras en Supabase bloqueadas fuera del entorno dev.');
  }
}

let catalogClient: SupabaseClient | null = null;

export function getSupabaseCatalogClient(): SupabaseClient | null {
  const cfg = getCatalogSupabaseConfig();
  if (!cfg.configured) return null;
  if (!catalogClient) {
    catalogClient = createClient(cfg.url, cfg.anonKey, {
      auth: {
        storageKey: 'catalogo_auth_sesion',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return catalogClient;
}

export interface CatalogNegocio {
  id: string;
  user_id?: string;
  slug: string;
  nombre: string;
  telefono?: string;
  direccion?: string;
  tasa_bcv?: number;
  moneda_visible?: 'USD' | 'VES' | 'AMBAS';
  activo?: boolean;
}

export interface CatalogProducto {
  id?: string;
  negocio_id: string;
  user_id?: string;
  origen_id: string;
  nombre: string;
  categoria: string;
  precio_usd: number;
  existencia: number;
  activo: boolean;
  orden?: number;
  imagen_url?: string | null;
  actualizado_en?: string;
}

export interface CatalogErrorMapped {
  code: string;
  message: string;
  needsRelogin?: boolean;
  retryable?: boolean;
}

export function mapPostgrestError(err: unknown): CatalogErrorMapped {
  const obj = (typeof err === 'object' && err !== null ? err : {}) as {
    code?: string;
    status?: number;
    message?: string;
    details?: string;
  };
  const code = String(obj.code || obj.status || '');
  const rawMsg = String(obj.message || err || 'Error desconocido en catálogo');

  if (code === '42703') {
    return {
      code,
      message: 'Esquema de tabla incompatible en Supabase (columna faltante 42703). Verifica la tabla negocios/productos.',
      retryable: false,
    };
  }
  if (code === '42501') {
    return {
      code,
      message: 'Permiso denegado por políticas RLS en Supabase (42501). Verifica que el usuario sea dueño del negocio.',
      retryable: false,
    };
  }
  if (code === '401' || /jwt|expired|invalid.*token/i.test(rawMsg)) {
    return {
      code: '401',
      message: 'Tu sesión de SmartList286 expiró. Inicia sesión nuevamente.',
      needsRelogin: true,
      retryable: false,
    };
  }
  if (
    typeof navigator !== 'undefined' &&
    !navigator.onLine
  ) {
    return {
      code: 'OFFLINE',
      message: 'Sin conexión a internet. La operación quedó pendiente para reintentar.',
      retryable: true,
    };
  }
  if (/timeout|fetch|network|failed to fetch/i.test(rawMsg)) {
    return {
      code: 'NETWORK',
      message: 'Error de red o tiempo de espera agotado al conectar con Supabase.',
      retryable: true,
    };
  }
  return { code, message: rawMsg, retryable: false };
}

export async function withCatalogRetry<T>(fn: () => Promise<T>): Promise<T> {
  const delays = [1000, 3000];
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const mapped = mapPostgrestError(err);
      if (!mapped.retryable || attempt === delays.length) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
  throw lastErr;
}

export async function signInCatalog(email: string, password: string): Promise<Session> {
  const client = getSupabaseCatalogClient();
  if (!client) throw new Error('Configura VITE_SUPABASE_KEY (anon) en Secrets / .env para usar SmartList286.');
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error || !data.session) throw error || new Error('No se pudo iniciar sesión en SmartList286.');
  return data.session;
}

export async function signOutCatalog(): Promise<void> {
  const client = getSupabaseCatalogClient();
  if (!client) return;
  await client.auth.signOut();
}

export async function getCatalogSession(): Promise<Session | null> {
  const client = getSupabaseCatalogClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session ?? null;
}

export function buildPublicCatalogUrl(slug: string): string {
  const clean = normalizeCatalogSlugSegment(slug || '');
  return clean ? `${PUBLIC_SMARTLIST_BASE_URL}${encodeURIComponent(clean)}` : PUBLIC_SMARTLIST_BASE_URL;
}

export async function fetchMyNegocio(userId: string): Promise<CatalogNegocio | null> {
  const client = getSupabaseCatalogClient();
  if (!client) return null;
  return withCatalogRetry(async () => {
    const { data, error } = await client
      .from('negocios')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return (data as CatalogNegocio) || null;
  });
}

export async function upsertMyNegocio(
  userId: string,
  payload: Omit<CatalogNegocio, 'id' | 'user_id'> & { id?: string }
): Promise<CatalogNegocio> {
  assertCatalogWritesAllowed();
  const client = getSupabaseCatalogClient();
  if (!client) throw new Error('Supabase de catálogo no configurado.');
  const cleanSlug = normalizeCatalogSlugSegment(payload.slug || payload.nombre || 'mi-tienda');
  const row = {
    ...(payload.id ? { id: payload.id } : {}),
    user_id: userId,
    slug: cleanSlug,
    nombre: payload.nombre.trim().slice(0, 120),
    telefono: (payload.telefono || '').trim().slice(0, 40),
    direccion: (payload.direccion || '').trim().slice(0, 200),
    tasa_bcv: Number(payload.tasa_bcv || 1),
    moneda_visible: payload.moneda_visible || 'AMBAS',
    activo: payload.activo !== false,
  };
  return withCatalogRetry(async () => {
    const { data, error } = await client.from('negocios').upsert(row).select('*').single();
    if (error) throw error;
    return data as CatalogNegocio;
  });
}

export async function fetchCatalogProductos(negocioId: string): Promise<CatalogProducto[]> {
  const client = getSupabaseCatalogClient();
  if (!client) return [];
  return withCatalogRetry(async () => {
    const { data, error } = await client
      .from('productos')
      .select('*')
      .eq('negocio_id', negocioId)
      .order('orden', { ascending: true });
    if (error) throw error;
    return (data as CatalogProducto[]) || [];
  });
}

export async function upsertCatalogProducto(prod: CatalogProducto): Promise<CatalogProducto> {
  assertCatalogWritesAllowed();
  const client = getSupabaseCatalogClient();
  if (!client) throw new Error('Supabase de catálogo no configurado.');
  return withCatalogRetry(async () => {
    const { data, error } = await client
      .from('productos')
      .upsert(
        {
          ...prod,
          actualizado_en: new Date().toISOString(),
        },
        { onConflict: 'negocio_id,origen_id' }
      )
      .select('*')
      .single();
    if (error) throw error;
    return data as CatalogProducto;
  });
}

export async function deleteCatalogProducto(
  negocioId: string,
  origenId: string,
  userId: string,
  previousImageUrl?: string | null
): Promise<void> {
  assertCatalogWritesAllowed();
  const client = getSupabaseCatalogClient();
  if (!client) throw new Error('Supabase de catálogo no configurado.');
  await withCatalogRetry(async () => {
    const { error } = await client
      .from('productos')
      .delete()
      .eq('negocio_id', negocioId)
      .eq('origen_id', origenId);
    if (error) throw error;
  });
  if (previousImageUrl) {
    await deleteCatalogPhotoIfOwned(userId, previousImageUrl);
  }
}

/**
 * Redimensiona/recorta a cuadrado (máx 1024px) y comprime JPEG q85 (bajando calidad si > 400KB).
 */
export async function prepareCatalogImageBlob(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const size = Math.min(1024, Math.min(bitmap.width, bitmap.height));
  const sx = Math.floor((bitmap.width - Math.min(bitmap.width, bitmap.height)) / 2);
  const sy = Math.floor((bitmap.height - Math.min(bitmap.width, bitmap.height)) / 2);
  const sSide = Math.min(bitmap.width, bitmap.height);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la imagen en canvas.');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bitmap, sx, sy, sSide, sSide, 0, 0, size, size);
  bitmap.close();

  const qualities = [0.85, 0.72, 0.6];
  for (const q of qualities) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', q));
    if (blob && blob.size <= 400 * 1024) return blob;
    if (blob && q === qualities[qualities.length - 1]) return blob;
  }
  throw new Error('No se pudo comprimir la imagen por debajo de 400KB.');
}

/**
 * Sube la foto al bucket `catalogo` en `${uid}/p-${normalize(origenId)}-${epochSeconds}.jpg`.
 */
export async function uploadCatalogPhoto(params: {
  userId: string;
  origenId: string;
  file: File;
  previousImageUrl?: string | null;
}): Promise<string> {
  assertCatalogWritesAllowed();
  const client = getSupabaseCatalogClient();
  if (!client) throw new Error('Supabase de catálogo no configurado.');
  const blob = await prepareCatalogImageBlob(params.file);
  const epochSec = Math.floor(Date.now() / 1000);
  const normOrigen = normalizeCatalogSlugSegment(params.origenId || 'item').slice(0, 48);
  const path = `${params.userId}/p-${normOrigen}-${epochSec}.jpg`;

  const { error } = await client.storage
    .from(CATALOG_STORAGE_BUCKET)
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;

  const { data } = client.storage.from(CATALOG_STORAGE_BUCKET).getPublicUrl(path);
  if (params.previousImageUrl && params.previousImageUrl !== data.publicUrl) {
    await deleteCatalogPhotoIfOwned(params.userId, params.previousImageUrl);
  }
  return data.publicUrl;
}

/**
 * Borra una foto anterior SOLO si pertenece al prefijo `${userId}/` dentro del bucket `catalogo`.
 */
export async function deleteCatalogPhotoIfOwned(userId: string, imageUrl: string): Promise<void> {
  assertCatalogWritesAllowed();
  const client = getSupabaseCatalogClient();
  if (!client || !imageUrl) return;
  try {
    const marker = `/storage/v1/object/public/${CATALOG_STORAGE_BUCKET}/`;
    const idx = imageUrl.indexOf(marker);
    if (idx === -1) return;
    const objectPath = decodeURIComponent(imageUrl.slice(idx + marker.length).split('?')[0]);
    if (!objectPath.startsWith(`${userId}/`)) return;
    await client.storage.from(CATALOG_STORAGE_BUCKET).remove([objectPath]);
  } catch {
    // Non-fatal cleanup
  }
}
