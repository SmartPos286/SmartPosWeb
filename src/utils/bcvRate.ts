/**
 * Tasa oficial del BCV: una sola fuente para la web y la app.
 *
 * La fuente es dolarvzla (`current`), la misma que usa la app Android: trae
 * la última tasa publicada por el BCV con su fecha valor. dolarapi devolvía
 * la tasa que estaba vigente y por eso iba una publicación atrás.
 *
 * Se guarda 30 minutos en el navegador para no consultar en cada arranque.
 * Si la consulta falla, se intenta el endpoint del sitio (/api/bcv-rate) y,
 * si tampoco responde, el llamador sigue con la tasa guardada avisando.
 */

export type BcvRate = {
  rate: number;
  date: string;
  fromCache: boolean;
};

const URL_TASA = 'https://rates.dolarvzla.com/bcv/current.json';
const CLAVE_CACHE = 'smartpos_bcv_tasa_v1';
const CACHE_MS = 30 * 60 * 1000;

function leerCache(): { rate: number; date: string } | null {
  try {
    const crudo = window.localStorage.getItem(CLAVE_CACHE);
    if (!crudo) return null;
    const c = JSON.parse(crudo) as { rate?: number; date?: string; ts?: number };
    if (!c || !(Number(c.rate) > 0)) return null;
    if (!(Date.now() - Number(c.ts) < CACHE_MS)) return null;
    return { rate: Number(c.rate), date: String(c.date || '') };
  } catch {
    return null;
  }
}

function guardarCache(rate: number, date: string) {
  try {
    window.localStorage.setItem(CLAVE_CACHE, JSON.stringify({ rate, date, ts: Date.now() }));
  } catch {
    // Sin almacenamiento: se consulta cada vez.
  }
}

export async function fetchBcvRate(options?: { force?: boolean }): Promise<BcvRate> {
  if (!options?.force) {
    const cache = leerCache();
    if (cache) return { rate: cache.rate, date: cache.date, fromCache: true };
  }

  // 1) Fuente oficial (la misma de la app Android).
  try {
    const res = await fetch(URL_TASA, { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { current?: { usd?: number; date?: string } };
      const rate = Number(data?.current?.usd);
      const date = String(data?.current?.date || '');
      if (Number.isFinite(rate) && rate > 0) {
        guardarCache(rate, date);
        return { rate, date, fromCache: false };
      }
    }
  } catch {
    // Se intenta el respaldo.
  }

  // 2) Respaldo: el endpoint del propio sitio.
  try {
    const res = await fetch('/api/bcv-rate');
    if (res.ok) {
      const data = (await res.json()) as { ok?: boolean; bcvRateUsd?: number; date?: string; updatedAt?: string };
      const rate = Number(data?.bcvRateUsd);
      if (data?.ok && Number.isFinite(rate) && rate > 0) {
        const date = String(data.date || data.updatedAt || '');
        guardarCache(rate, date);
        return { rate, date, fromCache: false };
      }
    }
  } catch {
    // Sin respaldo.
  }

  throw new Error('No se pudo consultar la tasa oficial del BCV.');
}
