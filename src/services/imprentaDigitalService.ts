import type { ImprentaDigitalConfig, Sale, SaleItem, StoreSettings } from '../types/models';
import { montoEnLetras } from '../utils/numberToWords';

/**
 * NOTA (auditoria contra la coleccion Postman de la imprenta): el flujo documentado
 * para amarrar el numero de control al numero de documento es /AsignarNumeraciones
 * antes de /Emision. Hoy no se usa: cada cliente tiene su propia cuenta de imprenta
 * y su propia numeracion, y el contador por cuenta alcanza. Si alguna imprenta de
 * cliente rechaza un documento por duplicado, el siguiente paso es ese endpoint
 * (reservar un rango por cuenta) y no tocar el contador.
 *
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
  numeroControl?: string;
  urlConsulta?: string;
  /** Datos de asignacion que devuelve la imprenta y que el documento fiscal muestra. */
  imprenta?: string;
  autorizado?: string;
  serie?: string;
  tipoDocumento?: string;
  fechaAsignacion?: string;
  horaAsignacion?: string;
  fechaAsignacionNumeroControl?: string;
  horaAsignacionNumeroControl?: string;
  rangoAsignado?: string;
  raw?: unknown;
  error?: string;
  kind?: ImprentaErrorKind;
  status?: number;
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

/** Número de control que asigna la imprenta, en la respuesta de emisión. */
export function leerNumeroControlDeRespuesta(resp: unknown): string {
  if (!resp || typeof resp !== 'object') return '';
  const r = resp as Record<string, unknown>;
  const nested = (r.resultado as Record<string, unknown> | undefined)?.numeroControl;
  const candidates = [nested, r.NumeroControl, r.numeroControl];
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null && String(candidate).trim().length > 0) {
      return String(candidate).trim();
    }
  }
  return '';
}

function leerUrlConsulta(resp: unknown): string {
  if (!resp || typeof resp !== 'object') return '';
  const r = resp as Record<string, unknown>;
  const nested = (r.resultado as Record<string, unknown> | undefined)?.urlConsulta;
  return typeof nested === 'string' ? nested.trim() : '';
}

function money(value: number, decimals = 2): string {
  const n = Number.isFinite(value) ? value : 0;
  return n.toFixed(decimals);
}

