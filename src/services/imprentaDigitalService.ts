import type { ImprentaDigitalConfig, Sale, SaleItem, StoreSettings } from '../types/models';

export interface ImprentaAuthResult {
  ok: boolean;
  token?: string;
  error?: string;
}

export interface ImprentaEmisionResult {
  ok: boolean;
  numeroDocumento?: string;
  raw?: unknown;
  error?: string;
}

/**
 * Extrae el correlativo fiscal priorizando `resp.resultado.numeroDocumento`
 * con fallbacks a `NumeroDocumento`, `numeroDocumento`, `documento`.
 */
export function extractCorrelativeNumber(resp: unknown): string {
  if (!resp || typeof resp !== 'object') return '';
  const r = resp as Record<string, any>;
  const candidates = [
    r.resultado?.numeroDocumento,
    r.resultado?.NumeroDocumento,
    r.NumeroDocumento,
    r.numeroDocumento,
    r.documento,
  ];
  for (const c of candidates) {
    if (c !== undefined && c !== null && String(c).trim().length > 0) {
      return String(c).trim();
    }
  }
  return '';
}

async function callImprentaProxy(
  endpoint: 'Autenticacion' | 'Emision' | 'EstadoDocumento' | 'Anular',
  baseUrl: string,
  payload: Record<string, unknown>,
  token?: string
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const res = await fetch(`/api/imprenta/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseUrl, token, payload }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      data,
      error: data?.error || `Imprenta Digital respondió HTTP ${res.status}`,
    };
  }
  return { ok: true, status: res.status, data };
}

export async function authenticateImprenta(config: ImprentaDigitalConfig): Promise<ImprentaAuthResult> {
  if (!config.baseUrl.trim() || !config.usuario.trim() || !config.clave.trim()) {
    return { ok: false, error: 'Completa URL base, usuario y clave de la Imprenta Digital.' };
  }
  try {
    const res = await callImprentaProxy('Autenticacion', config.baseUrl.trim(), {
      usuario: config.usuario.trim(),
      clave: config.clave.trim(),
    });
    if (!res.ok) return { ok: false, error: res.error };
    const token =
      res.data?.token ||
      res.data?.resultado?.token ||
      res.data?.access_token ||
      '';
    if (!token) return { ok: false, error: 'La respuesta de Autenticación no incluyó un token Bearer.' };
    return { ok: true, token: String(token) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error de red con Imprenta Digital.' };
  }
}

export async function emitirDocumentoImprenta(params: {
  config: ImprentaDigitalConfig;
  settings: StoreSettings;
  sale: Sale;
  items: SaleItem[];
  token: string;
}): Promise<ImprentaEmisionResult> {
  const { config, settings, sale, items, token } = params;
  const rate = sale.rateBcv > 0 ? sale.rateBcv : 1;

  const payload = {
    serie: config.serie || 'A',
    tipoDocumento: '01',
    emisor: {
      rif: settings.storeRif,
      razonSocial: settings.storeName,
      direccion: settings.storeAddress,
      telefono: settings.storePhone,
    },
    comprador: {
      documento: sale.customerDocument,
      nombre: sale.customerName,
    },
    moneda: 'VES',
    tasaCambio: rate,
    baseImponible: Number((sale.baseTaxableUsd * rate).toFixed(2)),
    baseExenta: Number((sale.baseExemptUsd * rate).toFixed(2)),
    iva: Number((sale.ivaUsd * rate).toFixed(2)),
    igtf: Number((sale.igtfBs || sale.igtfUsd * rate).toFixed(2)),
    total: Number((sale.totalBs || sale.totalUsd * rate).toFixed(2)),
    items: items.map((it) => ({
      codigo: String(it.productId),
      descripcion: it.productName,
      cantidad: it.quantity,
      precioUnitario: Number((it.priceUsd * rate).toFixed(2)),
      exento: Boolean(it.isTaxExempt),
    })),
  };

  try {
    const res = await callImprentaProxy('Emision', config.baseUrl.trim(), payload, token);
    if (!res.ok) return { ok: false, error: res.error, raw: res.data };
    const numeroDocumento = extractCorrelativeNumber(res.data);
    return { ok: true, numeroDocumento, raw: res.data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error al emitir documento fiscal.' };
  }
}

export async function consultarEstadoImprenta(
  config: ImprentaDigitalConfig,
  token: string,
  numeroDocumento: string
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  try {
    const res = await callImprentaProxy(
      'EstadoDocumento',
      config.baseUrl.trim(),
      { serie: config.serie || 'A', numeroDocumento },
      token
    );
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error consultando estado fiscal.' };
  }
}

export async function anularDocumentoImprenta(
  config: ImprentaDigitalConfig,
  token: string,
  numeroDocumento: string,
  motivo: string
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  try {
    const res = await callImprentaProxy(
      'Anular',
      config.baseUrl.trim(),
      { serie: config.serie || 'A', numeroDocumento, motivo },
      token
    );
    return res.ok ? { ok: true, data: res.data } : { ok: false, error: res.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error anulando documento fiscal.' };
  }
}
