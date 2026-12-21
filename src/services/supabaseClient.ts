import { createClient, type SupabaseClient, type User as SupabaseAuthUser } from '@supabase/supabase-js';

/**
 * Cliente único de Supabase para Autenticación, Base de Datos, Realtime y Respaldos.
 * Usa exclusivamente la clave pública `anon` (NUNCA `service_role` en el frontend).
 */

const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export interface CloudUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}

export function mapSupabaseUser(user: SupabaseAuthUser | null | undefined): CloudUser | null {
  if (!user) return null;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const displayName =
    typeof meta.full_name === 'string'
      ? meta.full_name
      : typeof meta.name === 'string'
        ? meta.name
        : user.email || null;
  const photoURL = typeof meta.avatar_url === 'string' ? meta.avatar_url : null;
  return {
    uid: user.id,
    email: user.email ?? null,
    displayName,
    photoURL,
    emailVerified: Boolean(user.email_confirmed_at || user.confirmed_at),
  };
}

export function getSupabaseMainConfig(): {
  url: string;
  anonKey: string;
  configured: boolean;
} {
  const url = (envMeta.VITE_SUPABASE_MAIN_URL || envMeta.VITE_SUPABASE_URL || '').trim();
  const anonKey = (envMeta.VITE_SUPABASE_MAIN_KEY || envMeta.VITE_SUPABASE_KEY || '').trim();
  return {
    url,
    anonKey,
    configured: Boolean(url && anonKey),
  };
}

const mainCfg = getSupabaseMainConfig();

export const SUPABASE_PROJECT_INFO = {
  url: mainCfg.url || 'No configurado',
  configured: mainCfg.configured,
  projectRef: (() => {
    try {
      return mainCfg.url ? new URL(mainCfg.url).hostname.split('.')[0] : 'sin-configurar';
    } catch {
      return 'sin-configurar';
    }
  })(),
};

let mainClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseMainConfig();
  if (!cfg.configured) return null;
  if (!mainClient) {
    mainClient = createClient(cfg.url, cfg.anonKey, {
      auth: {
        storageKey: 'smartpos286_supabase_auth',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return mainClient;
}

export function requireSupabaseClient(): SupabaseClient {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error(
      'Supabase no está configurado. Define VITE_SUPABASE_URL y VITE_SUPABASE_KEY (clave pública anon) en tus variables de entorno.'
    );
  }
  return client;
}
