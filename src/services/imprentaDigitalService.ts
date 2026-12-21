import type { ImprentaDigitalConfig, Sale, SaleItem, StoreSettings } from '../types/models';

/**
 * Imprenta Digital: mismo contrato que usa la app Android
 * (app/src/main/java/com/example/data/repository/ImprentaDigitalRepository.kt).
 *
 * Endpoints: POST {base}/Autenticacion, /Emision, /EstadoDocumento y /Anular.
 * El navegador no llama a la API del proveedor directamente: pasa por
 * /api/imprenta/:endpoint (Pages Function), que valida la URL y reenvía.
 */

export type ImprentaErrorKind = 'sin_conexion' | 'rechazada' | 'sin_confirmar';

export interface ImprentaAuthResult {
  ok: boolean;
  token?: string;
  error?: string;
  kind?: ImprentaErrorKind;
}

export interface ImprentaEmisionResult {
  ok: boolean;
  numeroDocumento?: string;
  raw?: unknown;
  error?: string;
  kind?: ImprentaErrorKind;
}

export interface ImprentaEstadoResult {
  ok: boolean;
  estado?: 'EXISTE' | 'NO_EXISTE';
  raw?: unknown;
  error?: string;
}

/** Número de documento en la respuesta de la API, igual que leerNumeroDeRespuesta en la app. */
export function leerNumeroDeRespuesta(resp: unknown): string {
  if (!resp || typeof resp !== 'object') return '';
  const r = resp as Record<string, unknown>;
  const nested = (r.resultado as Record<string, unknown> | undefined)?.numeroDocumento;
  const candidates = [nested, r.NumeroDocumento, r.numeroDocumento, r.documento];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null && String(candidate).trim().length > 0) {
      return String(candidate).trim();
    }
  }
  return '';
}

function money(value: number, decimals = 2): string {
  const n = Number.isFinite(value) ? value : 0;
  return n.toFixed(decimals);
}

