/**
 * Generación de IDs canónicos de Firestore 100% interoperables con Android Cajapos / SmartPOS286.
 * Formato exacto:
 *   safeFirestoreId(prefix, raw) = "${prefix}_${slug}_${sha256_first8bytes_hex}"
 *   (o "${prefix}_${hex}" si el slug queda vacío)
 *   - slug: solo [a-zA-Z0-9_-], máx 48 chars
 *   - hash: primeros 8 bytes de SHA-256 (16 hex chars en minúscula)
 *   - longitud total: máx 128 chars
 */

const LOCAL_DEVICE_ID_KEY = 'smartpos286_local_device_id';

function slugifyCanonical(raw: string, maxLen = 48): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, maxLen);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Implementación síncrona ligera de respaldo (solo si WebCrypto no está disponible en algún entorno de test).
 */
function fallbackHashHex16(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(0, 16);
}

export async function sha256First8BytesHex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return bytesToHex(new Uint8Array(digest).subarray(0, 8));
  }
  return fallbackHashHex16(input);
}

export async function safeFirestoreId(prefix: string, raw: string): Promise<string> {
  const cleanPrefix = slugifyCanonical(prefix, 20) || 'id';
  const normalizedRaw = String(raw || '').trim();
  const hex = await sha256First8BytesHex(normalizedRaw);
  const slug = slugifyCanonical(normalizedRaw, 48);
  const combined = slug ? `${cleanPrefix}_${slug}_${hex}` : `${cleanPrefix}_${hex}`;
  return combined.slice(0, 128);
}

export async function licenseDocId(email: string): Promise<string> {
  return safeFirestoreId('lic', email.trim().toLowerCase());
}

export async function productDocId(code: string, name: string): Promise<string> {
  const cleanCode = (code || '').trim();
  if (/^[a-zA-Z0-9_-]{1,100}$/.test(cleanCode)) {
    return cleanCode;
  }
  return safeFirestoreId('p', cleanCode || name.trim().toLowerCase());
}

export function saleDocId(
  timestampMs: number,
  totalUsd: number,
  deviceId?: string,
  seq?: number
): string {
  const cents = Math.abs(Math.round((Number.isFinite(totalUsd) ? totalUsd : 0) * 100));
  const cleanDevice = deviceId
    ? `_${slugifyCanonical(deviceId, 20)}`
    : '';
  const cleanSeq = typeof seq === 'number' && Number.isFinite(seq) ? `_${Math.max(0, Math.floor(seq))}` : '';
  return `sale_${Math.floor(timestampMs)}_${cents}${cleanDevice}${cleanSeq}`.slice(0, 128);
}

export async function customerDocId(documentId: string, name: string): Promise<string> {
  const base = (documentId || '').trim().toUpperCase() || (name || '').trim().toLowerCase();
  return safeFirestoreId('cust', base);
}

function cleanDocNum(num: string): string {
  const cleaned = String(num || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .slice(0, 48);
  return cleaned || '0';
}

export function quoteDocId(quoteNumber: string, timestampMs: number): string {
  return `qt_${cleanDocNum(quoteNumber)}_${Math.floor(timestampMs)}`.slice(0, 128);
}

export function deliveryNoteDocId(noteNumber: string, timestampMs: number): string {
  return `dn_${cleanDocNum(noteNumber)}_${Math.floor(timestampMs)}`.slice(0, 128);
}

export function expenseDocId(timestampMs: number, amountUsd: number): string {
  const cents = Math.abs(Math.round((Number.isFinite(amountUsd) ? amountUsd : 0) * 100));
  return `exp_${Math.floor(timestampMs)}_${cents}`.slice(0, 128);
}

export async function supplierDocId(documentId: string, name: string): Promise<string> {
  const base = (documentId || '').trim().toUpperCase() || (name || '').trim().toLowerCase();
  return safeFirestoreId('sup', base);
}

export function purchaseInvoiceDocId(invoiceNumber: string, timestampMs: number): string {
  return `pi_${cleanDocNum(invoiceNumber)}_${Math.floor(timestampMs)}`.slice(0, 128);
}

export async function posUserDocId(username: string): Promise<string> {
  return safeFirestoreId('usr', username.trim().toLowerCase());
}

export function orderDocId(orderNumber: string | number, createdAtMs: number): string {
  return `ord_${cleanDocNum(String(orderNumber))}_${Math.floor(createdAtMs)}`.slice(0, 128);
}

export function orderItemDocId(orderCloudId: string, index: number): string {
  return `${orderCloudId}_${Math.max(0, Math.floor(index))}`.slice(0, 128);
}

export function getOrCreateLocalDeviceId(): string {
  try {
    const existing = localStorage.getItem(LOCAL_DEVICE_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,128}$/.test(existing)) {
      return existing;
    }
    const rand =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 14);
    const id = `web_${rand}`;
    localStorage.setItem(LOCAL_DEVICE_ID_KEY, id);
    return id;
  } catch {
    return `web_${Date.now().toString(36)}`;
  }
}

export function getDeviceModelLabel(): string {
  if (typeof navigator === 'undefined') return 'SmartPOS286 Web';
  const ua = navigator.userAgent || '';
  if (/Mobile|Android|iPhone|iPad/i.test(ua)) return 'SmartPOS286 Web Móvil';
  if (/Macintosh|Mac OS/i.test(ua)) return 'SmartPOS286 Web macOS';
  if (/Windows/i.test(ua)) return 'SmartPOS286 Web Windows';
  if (/Linux/i.test(ua)) return 'SmartPOS286 Web Linux';
  return 'SmartPOS286 Web Navegador';
}

/**
 * Normaliza teléfonos venezolanos para WhatsApp (https://wa.me/...):
 * - "0412-1234567" -> "584121234567"
 * - "+58 414 1234567" -> "584141234567"
 * - "4121234567" -> "584121234567"
 */
export function normalizeVenezuelanPhone(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('58') && digits.length >= 11) {
    return digits;
  }
  if (digits.startsWith('0') && digits.length === 11) {
    return `58${digits.slice(1)}`;
  }
  if (digits.length === 10 && digits.startsWith('4')) {
    return `58${digits}`;
  }
  return digits;
}

export function normalizeCatalogSlugSegment(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
