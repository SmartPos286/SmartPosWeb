import type { Sale, SaleItem, StoreSettings } from '../types/models';
import { authenticateImprenta, emitirFacturaFiscalImprenta } from './imprentaDigitalService';
import { getSupabaseClient } from './supabaseClient';

/**
 * Emisión fiscal de una venta en la Imprenta Digital.
 *
 * Orden (igual que la app Android): primero se pide el número de documento a un
 * contador por cuenta (así dos cajas no repiten), después se autentica y se emite,
 * y por último se guarda en la venta el número que devuelve la API.
 */

export type FiscalEmissionStatus = 'OFF' | 'EMITIDA' | 'PENDIENTE' | 'FALLIDA';

export interface FiscalEmissionResult {
  sale: Sale;
  status: FiscalEmissionStatus;
  error?: string;
}

let cachedToken: { token: string; baseUrl: string; at: number } = { token: '', baseUrl: '', at: 0 };

/** Correo del dueño de la cuenta, que es la llave del contador fiscal. */
export async function resolveOwnerEmail(): Promise<string> {
  const client = getSupabaseClient();
  if (!client) return '';
  try {
    const { data } = await client.auth.getSession();
    return (data.session?.user?.email || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

/** Pide el siguiente número de documento al contador de la cuenta (RPC atómica en Postgres). */
export async function nextFiscalNumber(ownerEmail: string): Promise<number | null> {
  const client = getSupabaseClient();
  const email = (ownerEmail || '').trim().toLowerCase();
  if (!client || !email) return null;
  try {
    const { data, error } = await client.rpc('next_fiscal_number', { p_owner_email: email });
    if (error) return null;
    const value = Number(data);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Descarta el token en cache (la API lo invalida o expira antes de las 11 h). */
export function clearImprentaToken(): void {
  cachedToken = { token: '', baseUrl: '', at: 0 };
}

async function getImprentaToken(settings: StoreSettings, forceNew = false): Promise<string | null> {
  const config = settings.imprentaDigital;
  if (!config) return null;
  const baseUrl = config.baseUrl.trim();
  const fresh =
    !forceNew && cachedToken.token && cachedToken.baseUrl === baseUrl && Date.now() - cachedToken.at < 11 * 60 * 60 * 1000;
  if (fresh) return cachedToken.token;
  const auth = await authenticateImprenta(config);
  if (!auth.ok || !auth.token) return null;
  cachedToken = { token: auth.token, baseUrl, at: Date.now() };
  return auth.token;
}

function formatFiscalNumber(value: number): string {
  return String(value).padStart(8, '0');
}

export async function emitFiscalSale(params: {
  settings: StoreSettings;
  sale: Sale;
  items: SaleItem[];
  ownerEmail?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
}): Promise<FiscalEmissionResult> {
  const { settings, sale, items } = params;
  const config = settings.imprentaDigital;
  if (!config?.enabled) {
    return { sale, status: 'OFF' };
  }
  if (sale.fiscalStatus === 'EMITIDA' && sale.fiscalDocNumber) {
    return { sale, status: 'EMITIDA' };
  }

  const ownerEmail = params.ownerEmail || (await resolveOwnerEmail());
  // Si la venta ya trae un numero reservado de un intento anterior, se reusa:
  // el contador no se consume otra vez y el documento conserva su numero.
  const numeroPrevio = String(sale.fiscalDocNumber || '').replace(/\D/g, '');
  const numero = numeroPrevio ? Number(numeroPrevio) : await nextFiscalNumber(ownerEmail);
  if (numero === null || !Number.isFinite(numero) || numero <= 0) {
    return {
      sale: { ...sale, fiscalStatus: 'FALLIDA', fiscalError: 'No se pudo obtener el número de documento fiscal de la cuenta.' },
      status: 'FALLIDA',
      error: 'No se pudo obtener el número de documento fiscal de la cuenta.',
    };
  }

  const withNumber: Sale = { ...sale, fiscalDocNumber: formatFiscalNumber(numero), fiscalStatus: 'PENDIENTE' };
  const token = await getImprentaToken(settings);
  if (!token) {
    return {
      sale: { ...withNumber, fiscalError: 'No se pudo autenticar en la Imprenta Digital.' },
      status: 'PENDIENTE',
      error: 'No se pudo autenticar en la Imprenta Digital.',
    };
  }

  const emitir = (authToken: string) =>
    emitirFacturaFiscalImprenta({
      config,
      settings,
      sale: withNumber,
      items,
      token: authToken,
      customerEmail: params.customerEmail,
      customerPhone: params.customerPhone,
      customerAddress: params.customerAddress,
    });

  let result = await emitir(token);
  // Token vencido o revocado: se descarta y se reintenta una vez con uno nuevo.
  if (!result.ok && (result.status === 401 || result.status === 403)) {
    clearImprentaToken();
    const freshToken = await getImprentaToken(settings, true);
    if (freshToken) result = await emitir(freshToken);
  }

  if (result.ok) {
    return {
      sale: {
        ...withNumber,
        fiscalDocNumber: result.numeroDocumento || withNumber.fiscalDocNumber,
        fiscalControlNumber: result.numeroControl || '',
        fiscalConsultUrl: result.urlConsulta || '',
        fiscalStatus: 'EMITIDA',
        fiscalPrinterName: result.imprenta || '',
        fiscalAuthorization: result.autorizado || '',
        fiscalSerie: result.serie || '',
        fiscalTipoDocumento: result.tipoDocumento || '',
        fiscalIssueDate: result.fechaAsignacion || '',
        fiscalIssueTime: result.horaAsignacion || '',
        fiscalControlDate: result.fechaAsignacionNumeroControl || '',
        fiscalControlTime: result.horaAsignacionNumeroControl || '',
        fiscalControlRange: result.rangoAsignado || '',
      },
      status: 'EMITIDA',
    };
  }
  return {
    sale: {
      ...withNumber,
      fiscalStatus: result.kind === 'rechazada' ? 'FALLIDA' : 'PENDIENTE',
      fiscalError: result.error || 'La imprenta digital no confirmó el documento.',
    },
    status: result.kind === 'rechazada' ? 'FALLIDA' : 'PENDIENTE',
    error: result.error,
  };
}