function round2(value: number): number {
  const n = Number.isFinite(value) ? value : 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** El API exige dd/MM/yyyy (rechaza yyyy-MM-dd con el código 0103). */
function fechaEmision(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** El API exige 12 horas "hh:mm:ss am/pm" en minúscula (rechaza 24 h con el código 0104). */
function horaEmision(ts: number): string {
  const d = new Date(ts);
  const hours = d.getHours();
  const suffix = hours >= 12 ? 'pm' : 'am';
  const h12 = hours % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')} ${suffix}`;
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
    const validaciones = Array.isArray(body.validaciones) ? (body.validaciones as unknown[]).map((v) => String(v)) : [];
    const mensaje = validaciones[0] || String(body.mensaje || 'La API respondio sin token de acceso.');
    return { ok: false, error: mensaje, kind: String(body.codigo || '') === '203' ? 'rechazada' : 'sin_confirmar' };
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
  customerAddress?: string;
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

  let baseGravadaBs = 0;
  let baseExentaBs = 0;
  let ivaTotalBs = 0;

  const detalles = items.map((item, idx) => {
    const isExempt = item.isTaxExempt;
    const baseUnitaria = isExempt ? item.priceUsd : item.priceUsd / 1.16;
    const baseLinea = baseUnitaria * item.quantity;
    const baseNeta = baseLinea * factorDescuento;
    const descuentoLinea = baseLinea - baseNeta;
    // La API valida que la suma de las bases de los ítems coincida con
    // ImpuestosSubtotal (error 1006), así que los ítems van en bolívares y se
    // redondean por línea; los totales se calculan sumando esas líneas.
    const baseNetaBs = round2(baseNeta * rate);
    const valorIvaBs = isExempt ? 0 : round2(baseNetaBs * 0.16);
    const totalItemBs = round2(baseNetaBs + valorIvaBs);
    if (isExempt) {
      baseExentaBs += baseNetaBs;
    } else {
      baseGravadaBs += baseNetaBs;
      ivaTotalBs += valorIvaBs;
    }
    return {
      numeroLinea: String(idx + 1),
      codigoCIIU: '0000',
      codigoPLU: `PLU${item.productId}`,
      indicadorBienoServicio: '1',
      descripcion: item.productName.slice(0, 200),
      cantidad: String(item.quantity),
      unidadMedida: 'UND',
      precioUnitario: money(baseUnitaria * rate, 4),
      descuentoMonto: money(descuentoLinea * rate),
      recargoMonto: '0.00',
      precioItem: money(baseNetaBs),
      precioAntesDescuento: money(baseNetaBs + descuentoLinea * rate),
      codigoImpuesto: isExempt ? 'E' : 'G',
      tasaIva: isExempt ? '0' : '16',
      valorIva: money(valorIvaBs),
      valorTotalItem: money(totalItemBs),
      infoAdicionalItem: [] as unknown[],
    };
  });

  const totalFiscalBs = round2(baseGravadaBs + baseExentaBs + ivaTotalBs);

  const formasPago: Array<Record<string, string>> = [];
  if (sale.paymentCashUsd > 0.001) {
    formasPago.push({
      descripcion: 'Efectivo Divisa',
      fecha,
      forma: '01',
      monto: money(Math.max(0, sale.paymentCashUsd * rate - sale.igtfBs)),
      moneda: 'VES',
      tipoCambio: '0.0000',
    });
  }
  if (sale.paymentMobileBs > 0.001) {
    formasPago.push({
      descripcion: 'Pago Movil',
      fecha,
      forma: '02',
      monto: money(sale.paymentMobileBs),
      moneda: 'VES',
      tipoCambio: '0.0000',
    });
  }
  if (sale.paymentCardBs > 0.001) {
    formasPago.push({
      descripcion: 'Tarjeta de Credito / Debito',
      fecha,
      forma: '03',
      monto: money(sale.paymentCardBs),
      moneda: 'VES',
      tipoCambio: '0.0000',
    });
  }
  if (formasPago.length === 0) {
    formasPago.push({
      descripcion: 'Inmediato',
      fecha,
      forma: '01',
      monto: money(totalFiscalBs),
      moneda: 'VES',
      tipoCambio: '0.0000',
    });
  }

  const rawDoc = (sale.customerDocument || '').trim();
  const firstChar = rawDoc.slice(0, 1).toUpperCase();
  const tipoIdentificacion = ['V', 'E', 'J', 'G', 'P'].includes(firstChar) ? firstChar : 'V';
  const numeroIdentificacion = rawDoc.replace(/\D/g, '') || '12345678';
  // La imprenta espera el correo del comprador. Nunca el del dueno de la cuenta
  // ni uno fijo: si el cliente no tiene correo, se manda la lista vacia.
  const email = (params.customerEmail || '').trim();
  const phone = (params.customerPhone || '').trim();
  // Venta a credito: la imprenta pide tipoDePago CREDITO y la fecha de vencimiento del credito.
  const esCredito = (sale.paymentCreditUsd || 0) > 0.001 && sale.creditDueDate > 0;
  const fechaVencimiento = esCredito ? fechaEmision(sale.creditDueDate) : fecha;

  return {
    documentoElectronico: {
      encabezado: {
        identificacionDocumento: {
          tipoDocumento: '01',
          numeroDocumento,
          tipoTransaccion: '01',
          fechaEmision: fecha,
          fechaVencimiento: fechaVencimiento,
          horaEmision: hora,
          tipoDePago: esCredito ? 'CREDITO' : 'Inmediato',
          serie: '',
          sucursal: '0001',
          tipoDeVenta: 'Interna',
          moneda: 'VES',
        },
        vendedor: {
          codigo: '001',
          nombre: sale.cashierName || 'Cajero',
          numCajero: sale.cashRegisterNumber || '01',
        },
        comprador: {
          tipoIdentificacion,
          numeroIdentificacion,
          razonSocial: sale.customerName || 'Cliente Consumidor Final',
          direccion: (params.customerAddress || '').trim() || 'Venezuela',
          pais: 'VE',
          notificar: 'Si',
          telefono: phone ? [phone] : [],
          correo: email ? [email] : [],
        },
        totales: {
          nroItems: String(items.length),
          montoGravadoTotal: money(baseGravadaBs),
          montoExentoTotal: money(baseExentaBs),
          montoPercibidoTotal: '0.00',
          subtotalAntesDescuento: money(baseGravadaBs + baseExentaBs),
          subtotal: money(baseGravadaBs + baseExentaBs),
          totalIVA: money(ivaTotalBs),
          montoTotalConIVA: money(totalFiscalBs),
          totalAPagar: money(totalFiscalBs),
          montoEnLetras: montoEnLetras(totalFiscalBs),
          impuestosSubtotal: [
            {
              codigoTotalImp: 'G',
              alicuotaImp: '16.00',
              baseImponibleImp: money(baseGravadaBs),
              valorTotalImp: money(ivaTotalBs),
            },
          ],
          otrosImpuestosSubtotal: null,
          formasPago,
        },
      },
      detallesItems: detalles,
      infoAdicional: [
        { campo: 'Caja', valor: sale.cashRegisterNumber || '01' },
        { campo: 'TasaBCV', valor: String(rate) },
        { campo: 'IGTF', valor: money(sale.igtfBs) },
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
  customerAddress?: string;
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
    customerAddress: params.customerAddress,
  });
  const res = await callImprentaProxy('Emision', config.baseUrl.trim(), payload, params.token);
  if (!res.ok) {
    return { ok: false, error: res.error, kind: kindForStatus(res.status), raw: res.data, status: res.status };
  }
  // La API responde HTTP 200 incluso cuando rechaza el documento: el veredicto
  // esta en "codigo" y en "validaciones" (p. ej. 203 + error 1006). Sin esto un
  // rechazo se guardaba como factura emitida sin numero de control.
  const data = (res.data || {}) as Record<string, unknown>;
  const codigo = data.codigo === undefined || data.codigo === null ? '' : String(data.codigo).trim();
  const resultado = (data.resultado && typeof data.resultado === 'object' ? data.resultado : null) as
    | Record<string, unknown>
    | null;
  if (codigo && codigo !== '200') {
    const validaciones = Array.isArray(data.validaciones) ? (data.validaciones as unknown[]).map((v) => String(v)) : [];
    const mensaje = validaciones[0] || String(data.mensaje || 'La imprenta digital rechazo el documento.');
    // 203 es rechazo con validaciones (la documentacion solo define 200 y 203).
    // Cualquier otro codigo se deja como "sin confirmar" para reintentar.
    return { ok: false, error: mensaje, kind: codigo === '203' ? 'rechazada' : 'sin_confirmar', raw: res.data, status: res.status };
  }
  if (!resultado) {
    return {
      ok: false,
      error: String(data.mensaje || 'La imprenta digital respondio sin los datos del documento.'),
      kind: 'sin_confirmar',
      raw: res.data,
    };
  }
  const texto = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());
  return {
    ok: true,
    numeroDocumento: leerNumeroDeRespuesta(res.data) || numeroDocumento,
    numeroControl: leerNumeroControlDeRespuesta(res.data),
    urlConsulta: leerUrlConsulta(res.data),
    imprenta: texto(resultado.imprentaDigital),
    autorizado: texto(resultado.autorizado),
    serie: texto(resultado.serie),
    tipoDocumento: texto(resultado.tipoDocumento),
    fechaAsignacion: texto(resultado.fechaAsignacion),
    horaAsignacion: texto(resultado.horaAsignacion),
    fechaAsignacionNumeroControl: texto(resultado.fechaAsignacionNumeroControl),
    horaAsignacionNumeroControl: texto(resultado.horaAsignacionNumeroControl),
    rangoAsignado: texto(resultado.rangoAsignado),
    raw: res.data,
    status: res.status,
  };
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
