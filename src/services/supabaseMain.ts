import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Cliente Supabase PRINCIPAL (separado estrictamente de SmartList286).
 * Usa exclusivamente clave pública `anon` (NUNCA service_role en frontend).
 * storageKey aislado para no mezclar sesiones.
 */
const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

const SUPABASE_MAIN_URL = (envMeta.VITE_SUPABASE_MAIN_URL || '').trim();
const SUPABASE_MAIN_KEY = (envMeta.VITE_SUPABASE_MAIN_KEY || '').trim();

let mainClient: SupabaseClient | null = null;

export function isSupabaseMainConfigured(): boolean {
  return Boolean(SUPABASE_MAIN_URL && SUPABASE_MAIN_KEY);
}

export function getSupabaseMainClient(): SupabaseClient | null {
  if (!isSupabaseMainConfigured()) return null;
  if (!mainClient) {
    mainClient = createClient(SUPABASE_MAIN_URL, SUPABASE_MAIN_KEY, {
      auth: {
        storageKey: 'smartpos_main_auth_sesion',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return mainClient;
}