function fechaEmision(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function horaEmision(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

async function callImprentaProxy(
  endpoint: 'Autenticacion' | 'Emision' | 'EstadoDocumento',
  baseUrl: string,
  payload: Record<string, unknown>,
  token?: string
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  let res: Response;
  try {
    res = await fetch(`/api/imprenta/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl, token, payload }),
    });
  } catch (error) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: error instanceof Error ? error.message : 'Sin conexión con la Imprenta Digital.',
    };
  }
  let data: unknown = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    const message =
      (data as { error?: string } | null)?.error || `Imprenta Digital respondió HTTP ${res.status}`;
    return { ok: false, status: res.status, data, error: message };
  }
  return { ok: true, status: res.status, data };
}

function kindForStatus(status: number): ImprentaErrorKind {
  if (status === 0) return 'sin_conexion';
  if (status >= 400 && status < 500) return 'rechazada';
  return 'sin_confirmar';
}

export async function authenticateImprenta(config: ImprentaDigitalConfig): Promise<ImprentaAuthResult> {
  const baseUrl = config.baseUrl.trim();
  const usuario = config.usuario.trim();
  const clave = config.clave.trim();
  if (!baseUrl || !usuario || !clave) {
    return { ok: false, error: 'Completa URL base, usuario y clave de la Imprenta Digital.' };
  }
  const res = await callImprentaProxy('Autenticacion', baseUrl, { usuario, clave });
  if (!res.ok) {
    return { ok: false, error: res.error, kind: kindForStatus(res.status) };
  }
  const body = (res.data || {}) as Record<string, unknown>;
  const token = body.token ?? body.accessToken ?? body.access_token ?? body['access-token'];
  if (!token || String(token).trim().length === 0) {
    return { ok: false, error: 'La API respondió sin token de acceso.', kind: 'sin_confirmar' };
  }
  return { ok: true, token: String(token).trim() };
}

/** Construye el payload DocumentoElectronico tal como lo manda la app Android. */
export function buildDocumentoElectronico(params: {
  settings: StoreSettings;
  sale: Sale;
  items: SaleItem[];
  numeroDocumento: string;
  customerEmail?: string;
  customerPhone?: string;
}): Record<string, unknown> {
  const { settings, sale, items, numeroDocumento } = params;
  const rate = sale.rateBcv > 0.001 ? sale.rateBcv : 1;
  const fecha = fechaEmision(sale.timestamp);
  const hora = horaEmision(sale.timestamp);

  const baseTotal = items.reduce(
    (acc, it) => acc + (it.isTaxExempt ? it.priceUsd * it.quantity : (it.priceUsd / 1.16) * it.quantity),
    0
  );
  const descuento = Math.min(Math.max(sale.discountUsd || 0, 0), baseTotal);
  const factorDescuento = baseTotal > 0.0001 ? Math.min(Math.max((baseTotal - descuento) / baseTotal, 0), 1) : 1;

  const detalles = items.map((item, idx) => {
    const isExempt = item.isTaxExempt;
    const baseUnitaria = isExempt ? item.priceUsd : item.priceUsd / 1.16;
    const baseLinea = baseUnitaria * item.quantity;
    const baseNeta = baseLinea * factorDescuento;
    const descuentoLinea = baseLinea - baseNeta;
    const valorIva = isExempt ? 0 : baseNeta * 0.16;
    const totalItem = baseNeta + valorIva;
    return {
      NumeroLinea: String(idx + 1),
      CodigoCIIU: '0000',
      CodigoPLU: `PLU${item.productId}`,
      IndicadorBienoServicio: '1',
      Descripcion: item.productName.slice(0, 200),
      Cantidad: String(item.quantity),
      UnidadMedida: 'UNT',
      PrecioUnitario: money(baseUnitaria, 4),
      DescuentoMonto: money(descuentoLinea),
      RecargoMonto: '0.00',
      PrecioItem: money(baseLinea),
      PrecioAntesDescuento: money(baseLinea),
      CodigoImpuesto: isExempt ? 'E' : 'G',
      TasaIVA: isExempt ? '0' : '16',
      ValorIVA: money(valorIva),
      ValorTotalItem: money(totalItem),
      InfoAdicionalItem: [] as unknown[],
    };
  });

  const totalFiscalBs = (sale.baseTaxableUsd + sale.baseExemptUsd + sale.ivaUsd) * rate;

  const formasPago: Array<Record<string, string>> = [];
  if (sale.paymentCashUsd > 0.001) {
    formasPago.push({
      Descripcion: 'Efectivo Divisa',
      Fecha: fecha,
      Forma: '01',
      Monto: money(Math.max(0, sale.paymentCashUsd * rate - sale.igtfBs)),
      Moneda: 'VES',
      TipoCambio: money(rate, 4),
    });
  }
  if (sale.paymentMobileBs > 0.001) {
    formasPago.push({
      Descripcion: 'Pago Movil',
      Fecha: fecha,
      Forma: '02',
      Monto: money(sale.paymentMobileBs),
      Moneda: 'VES',
      TipoCambio: '0.0000',
    });
  }
  if (sale.paymentCardBs > 0.001) {
    formasPago.push({
      Descripcion: 'Tarjeta de Credito / Debito',
      Fecha: fecha,
      Forma: '03',
      Monto: money(sale.paymentCardBs),
      Moneda: 'VES',
      TipoCambio: '0.0000',
    });
  }
  if (formasPago.length === 0) {
    formasPago.push({
      Descripcion: 'Inmediato',
      Fecha: fecha,
      Forma: '01',
      Monto: money(totalFiscalBs),
      Moneda: 'VES',
      TipoCambio: money(rate, 4),
    });
  }

  const rawDoc = (sale.customerDocument || '').trim();
  const firstChar = rawDoc.slice(0, 1).toUpperCase();
  const tipoIdentificacion = ['V', 'E', 'J', 'G', 'P'].includes(firstChar) ? firstChar : 'V';
  const numeroIdentificacion = rawDoc.replace(/\D/g, '') || '12345678';
  const email =
    (params.customerEmail || '').trim() ||
    (settings.licensedClientEmail || '').trim() ||
    'facturacion@cajapos.com';
  const phone = (params.customerPhone || '').trim();

  return {
    DocumentoElectronico: {
      Encabezado: {
        IdentificacionDocumento: {
          TipoDocumento: '01',
          TipoTransaccion: '01',
          NumeroDocumento: numeroDocumento,
          FechaEmision: fecha,
          FechaVencimiento: fecha,
          HoraEmision: hora,
          TipoDePago: 'Inmediato',
          Serie: '',
          Sucursal: '0001',
          TipoDeVenta: 'Interna',
          Moneda: 'VES',
        },
        Vendedor: {
          Codigo: '001',
          Nombre: sale.cashierName || 'Cajero',
          NumCajero: sale.cashRegisterNumber || '01',
        },
        Comprador: {
          TipoIdentificacion: tipoIdentificacion,
          NumeroIdentificacion: numeroIdentificacion,
          RazonSocial: sale.customerName || 'Cliente Consumidor Final',
          Direccion: 'Dirección del Cliente',
          Pais: 'VE',
          Notificar: 'Si',
          Telefono: phone ? [phone] : [],
          Correo: [email],
        },
        Totales: {
          NroItems: String(items.length),
          MontoGravadoTotal: money(sale.baseTaxableUsd * rate),
          MontoExentoTotal: money(sale.baseExemptUsd * rate),
          MontoPercibidoTotal: '0.00',
          SubtotalAntesDescuento: money((sale.baseTaxableUsd + sale.baseExemptUsd) * rate),
          Subtotal: money((sale.baseTaxableUsd + sale.baseExemptUsd) * rate),
          TotalIVA: money(sale.ivaUsd * rate),
          MontoTotalConIVA: money(totalFiscalBs),
          TotalAPagar: money(totalFiscalBs),
          MontoEnLetras: 'Total en bolívares según factura fiscal',
          ImpuestosSubtotal: [
            {
              CodigoTotalImp: 'G',
              AlicuotaImp: '16.00',
              BaseImponibleImp: money(sale.baseTaxableUsd * rate),
              ValorTotalImp: money(sale.ivaUsd * rate),
            },
          ],
          FormasPago: formasPago,
        },
      },
      DetallesItems: detalles,
      InfoAdicional: [
        { Campo: 'Caja', Valor: sale.cashRegisterNumber || '01' },
        { Campo: 'TasaBCV', Valor: String(rate) },
        { Campo: 'IGTF', Valor: money(sale.igtfBs) },
      ],
    },
  };
}

export async function emitirFacturaFiscalImprenta(params: {
  config: ImprentaDigitalConfig;
  settings: StoreSettings;
  sale: Sale;
  items: SaleItem[];
  token: string;
  customerEmail?: string;
  customerPhone?: string;
}): Promise<ImprentaEmisionResult> {
  const { config, sale } = params;
  const numeroDocumento = (sale as unknown as { fiscalDocNumber?: string }).fiscalDocNumber?.trim() || '';
  if (!numeroDocumento) {
    return { ok: false, error: 'La venta no tiene número fiscal asignado.', kind: 'rechazada' };
  }
  const payload = buildDocumentoElectronico({
    settings: params.settings,
    sale,
    items: params.items,
    numeroDocumento,
    customerEmail: params.customerEmail,
    customerPhone: params.customerPhone,
  });
  const res = await callImprentaProxy('Emision', config.baseUrl.trim(), payload, params.token);
  if (!res.ok) {
    return { ok: false, error: res.error, kind: kindForStatus(res.status), raw: res.data };
  }
  return { ok: true, numeroDocumento: leerNumeroDeRespuesta(res.data) || numeroDocumento, raw: res.data };
}

export async function consultarEstadoDocumentoImprenta(params: {
  config: ImprentaDigitalConfig;
  token: string;
  numeroDocumento: string;
}): Promise<ImprentaEstadoResult> {
  const numero = params.numeroDocumento.trim();
  if (!numero) {
    return { ok: false, error: 'La venta no tiene número fiscal asignado.' };
  }
  const res = await callImprentaProxy(
    'EstadoDocumento',
    params.config.baseUrl.trim(),
    { serie: '', tipoDocumento: '01', numeroDocumento: numero },
    params.token
  );
  if (res.status === 400 || res.status === 404) {
    return { ok: true, estado: 'NO_EXISTE', raw: res.data };
  }
  if (!res.ok) {
    return { ok: false, error: res.error, raw: res.data };
  }
  const body = (res.data || {}) as Record<string, unknown>;
  return { ok: true, estado: body.resultado && typeof body.resultado === 'object' ? 'EXISTE' : 'NO_EXISTE', raw: res.data };
}
