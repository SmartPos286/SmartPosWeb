/**
 * Proxy de Imprenta Digital (Cloudflare Pages Function).
 * Existe para que el navegador no tenga que llamar a la API del proveedor con CORS,
 * y para que la clave y el token no viajen a dominios arbitrarios: solo se permite
 * reenviar a una URL pública https/http, con una lista blanca de endpoints.
 *
 * Contrato idéntico al que usa la app Android: POST {base}/Autenticacion,
 * /Emision, /EstadoDocumento y /Anular.
 */

const ALLOWED_ENDPOINTS = new Set(['Autenticacion', 'Emision', 'EstadoDocumento', 'Anular']);

interface Env {
  [key: string]: unknown;
}

function isSafeExternalUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const endpoint = String((context.params as { path?: string[] }).path?.[0] || '');
  if (!ALLOWED_ENDPOINTS.has(endpoint)) {
    return json({ error: 'Endpoint de Imprenta Digital no permitido.' }, 400);
  }

  let body: { baseUrl?: string; token?: string; payload?: unknown };
  try {
    body = (await context.request.json()) as { baseUrl?: string; token?: string; payload?: unknown };
  } catch {
    return json({ error: 'Cuerpo de la petición inválido.' }, 400);
  }

  const parsedBase = isSafeExternalUrl(String(body.baseUrl || '').trim());
  if (!parsedBase) {
    return json({ error: 'URL base de Imprenta Digital inválida o no permitida.' }, 400);
  }

  const targetUrl = `${parsedBase.toString().replace(/\/+$/, '')}/${endpoint}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (body.token && typeof body.token === 'string') {
    const token = body.token.trim();
    headers.Authorization = token.toLowerCase().startsWith('bearer ') ? token : `Bearer ${token}`;
  }

  try {
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body.payload ?? {}),
      signal: AbortSignal.timeout(12000),
    });
    const text = await upstream.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    return json(data, upstream.status);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error conectando con Imprenta Digital';
    return json({ error: message }, 502);
  }
};

export const onRequest: PagesFunction<Env> = async (context) => {
  if (context.request.method !== 'POST') {
    return json({ error: 'Método no permitido.' }, 405);
  }
  return onRequestPost(context);
};
