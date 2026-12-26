import type {
  AccountLicense,
  CasheaSettlement,
  CatalogStateIndex,
  Customer,
  DeliveryNote,
  DeliveryNoteItem,
  DeviceRecord,
  Expense,
  ImprentaDigitalConfig,
  Order,
  OrderItem,
  OrderPaymentStatus,
  OrderStatus,
  PosTerminalRecord,
  Product,
  PurchaseInvoice,
  Quote,
  QuoteItem,
  Sale,
  SaleItem,
  StoreSettings,
  Supplier,
  User,
} from '../types/models';
import {
  deliveryNoteDocId,
  getDeviceModelLabel,
  getOrCreateLocalDeviceId,
  orderDocId,
  posUserDocId,
  productDocId,
  saleDocId,
} from '../utils/canonicalIds';
import { parseComboComponents, round2 } from '../utils/currencyMath';
import {
  decryptPayloadToPackage,
  encryptBackupPackageToBase64,
  getAccountBackupPassphrase,
  type EncryptedPosBackupPackage,
} from '../utils/encryptedBackup';
import { isGlobalLicenseAdmin } from '../utils/permissions';
import {
  fetchCasheaSettlementsFromSupabase,
  fetchCustomersFromSupabase,
  fetchExpensesFromSupabase,
  fetchPurchaseInvoicesFromSupabase,
  fetchQuotesFromSupabase,
  fetchSuppliersFromSupabase,
  fetchTerminalRecordsFromSupabase,
  type CloudQuoteItemDoc,
} from './supabaseBusinessSync';
import {
  getSupabaseClient,
  mapSupabaseUser,
  requireSupabaseClient,
  type CloudUser,
} from './supabaseClient';

/**
 * Motor de autenticación, sincronización en tiempo real, licencias y respaldos
 * cifrados AES-256-GCM conectado al esquema real de Supabase (PostgREST + Auth + Realtime):
 *
 * - public.user_licenses            (PK: googleAccount)
 * - public.pos_products             (PK: id)
 * - public.pos_sales                (PK: id)
 * - public.pos_sale_items           (PK: id, FK: saleId -> pos_sales.id)
 * - public.pos_delivery_notes       (PK: id)
 * - public.pos_delivery_note_items  (PK: id, FK: deliveryNoteId -> pos_delivery_notes.id)
 * - public.pos_devices              (PK: id)
 * - public.pos_backups              (PK: ownerEmail)
 * - public.company_backups          (PK: googleAccount)
 * - public.user_backups             (PK: id uuid)
 * - public.stock_operations         (PK: id_operacion)
 * - public.negocios / productos / pedidos (catálogo y pedidos SmartList286)
 */

const VALID_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDIENTE: ['EN_REVISION', 'CANCELADO'],
  EN_REVISION: ['ENTREGADO', 'CANCELADO'],
  ENTREGADO: [],
  CANCELADO: [],
};

const VALID_PAYMENT_TRANSITIONS: Record<OrderPaymentStatus, OrderPaymentStatus[]> = {
  POR_COBRAR: ['COBRADO'],
  COBRADO: [],
};

const ORDER_STATUS_TO_DB: Record<OrderStatus, string> = {
  PENDIENTE: 'pendiente',
  EN_REVISION: 'en_revision',
  ENTREGADO: 'entregado',
  CANCELADO: 'cancelado',
};

const ORDER_STATUS_FROM_DB: Record<string, OrderStatus> = {
  pendiente: 'PENDIENTE',
  en_revision: 'EN_REVISION',
  entregado: 'ENTREGADO',
  cancelado: 'CANCELADO',
  anulado: 'CANCELADO',
  ANULADO: 'CANCELADO',
  cobrado: 'ENTREGADO',
  COBRADO: 'ENTREGADO',
  listo: 'ENTREGADO',
  PENDIENTE: 'PENDIENTE',
  EN_REVISION: 'EN_REVISION',
  ENTREGADO: 'ENTREGADO',
  CANCELADO: 'CANCELADO',
};

let cachedSessionEmail = '';

async function resolveOwnerContext(uid: string): Promise<{ uid: string; email: string }> {
  if (cachedSessionEmail) {
    return { uid, email: cachedSessionEmail };
  }
  const client = getSupabaseClient();
  if (!client) {
    return { uid, email: '' };
  }
  try {
    const { data } = await client.auth.getSession();
    const sessionUser = data.session?.user;
    const email = (sessionUser?.email || '').trim().toLowerCase();
    if (email) cachedSessionEmail = email;
    return {
      uid: sessionUser?.id || uid,
      email,
    };
  } catch {
    return { uid, email: '' };
  }
}

export interface CloudBackupPayload {
  settings: StoreSettings;
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  sales: Sale[];
  saleItems: SaleItem[];
  quotes: Quote[];
  quoteItems: QuoteItem[];
  deliveryNotes: DeliveryNote[];
  deliveryNoteItems: DeliveryNoteItem[];
  expenses: Expense[];
  casheaSettlements: CasheaSettlement[];
  posTerminalRecords: PosTerminalRecord[];
  purchaseInvoices: PurchaseInvoice[];
}

export interface CloudWorkspaceSummary {
  storeName: string;
  storeRif: string;
  bcvRate: number;
  licenseType: string;
  productsCount: number;
  salesCount: number;
  customersCount: number;
  updatedAtIso: string;
}

export interface CloudBackupInstanceMeta {
  id: string;
  label: string;
  storeName: string;
  storeRif: string;
  productsCount: number;
  salesCount: number;
  customersCount: number;
  updatedAtIso: string;
}

export interface DirectEncryptedBackupMeta {
  id: string;
  googleEmail: string;
  storeName: string;
  storeRif: string;
  deviceId: string;
  deviceModel: string;
  exportedAtMs: number;
  productsCount: number;
  salesCount: number;
  formatVersion: number;
  updatedAtIso: string;
}

export interface DirectEncryptedBackupDoc extends DirectEncryptedBackupMeta {
  encryptedPayload: string;
}

export interface CloudCompanyProfile {
  ownerEmail: string;
  ownerUid: string;
  storeName: string;
  storeRif: string;
  storePhone: string;
  storeAddress: string;
  bcvRate: number;
  minProfitMarginEnabled: boolean;
  minProfitMarginPercent: number;
  /** Descuento por pago en divisas (0-100). Se resta; el IGTF se suma aparte. */
  divisasDiscountPct: number;
  cashRegisterCommissionEnabled: boolean;
  commissionEnabledRegisters: string;
  isCompanyRegistered: boolean;
  companyRegisteredAt: number;
  fiscalNextNumber: number;
  /** Logo de la tienda como data URL. Vive en su propia columna para que el
   *  perfil no lo pise cuando se guarda desde cualquiera de las dos apps. */
  logoDataUrl: string;
  logoUpdatedAtMs: number;
  updatedAtIso: string;
}

export class InsufficientSupabaseStockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientSupabaseStockError';
  }
}

export class DuplicateSupabaseProductError extends Error {
  existingProduct?: Product;
  constructor(message: string, existingProduct?: Product) {
    super(message);
    this.name = 'DuplicateSupabaseProductError';
    this.existingProduct = existingProduct;
  }
}

export interface CloudSaleItemDoc {
  id: string;
  saleCloudId: string;
  productCloudId: string;
  productName: string;
  quantity: number;
  priceUsd: number;
  taxExempt: boolean;
  commissionUsd: number;
}

export interface CloudDeliveryNoteItemDoc {
  id: string;
  deliveryNoteCloudId: string;
  productCloudId: string;
  productName: string;
  quantity: number;
  priceUsd: number;
}

export interface LicenseAccessCheckResult {
  allowed: boolean;
  isAdmin: boolean;
  license: AccountLicense | null;
  reason?: 'NO_EMAIL' | 'NOT_FOUND' | 'INACTIVE' | 'EXPIRED' | 'DISABLED' | 'PERMISSION_DENIED' | 'NETWORK_ERROR';
  message?: string;
}

export interface RealtimeSyncHandle {
  stopSync: () => void;
}

export function sanitizeInstanceId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'latest';
}

function isoToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const t = Date.parse(val);
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}

function normalizeLicenseStatus(raw: unknown): AccountLicense['status'] {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'ACTIVE' || upper === 'EXPIRED' || upper === 'DISABLED' || upper === 'LIMITED') {
    return upper;
  }
  return 'LIMITED';
}

function mapRowToLicense(row: Record<string, any>): AccountLicense {
  const email = String(row.googleAccount || '').trim().toLowerCase();
  const status = normalizeLicenseStatus(row.status);
  const expiryTimestampMs = Number(row.expiryTimestamp || 0) || isoToMs(row.expirationDateIso);
  const isExpiredByDate = expiryTimestampMs > 0 && expiryTimestampMs <= Date.now();
  const effectiveStatus: AccountLicense['status'] =
    status === 'ACTIVE' && isExpiredByDate ? 'EXPIRED' : status;
  const active = effectiveStatus === 'ACTIVE';

  return {
    id: String(row.googleAccount || email),
    email,
    ownerUid: String(row.user_id || ''),
    active,
    status: effectiveStatus,
    planCode: active ? 'CUSTOM' : 'NONE',
    planLabel: String(row.licenseKey || (active ? 'Licencia Activa' : 'Prueba Limitada')),
    durationMonths: 0,
    activatedAtMs: isoToMs(row.activatedAtIso),
    expiryTimestampMs,
    unlimitedInventory: active,
    customProductLimit: active ? 0 : 10,
    unlimitedDailyInvoices: active,
    customDailyInvoiceLimit: active ? 0 : 5,
    maxDevices: undefined,
    fullTime: active && expiryTimestampMs === 0,
    notes: String(row.storeName || row.licenseKey || ''),
    updatedByEmail: '',
    assistantMode: (String(row.assistantMode || 'OFF').toUpperCase() as AccountLicense['assistantMode']) || 'OFF',
    assistantWebSearch: Boolean(row.assistantWebSearch),
    assistantDailyTurns: Number(row.assistantDailyTurns ?? 0),
    assistantDailyLiveMinutes: Number(row.assistantDailyLiveMinutes ?? 0),
    assistantTurnsPerMinute: Number(row.assistantTurnsPerMinute ?? 5),
    assistantRoles: String(row.assistantRoles || 'ADMIN,SUPERVISOR'),
    assistantWhenExhausted:
      (String(row.assistantWhenExhausted || 'LOCAL').toUpperCase() as AccountLicense['assistantWhenExhausted']) ||
      'LOCAL',
    ordersEnabled: Boolean(row.ordersEnabled),
    ordersLabel: String(row.ordersLabel || 'Pedidos'),
    ordersRoles: String(row.ordersRoles || 'ADMIN,SUPERVISOR,CASHIER'),
    catalogEnabled: row.catalogEnabled === true ? true : row.catalogEnabled === false ? false : null,
    catalogLabel: typeof row.catalogLabel === 'string' ? row.catalogLabel : null,
    catalogRoles: typeof row.catalogRoles === 'string' ? row.catalogRoles : null,
    createdAtMs: isoToMs(row.created_at),
    updatedAtMs: Number(row.lastCheckedAt || 0) || isoToMs(row.created_at),
  };
}

function mapRowToProduct(row: Record<string, any>): Product {
  return {
    id: 0,
    cloudId: String(row.id || ''),
    code: String(row.code || ''),
    name: String(row.name || ''),
    category: String(row.category || 'General'),
    priceUsd: Number(row.priceUsd || 0),
    stock: Number(row.stock || 0),
    costPriceUsd: Number(row.costPriceUsd || 0),
    invoiceNumber: String(row.invoiceNumber || ''),
    isTaxExempt: Boolean(row.isTaxExempt),
    hasCommission: Boolean(row.hasCommission),
    commissionPercentage: Number(row.commissionPercentage || 0),
    commissionAmountUsd: Number(row.commissionAmountUsd || 0),
    isRecipe: Boolean(row.isRecipe),
    isCombo: Boolean(row.isCombo),
    comboItemsJson: String(row.comboItemsJson || ''),
    allowDecimalQuantity: Boolean(row.allowDecimalQuantity),
    isPriceModifiable: Boolean(row.isPriceModifiable),
    wholesalePriceUsd: Number(row.wholesalePriceUsd || 0),
    aisleNumber: String(row.aisleNumber || ''),
    aisleQuantity: Number(row.aisleQuantity || 0),
    depotQuantity: Number(row.depotQuantity || 0),
    counterQuantity: Number(row.counterQuantity || 0),
    minStockAlertQuantity: Number(row.minStockAlertQuantity ?? 5),
    isLowStockAlertEnabled: Boolean(row.isLowStockAlertEnabled ?? true),
  };
}

function mapRowToSale(row: Record<string, any>): Sale {
  return {
    id: 0,
    cloudId: String(row.id || ''),
    deviceId: String(row.createdByDevice || ''),
    syncStatus: 'SINCRONIZADO',
    customerName: String(row.customerName || 'Consumidor Final'),
    customerDocument: String(row.customerDocument || 'V-00000000'),
    timestamp: Number(row.timestamp || Date.now()),
    rateBcv: Number(row.rateBcv || 1),
    totalUsd: Number(row.totalUsd || 0),
    totalBs: Number(row.totalBs || 0),
    paymentCashUsd: Number(row.paymentCashUsd || 0),
    paymentMobileBs: Number(row.paymentMobileBs || 0),
    paymentCardBs: Number(row.paymentCardBs || 0),
    paymentCreditUsd: Number(row.paymentCreditUsd || 0),
    paymentCasheaUsd: Number(row.paymentCasheaUsd || 0),
    isCreditPaid: Boolean(row.isCreditPaid),
    creditPaidAmountUsd: Number(row.creditPaidAmountUsd || 0),
    creditDueDate: Number(row.creditDueDate || 0),
    creditNotes: String(row.creditNotes || ''),
    igtfUsd: Number(row.igtfUsd || 0),
    igtfBs: Number(row.igtfBs || 0),
    baseTaxableUsd: Number(row.baseTaxableUsd || 0),
    baseExemptUsd: Number(row.baseExemptUsd || 0),
    ivaUsd: Number(row.ivaUsd || 0),
    discountUsd: Number(row.discountUsd || 0),
    cashierName: String(row.cashierName || 'Sistema'),
    cashRegisterNumber: String(row.cashRegisterNumber || '01'),
    totalCommissionUsd: Number(row.totalCommissionUsd || 0),
    retencionIvaUsd: Number(row.retencionIvaUsd || 0),
    retencionIvaPercentage: Number(row.retencionIvaPercentage || 0),
    retencionIslrUsd: Number(row.retencionIslrUsd || 0),
    retencionIslrPercentage: Number(row.retencionIslrPercentage || 0),
    withholdingVoucherNumber: String(row.withholdingVoucherNumber || ''),
    withholdingStatus: (row.withholdingStatus as Sale['withholdingStatus']) || 'SIN_RETENCION',
    fiscalStatus: (row.fiscalStatus as Sale['fiscalStatus']) || undefined,
    fiscalDocNumber: String(row.fiscalDocNumber || '') || undefined,
    fiscalError: String(row.fiscalError || '') || undefined,
    anulada: Boolean(row.anulada),
  };
}

function mapRowToDeliveryNote(row: Record<string, any>): DeliveryNote {
  return {
    id: 0,
    cloudId: String(row.id || ''),
    syncStatus: 'SINCRONIZADO',
    noteNumber: String(row.noteNumber || ''),
    customerName: String(row.customerName || ''),
    customerDocument: String(row.customerDocument || ''),
    recipientName: String(row.recipientName || ''),
    reasonOrObservation: String(row.reasonOrObservation || ''),
    timestamp: Number(row.timestamp || Date.now()),
    totalEstimatedUsd: Number(row.totalEstimatedUsd || 0),
    totalEstimatedBs: Number(row.totalEstimatedBs || 0),
    rateBcv: Number(row.rateBcv || 1),
    status: (row.status as DeliveryNote['status']) || 'ENTREGADO',
    cashierName: String(row.cashierName || ''),
    cashRegisterNumber: String(row.cashRegisterNumber || '01'),
    displayCurrency: (row.displayCurrency as DeliveryNote['displayCurrency']) || 'USD',
  };
}

function mapPedidoToOrder(row: Record<string, any>, idx: number): { order: Order; items: OrderItem[] } {
  const statusKey = String(row.estado || 'pendiente');
  const orderId = idx + 1;
  const createdMs = isoToMs(row.creado) || Date.now();
  const totalUsd = Number(row.total || 0);
  const rawDetalle = Array.isArray(row.detalle) ? row.detalle : [];
  const items: OrderItem[] = rawDetalle.map((d: any, i: number) => ({
    id: i + 1,
    orderId,
    productId: 0,
    productCloudId: String(d?.origen_id || d?.productCloudId || d?.id || ''),
    productName: String(d?.nombre || d?.productName || 'Producto'),
    quantity: Number(d?.cantidad ?? d?.quantity ?? 1),
    priceUsd: Number(d?.precio ?? d?.priceUsd ?? 0),
    isTaxExempt: Boolean(d?.isTaxExempt ?? false),
  }));

  const order: Order = {
    id: orderId,
    cloudId: String(row.id || ''),
    orderNumber: String(row.id || `PED-${idx + 1}`).slice(0, 12).toUpperCase(),
    origin: 'CATALOGO',
    status: ORDER_STATUS_FROM_DB[statusKey] || 'PENDIENTE',
    customerName: String(row.nombre || '').trim() || (row.nota ? 'Pedido Catálogo' : 'Consumidor Final'),
    customerDocument: String(row.cedula || ''),
    customerPhone: String(row.telefono || ''),
    customerEmail: String(row.correo || ''),
    notes: String(row.nota || ''),
    discountUsd: Number(row.descuento_usd || 0),
    discountPct: Number(row.descuento_pct || 0),
    rateBcv: 1,
    totalUsd,
    totalBs: totalUsd,
    cashierName: 'Catálogo',
    deviceId: 'smartlist286',
    createdAtMs: createdMs,
    updatedAtMs: createdMs,
    saleCloudId: row.factura_id ? String(row.factura_id) : undefined,
    invoicedAtMs: row.cobrado_en ? isoToMs(row.cobrado_en) : undefined,
    // Un pedido puede venir ya cobrado aunque no tenga factura vinculada (estado
    // "cobrado" del panel de la tienda): si no, la web lo vuelve a ofrecer para cobrar.
    paymentStatus:
      row.factura_id || String(row.estado || '').trim().toLowerCase() === 'cobrado'
        ? 'COBRADO'
        : 'POR_COBRAR',
  };
  return { order, items };
}

function mapRowToPosBackup(row: Record<string, any>): DirectEncryptedBackupDoc {
  return {
    id: 'latest',
    googleEmail: String(row.ownerEmail || ''),
    storeName: 'SmartPOS286',
    storeRif: '',
    deviceId: String(row.deviceId || 'desconocido'),
    deviceModel: String(row.deviceModel || 'Terminal'),
    exportedAtMs: Number(row.exportedAtMs || 0),
    productsCount: Number(row.productsCount || 0),
    salesCount: Number(row.salesCount || 0),
    formatVersion: Number(row.formatVersion || 2),
    encryptedPayload: String(row.encryptedPayload || ''),
    updatedAtIso: String(row.updatedAt || new Date().toISOString()),
  };
}

// =========================================================================
// AUTENTICACIÓN CON SUPABASE
// =========================================================================

export async function testSupabaseConnection(): Promise<{ ok: boolean; statusText: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      ok: false,
      statusText: 'Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_KEY',
    };
  }
  try {
    const { error } = await client.auth.getSession();
    if (error) {
      return { ok: false, statusText: `Error Supabase: ${error.message}` };
    }
    return { ok: true, statusText: 'Conectado a Supabase' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, statusText: msg };
  }
}

export function onSupabaseAuthStateChanged(
  callback: (user: CloudUser | null) => void
): () => void {
  const client = getSupabaseClient();
  if (!client) {
    callback(null);
    return () => undefined;
  }

  void client.auth.getSession().then(({ data }) => {
    const mapped = mapSupabaseUser(data.session?.user);
    cachedSessionEmail = (mapped?.email || '').trim().toLowerCase();
    callback(mapped);
  });

  const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
    const mapped = mapSupabaseUser(session?.user);
    cachedSessionEmail = (mapped?.email || '').trim().toLowerCase();
    callback(mapped);
  });

  return () => {
    listener.subscription.unsubscribe();
  };
}

export async function signInWithSupabaseEmail(email: string, password: string): Promise<CloudUser> {
  const client = requireSupabaseClient();
  const normalized = email.trim().toLowerCase();
  const { data, error } = await client.auth.signInWithPassword({
    email: normalized,
    password,
  });
  if (error || !data.user) {
    throw new Error(error?.message || 'Correo o contraseña incorrectos.');
  }
  const mapped = mapSupabaseUser(data.user);
  if (!mapped) throw new Error('No se pudo obtener la sesión del usuario.');
  cachedSessionEmail = (mapped.email || normalized).trim().toLowerCase();
  return mapped;
}

export async function signUpWithSupabaseEmail(
  email: string,
  password: string
): Promise<{ user: CloudUser | null; needsEmailConfirmation: boolean }> {
  const client = requireSupabaseClient();
  const normalized = email.trim().toLowerCase();
  const { data, error } = await client.auth.signUp({
    email: normalized,
    password,
  });
  if (error) {
    throw new Error(error.message || 'No se pudo registrar la cuenta en Supabase.');
  }
  const needsEmailConfirmation = !data.session;
  const user = data.session ? mapSupabaseUser(data.user) : null;
  if (user?.email) cachedSessionEmail = user.email.trim().toLowerCase();
  return { user, needsEmailConfirmation };
}

export async function signOutSupabase(): Promise<void> {
  cachedSessionEmail = '';
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut();
}

// =========================================================================
// ADMIN Y LICENCIAS (public.user_licenses)
// =========================================================================

export async function checkIsAdminDoc(_uid: string): Promise<boolean> {
  // En el esquema actual de Supabase no existe la tabla public.admins;
  // la validación de admin global se realiza en isGlobalLicenseAdmin() por correo verificado.
  return false;
}

export function evaluateLicenseAccess(
  license: AccountLicense | null,
  isAdmin: boolean,
  email?: string
): LicenseAccessCheckResult {
  if (isAdmin) {
    return { allowed: true, isAdmin: true, license };
  }
  const displayEmail = email || license?.email || 'esta cuenta';
  if (!license) {
    return {
      allowed: false,
      isAdmin: false,
      license: null,
      reason: 'NOT_FOUND',
      message: `Acceso rechazado: el correo ${displayEmail} no posee una licencia registrada en SmartPOS286. Solicita la activación al administrador.`,
    };
  }
  if (license.status === 'DISABLED') {
    return {
      allowed: false,
      isAdmin: false,
      license,
      reason: 'DISABLED',
      message: `Acceso rechazado: la licencia para ${displayEmail} se encuentra deshabilitada.`,
    };
  }
  if (license.status === 'EXPIRED') {
    return {
      allowed: false,
      isAdmin: false,
      license,
      reason: 'EXPIRED',
      message: `Acceso rechazado: la licencia para ${displayEmail} ha expirado.`,
    };
  }
  if (!license.active || license.status !== 'ACTIVE') {
    return {
      allowed: false,
      isAdmin: false,
      license,
      reason: 'INACTIVE',
      message: `Acceso rechazado: la licencia para ${displayEmail} no está activa (estado actual: ${license.status}). Solicita su aprobación al administrador.`,
    };
  }
  if (!license.fullTime && license.expiryTimestampMs > 0 && license.expiryTimestampMs <= Date.now()) {
    const expDate = new Date(license.expiryTimestampMs).toLocaleDateString('es-VE');
    return {
      allowed: false,
      isAdmin: false,
      license,
      reason: 'EXPIRED',
      message: `Acceso rechazado: la licencia para ${displayEmail} venció el ${expDate}.`,
    };
  }
  return { allowed: true, isAdmin: false, license };
}

async function fetchUserLicenseRow(email: string): Promise<{ data: Record<string, any> | null; error: any }> {
  const client = requireSupabaseClient();
  const normalized = email.trim().toLowerCase();

  const exactRes = await client
    .from('user_licenses')
    .select('*')
    .eq('googleAccount', normalized)
    .maybeSingle();

  if (exactRes.error || exactRes.data) {
    return exactRes;
  }

  // Fallback por si el registro previo en user_licenses conserva mayúsculas en googleAccount
  return await client
    .from('user_licenses')
    .select('*')
    .ilike('googleAccount', normalized)
    .maybeSingle();
}

export async function ensureSelfRegisteredLicense(user: CloudUser): Promise<AccountLicense | null> {
  const client = getSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!client || !email) return null;
  try {
    const { data: existing } = await fetchUserLicenseRow(email);
    if (existing) return mapRowToLicense(existing);

    const insertRow = {
      googleAccount: email,
      user_id: user.uid,
      licenseKey: '',
      activatedAtIso: '',
      expirationDateIso: '',
      expiryTimestamp: 0,
      daysRemaining: 0,
      status: 'LIMITED',
      storeName: '',
      storeRif: '',
      deviceModel: getDeviceModelLabel(),
      lastCheckedAt: Date.now(),
      assistantMode: 'OFF',
      assistantWebSearch: false,
      assistantDailyTurns: 0,
      assistantDailyLiveMinutes: 0,
      assistantTurnsPerMinute: 5,
      assistantRoles: 'ADMIN,SUPERVISOR',
      assistantWhenExhausted: 'LOCAL',
      ordersEnabled: false,
      ordersLabel: 'Pedidos',
      ordersRoles: 'ADMIN,SUPERVISOR,CASHIER',
      catalogEnabled: false,
      catalogLabel: 'SmartList286',
      catalogRoles: 'ADMIN,SUPERVISOR',
    };
    const { data, error } = await client
      .from('user_licenses')
      .insert(insertRow)
      .select('*')
      .maybeSingle();
    if (error || !data) return null;
    return mapRowToLicense(data);
  } catch {
    return null;
  }
}

export async function verifyAccountLicenseAccess(
  user: CloudUser,
  isAdminDoc: boolean
): Promise<LicenseAccessCheckResult> {
  const email = (user.email || '').trim().toLowerCase();
  if (email) cachedSessionEmail = email;
  if (!email) {
    return {
      allowed: false,
      isAdmin: false,
      license: null,
      reason: 'NO_EMAIL',
      message: 'Acceso rechazado: la cuenta de Supabase no devolvió un correo electrónico válido.',
    };
  }

  const isAdmin = isGlobalLicenseAdmin(email, isAdminDoc, user.emailVerified);
  const client = getSupabaseClient();
  if (!client) {
    return {
      allowed: false,
      isAdmin: false,
      license: null,
      reason: 'NETWORK_ERROR',
      message: 'Supabase no está configurado. Define VITE_SUPABASE_URL y VITE_SUPABASE_KEY.',
    };
  }

  try {
    const { data, error } = await fetchUserLicenseRow(email);

    if (error) {
      if (isAdmin) return { allowed: true, isAdmin: true, license: null };
      if (error.code === '42501') {
        return {
          allowed: false,
          isAdmin: false,
          license: null,
          reason: 'PERMISSION_DENIED',
          message: `Acceso rechazado: sin permisos RLS para leer tu licencia (${email}) en user_licenses.`,
        };
      }
      return {
        allowed: false,
        isAdmin: false,
        license: null,
        reason: 'NETWORK_ERROR',
        message: `No se pudo verificar la licencia para ${email}: ${error.message}`,
      };
    }

    let lic = data ? mapRowToLicense(data) : null;
    if (isAdmin) {
      return { allowed: true, isAdmin: true, license: lic };
    }
    if (!lic) {
      lic = await ensureSelfRegisteredLicense(user);
    }
    return evaluateLicenseAccess(lic, false, email);
  } catch {
    if (isAdmin) return { allowed: true, isAdmin: true, license: null };
    return {
      allowed: false,
      isAdmin: false,
      license: null,
      reason: 'NETWORK_ERROR',
      message: `No se pudo verificar la licencia para ${email}. Comprueba tu conexión a internet.`,
    };
  }
}

export async function upsertAccountLicenseAsAdmin(
  _adminEmail: string,
  payload: Omit<AccountLicense, 'id' | 'createdAtMs' | 'updatedAtMs'>
): Promise<AccountLicense> {
  const client = requireSupabaseClient();
  const email = payload.email.trim().toLowerCase();
  const expiryMs = Number(payload.expiryTimestampMs || 0);
  const daysRemaining = expiryMs > Date.now() ? Math.ceil((expiryMs - Date.now()) / 86_400_000) : 0;

  const row = {
    googleAccount: email,
    user_id: payload.ownerUid || null,
    licenseKey: String(payload.planLabel || payload.planCode || '').slice(0, 120),
    activatedAtIso: payload.activatedAtMs > 0 ? new Date(payload.activatedAtMs).toISOString() : '',
    expirationDateIso: expiryMs > 0 ? new Date(expiryMs).toISOString() : '',
    expiryTimestamp: expiryMs,
    daysRemaining,
    status: payload.status,
    storeName: String(payload.notes || '').slice(0, 120),
    lastCheckedAt: Date.now(),
    assistantMode: payload.assistantMode || 'OFF',
    assistantWebSearch: Boolean(payload.assistantWebSearch),
    assistantDailyTurns: Number(payload.assistantDailyTurns ?? 0),
    assistantDailyLiveMinutes: Number(payload.assistantDailyLiveMinutes ?? 0),
    assistantTurnsPerMinute: Number(payload.assistantTurnsPerMinute ?? 5),
    assistantRoles: String(payload.assistantRoles || 'ADMIN,SUPERVISOR'),
    assistantWhenExhausted: payload.assistantWhenExhausted || 'LOCAL',
    ordersEnabled: Boolean(payload.ordersEnabled),
    ordersLabel: String(payload.ordersLabel || 'Pedidos'),
    ordersRoles: String(payload.ordersRoles || 'ADMIN,SUPERVISOR,CASHIER'),
    catalogEnabled: payload.catalogEnabled === true ? true : payload.catalogEnabled === false ? false : null,
    catalogLabel: payload.catalogLabel ? payload.catalogLabel.slice(0, 40) : null,
    catalogRoles: payload.catalogRoles ? payload.catalogRoles.slice(0, 100) : null,
  };

  const { data, error } = await client
    .from('user_licenses')
    .upsert(row, { onConflict: 'googleAccount' })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return mapRowToLicense(data);
}

export async function deleteAccountLicenseAsAdmin(licIdOrEmail: string): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client
    .from('user_licenses')
    .delete()
    .eq('googleAccount', licIdOrEmail.trim());
  if (error) throw new Error(error.message);
}

// =========================================================================
// DISPOSITIVOS (public.pos_devices) Y CATÁLOGO (public.negocios / productos)
// =========================================================================

export async function registerActiveDevice(
  user: CloudUser,
  maxDevices?: number
): Promise<{ ok: boolean; deviceId: string; activeCount: number; error?: string }> {
  const deviceId = getOrCreateLocalDeviceId();
  const email = (user.email || '').trim().toLowerCase();
  if (email) cachedSessionEmail = email;
  const client = getSupabaseClient();
  if (!client || !email) return { ok: true, deviceId, activeCount: 1 };

  try {
    const { data: rows } = await client
      .from('pos_devices')
      .select('id')
      .eq('ownerEmail', email);
    const existingIds = (rows || []).map((r) => String(r.id));
    const alreadyRegistered = existingIds.includes(deviceId);
    const limit = typeof maxDevices === 'number' && maxDevices > 0 ? maxDevices : 0;

    if (!alreadyRegistered && limit > 0 && existingIds.length >= limit) {
      return {
        ok: false,
        deviceId,
        activeCount: existingIds.length,
        error: `Límite de dispositivos alcanzado (${existingIds.length}/${limit}). Desvincula otro terminal desde Ajustes.`,
      };
    }

    const nowIso = new Date().toISOString();
    await client.from('pos_devices').upsert(
      {
        id: deviceId,
        ownerEmail: email,
        ownerUid: user.uid,
        deviceModel: getDeviceModelLabel(),
        storeName: '',
        lastActiveAt: nowIso,
      },
      { onConflict: 'id' }
    );
    return {
      ok: true,
      deviceId,
      activeCount: alreadyRegistered ? existingIds.length : existingIds.length + 1,
    };
  } catch {
    return { ok: true, deviceId, activeCount: 1 };
  }
}

export async function removeDeviceRecord(uid: string, deviceId: string): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const query = client.from('pos_devices').delete().eq('id', deviceId);
  const { error } = owner.email
    ? await query.eq('ownerEmail', owner.email)
    : await query.eq('ownerUid', owner.uid);
  if (error) throw new Error(error.message);
}

export async function writeCatalogStateIndex(uid: string, state: CatalogStateIndex): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !state.negocioId) return;
  const entries = Object.entries(state.pub || {}).slice(0, 400);
  for (const [origenId, entry] of entries) {
    const cleanKey = origenId.trim();
    if (!cleanKey) continue;
    await client
      .from('productos')
      .update({ publicado: Boolean(entry.p) })
      .eq('negocio_id', state.negocioId)
      .eq('origen_id', cleanKey);
  }
  void uid;
}

export async function readCatalogStateIndex(uid: string): Promise<CatalogStateIndex | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data: negocio } = await client
      .from('negocios')
      .select('id, slug')
      .eq('dueno', uid)
      .maybeSingle();
    if (!negocio) return null;

    const { data: prods } = await client
      .from('productos')
      .select('origen_id, publicado, creado')
      .eq('negocio_id', negocio.id);

    const pub: CatalogStateIndex['pub'] = {};
    for (const p of prods || []) {
      const key = String(p.origen_id || '').trim();
      if (!key) continue;
      pub[key] = {
        p: Boolean(p.publicado),
        f: Math.floor(isoToMs(p.creado) / 1000) || Math.floor(Date.now() / 1000),
        s: 0,
      };
    }

    return {
      v: 1,
      slug: String(negocio.slug || ''),
      negocioId: String(negocio.id || ''),
      pub,
    };
  } catch {
    return null;
  }
}

// =========================================================================
// PERFIL DE EMPRESA (public.pos_company_profiles) Y USUARIOS POS (public.pos_users)
// =========================================================================

function mapRowToCompanyProfile(row: Record<string, any>): CloudCompanyProfile {
  return {
    ownerEmail: String(row.ownerEmail || '').trim().toLowerCase(),
    ownerUid: String(row.ownerUid || ''),
    storeName: String(row.storeName || ''),
    storeRif: String(row.storeRif || ''),
    storePhone: String(row.storePhone || ''),
    storeAddress: String(row.storeAddress || ''),
    bcvRate: Number(row.bcvRate || 1),
    minProfitMarginEnabled: Boolean(row.minProfitMarginEnabled),
    minProfitMarginPercent: Number(row.minProfitMarginPercent || 0),
    divisasDiscountPct: Number(row.descuentoDivisasPct || 0),
    cashRegisterCommissionEnabled: Boolean(row.cashRegisterCommissionEnabled),
    commissionEnabledRegisters: String(row.commissionEnabledRegisters || ''),
    isCompanyRegistered: Boolean(row.isCompanyRegistered),
    companyRegisteredAt: Number(row.companyRegisteredAt || 0),
    fiscalNextNumber: Number(row.fiscalNextNumber || 0),
    logoDataUrl: String(row.logoDataUrl || ''),
    logoUpdatedAtMs: Number(row.logoUpdatedAtMs || 0),
    updatedAtIso: String(row.updatedAt || new Date().toISOString()),
  };
}

/**
 * Guarda solo el logo de la tienda en la fila del perfil. Se manda aparte del
 * resto del perfil para que ni la web ni el telefono borren el logo del otro.
 */
export async function writeCompanyLogoToSupabase(
  user: CloudUser,
  logoDataUrl: string
): Promise<void> {
  const client = requireSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!email) throw new Error('Sesion sin correo electronico valido.');
  const { error } = await client
    .from('pos_company_profiles')
    .update({ logoDataUrl: logoDataUrl || '', logoUpdatedAtMs: Date.now() })
    .eq('ownerEmail', email);
  if (error) throw new Error(error.message);
}

function mapRowToPosUser(row: Record<string, any>, idx: number): User {
  return {
    id: idx + 1,
    cloudId: String(row.id || ''),
    username: String(row.username || ''),
    pin: String(row.pin || ''),
    role: (String(row.role || 'CASHIER').toUpperCase() as User['role']) || 'CASHIER',
    avatarUrl: String(row.avatarUrl || ''),
    canEarnCommission: Boolean(row.canEarnCommission ?? true),
    allowedModules: String(row.allowedModules || ''),
    assistantLevel: (String(row.assistantLevel || 'NONE').toUpperCase() as User['assistantLevel']) || 'NONE',
  };
}

export async function fetchCompanyProfileFromSupabase(
  user: CloudUser
): Promise<CloudCompanyProfile | null> {
  const client = getSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!client || !email) return null;
  const { data, error } = await client
    .from('pos_company_profiles')
    .select('*')
    .eq('ownerEmail', email)
    .maybeSingle();
  if (error || !data) return null;
  return mapRowToCompanyProfile(data);
}

export async function upsertCompanyProfileToSupabase(
  user: CloudUser,
  settings: StoreSettings
): Promise<CloudCompanyProfile> {
  const client = requireSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!email) throw new Error('Sesión sin correo electrónico válido.');

  const nowIso = new Date().toISOString();
  const isReg = Boolean(settings.companyRegistered && settings.storeName.trim());
  const row = {
    ownerEmail: email,
    ownerUid: user.uid,
    storeName: settings.storeName.trim().slice(0, 140),
    storeRif: settings.storeRif.trim().slice(0, 40),
    storePhone: settings.storePhone.trim().slice(0, 40),
    storeAddress: settings.storeAddress.trim().slice(0, 260),
    bcvRate: Math.max(0.01, Number(settings.bcvRate) || 1),
    minProfitMarginEnabled: Boolean(settings.isMinProfitMarginEnabled),
    minProfitMarginPercent: Math.max(0, Number(settings.minProfitMarginPercent) || 0),
    descuentoDivisasPct: Math.max(0, Math.min(100, Number(settings.divisasDiscountPct) || 0)),
    cashRegisterCommissionEnabled: Boolean(settings.commissionRegisters.trim()),
    commissionEnabledRegisters: settings.commissionRegisters.trim().slice(0, 120),
    isCompanyRegistered: isReg,
    companyRegisteredAt: isReg ? Date.now() : 0,
    updatedAt: nowIso,
  };

  const { data, error } = await client
    .from('pos_company_profiles')
    .upsert(row, { onConflict: 'ownerEmail' })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return mapRowToCompanyProfile(data);
}

export async function fetchPosUsersFromSupabase(user: CloudUser): Promise<User[]> {
  const client = getSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!client || !email) return [];
  const { data, error } = await client
    .from('pos_users')
    .select('*')
    .eq('ownerEmail', email);
  if (error || !data) return [];
  return data.map(mapRowToPosUser);
}

export async function upsertPosUserToSupabase(user: CloudUser, posUser: User): Promise<string> {
  const client = requireSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!email) throw new Error('Sesión sin correo electrónico válido.');

  const baseId = posUser.cloudId || (await posUserDocId(posUser.username));
  const row = {
    id: baseId,
    ownerEmail: email,
    ownerUid: user.uid,
    username: posUser.username.trim().slice(0, 80),
    pin: posUser.pin.trim().slice(0, 40),
    role: posUser.role || 'CASHIER',
    avatarUrl: String(posUser.avatarUrl || ''),
    canEarnCommission: Boolean(posUser.canEarnCommission),
    allowedModules: String(posUser.allowedModules || ''),
    assistantLevel: posUser.assistantLevel || 'NONE',
    updatedAt: new Date().toISOString(),
  };

  const { error } = await client.from('pos_users').upsert(row, { onConflict: 'id' });
  if (error) {
    if (error.code === '23505' || /duplicate key|violates row-level security/i.test(error.message)) {
      const scopedId = `${baseId}_${user.uid.slice(0, 8)}`.slice(0, 128);
      const { error: retryErr } = await client
        .from('pos_users')
        .upsert({ ...row, id: scopedId }, { onConflict: 'id' });
      if (retryErr) throw new Error(retryErr.message);
      return scopedId;
    }
    throw new Error(error.message);
  }
  return baseId;
}

export async function deletePosUserFromSupabase(user: CloudUser, posUser: User): Promise<void> {
  const client = requireSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!email) return;
  const targetId = posUser.cloudId || (await posUserDocId(posUser.username));
  await client.from('pos_users').delete().eq('id', targetId).eq('ownerEmail', email);
}

export async function refreshProductsFromSupabase(uid: string): Promise<Product[]> {
  const client = getSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  if (!client || !owner.email) return [];
  const { data, error } = await client
    .from('pos_products')
    .select('*')
    .eq('ownerEmail', owner.email);
  if (error || !data) return [];
  return data.map(mapRowToProduct);
}

// =========================================================================
// OPERACIONES POR DOCUMENTO (pos_products, pos_sales, pos_delivery_notes)
// =========================================================================

async function verifyBatchStockAvailableInSupabase(
  owner: { uid: string; email: string },
  deltaByCloudId: Map<string, number>,
  productNamesByCloudId: Map<string, string>
): Promise<void> {
  if (deltaByCloudId.size === 0) return;
  const client = requireSupabaseClient();
  const ids = Array.from(deltaByCloudId.keys());
  let query = client.from('pos_products').select('id, name, code, stock').in('id', ids);
  if (owner.email) query = query.eq('ownerEmail', owner.email);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rowsById = new Map<string, { name: string; stock: number }>();
  for (const r of data || []) {
    rowsById.set(String(r.id), {
      name: String(r.name || r.code || r.id),
      stock: Number(r.stock || 0),
    });
  }

  for (const [cloudId, delta] of deltaByCloudId.entries()) {
    if (delta >= 0) continue;
    const required = Math.abs(delta);
    const live = rowsById.get(cloudId);
    const label = live?.name || productNamesByCloudId.get(cloudId) || cloudId;
    if (!live) {
      throw new InsufficientSupabaseStockError(
        `El producto "${label}" aún no existe en Supabase. Sincroniza el inventario antes de facturar.`
      );
    }
    if (live.stock + 1e-6 < required) {
      throw new InsufficientSupabaseStockError(
        `Stock insuficiente en Supabase para "${label}": disponible ${live.stock}, requerido ${required}.`
      );
    }
  }
}

async function adjustProductStockAtomic(
  owner: { uid: string; email: string },
  cloudId: string,
  delta: number,
  operationKey?: string
): Promise<number> {
  const client = requireSupabaseClient();

  if (operationKey) {
    const { data: opExists } = await client
      .from('stock_operations')
      .select('id_operacion, stock_resultante')
      .eq('id_operacion', operationKey)
      .maybeSingle();
    if (opExists) return Number(opExists.stock_resultante || 0);
  }

  const MAX_RETRIES = 6;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    let selectQuery = client.from('pos_products').select('stock, code, name').eq('id', cloudId);
    if (owner.email) selectQuery = selectQuery.eq('ownerEmail', owner.email);
    const { data: row, error: selErr } = await selectQuery.maybeSingle();
    if (selErr) throw new Error(selErr.message);
    if (!row) {
      throw new InsufficientSupabaseStockError(
        `El producto (${cloudId}) no se encontró en Supabase.`
      );
    }

    const currentStock = Number(row.stock || 0);
    const rawNext = round2(currentStock + delta);
    if (delta < 0 && rawNext < -1e-6) {
      const label = String(row.name || row.code || cloudId);
      throw new InsufficientSupabaseStockError(
        `Stock insuficiente en Supabase para "${label}": disponible ${currentStock}, requerido ${Math.abs(delta)}.`
      );
    }
    const nextStock = Math.max(0, rawNext);

    let updateQuery = client
      .from('pos_products')
      .update({ stock: nextStock, updatedAt: new Date().toISOString() })
      .eq('id', cloudId)
      .eq('stock', currentStock);
    if (owner.email) updateQuery = updateQuery.eq('ownerEmail', owner.email);

    const { data: updatedRow, error: updErr } = await updateQuery.select('stock').maybeSingle();
    if (updErr) throw new Error(updErr.message);

    if (updatedRow) {
      if (operationKey) {
        await client.from('stock_operations').upsert(
          {
            id_operacion: operationKey,
            codigo: String(row.code || cloudId),
            delta,
            stock_resultante: nextStock,
          },
          { onConflict: 'id_operacion' }
        );
      }
      return Number(updatedRow.stock ?? nextStock);
    }
    // Otro dispositivo modificó este mismo producto en paralelo; reintentamos con la existencia fresca
  }

  throw new Error(
    `Conflicto de concurrencia en Supabase al actualizar stock de (${cloudId}). Intenta nuevamente.`
  );
}

async function rollbackAppliedStockDeltas(
  owner: { uid: string; email: string },
  applied: Array<{ cloudId: string; delta: number; operationKey?: string }>
): Promise<void> {
  const client = getSupabaseClient();
  for (const item of applied) {
    try {
      await adjustProductStockAtomic(owner, item.cloudId, -item.delta);
      if (client && item.operationKey) {
        await client.from('stock_operations').delete().eq('id_operacion', item.operationKey);
      }
    } catch {
      // best-effort rollback
    }
  }
}

export async function syncProductDeltaOrUpsert(
  uid: string,
  product: Product,
  stockDelta?: number,
  options?: { isNewProduct?: boolean }
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const candidateId = product.cloudId || (await productDocId(product.code, product.name));
  const cleanCode = String(product.code || '').trim();

  // Verificar si ya existe en Supabase para este comercio
  let existingRow: Record<string, any> | null = null;
  if (owner.email) {
    const { data: byId } = await client
      .from('pos_products')
      .select('*')
      .eq('ownerEmail', owner.email)
      .eq('id', candidateId)
      .maybeSingle();
    existingRow = byId;

    if (!existingRow && cleanCode) {
      const { data: byCode } = await client
        .from('pos_products')
        .select('*')
        .eq('ownerEmail', owner.email)
        .ilike('code', cleanCode)
        .maybeSingle();
      existingRow = byCode;
    }
  }

  // Regla: si es creación de nuevo producto y ya existe en Supabase, NO sobrescribir lo existente
  if (options?.isNewProduct && existingRow) {
    const existingMapped = mapRowToProduct(existingRow);
    throw new DuplicateSupabaseProductError(
      `El producto "${existingMapped.name}" (${existingMapped.code || existingMapped.cloudId}) ya existe en Supabase con stock ${existingMapped.stock}. No se modificó el registro existente.`,
      existingMapped
    );
  }

  const targetId = existingRow ? String(existingRow.id) : candidateId;

  const baseMetadata = {
    ownerEmail: owner.email,
    ownerUid: owner.uid,
    code: cleanCode.slice(0, 100),
    name: String(product.name || '').slice(0, 200),
    category: String(product.category || 'General').slice(0, 100),
    priceUsd: Math.max(0, Number(product.priceUsd || 0)),
    costPriceUsd: Math.max(0, Number(product.costPriceUsd || 0)),
    invoiceNumber: String(product.invoiceNumber || '').slice(0, 100),
    isTaxExempt: Boolean(product.isTaxExempt),
    hasCommission: Boolean(product.hasCommission),
    commissionPercentage: Number(product.commissionPercentage || 0),
    commissionAmountUsd: Number(product.commissionAmountUsd || 0),
    isRecipe: Boolean(product.isRecipe),
    isCombo: Boolean(product.isCombo),
    comboItemsJson: String(product.comboItemsJson || ''),
    allowDecimalQuantity: Boolean(product.allowDecimalQuantity),
    isPriceModifiable: Boolean(product.isPriceModifiable),
    wholesalePriceUsd: Math.max(0, Number(product.wholesalePriceUsd || 0)),
    aisleNumber: String(product.aisleNumber || '').slice(0, 40),
    aisleQuantity: Number(product.aisleQuantity || 0),
    depotQuantity: Number(product.depotQuantity || 0),
    counterQuantity: Number(product.counterQuantity || 0),
    minStockAlertQuantity: Number(product.minStockAlertQuantity ?? 5),
    isLowStockAlertEnabled: Boolean(product.isLowStockAlertEnabled ?? true),
    updatedAt: new Date().toISOString(),
  };

  if (existingRow) {
    // Actualizar metadatos SIN tocar `stock` para no pisar ventas paralelas
    let updQuery = client.from('pos_products').update(baseMetadata).eq('id', targetId);
    if (owner.email) updQuery = updQuery.eq('ownerEmail', owner.email);
    const { error: updErr } = await updQuery;
    if (updErr) throw new Error(updErr.message);

    // Solo ajustar stock en Supabase si hubo variación explícita de inventario
    if (typeof stockDelta === 'number' && !product.isRecipe && Math.abs(stockDelta) > 1e-6) {
      await adjustProductStockAtomic(owner, targetId, stockDelta);
    }
    return targetId;
  }

  // Inserción nueva (solo cuando no existe en Supabase para este comercio)
  const insertRow = {
    id: targetId,
    ...baseMetadata,
    stock: Math.max(0, Number(product.stock || 0)),
  };
  const { error: insErr } = await client.from('pos_products').insert(insertRow);
  if (insErr) {
    if (insErr.code === '23505') {
      const scopedId = `${targetId}_${owner.uid.slice(0, 8)}`.slice(0, 128);
      const { error: retryErr } = await client
        .from('pos_products')
        .insert({ ...insertRow, id: scopedId });
      if (retryErr) throw new Error(retryErr.message);
      return scopedId;
    }
    throw new Error(insErr.message);
  }
  return targetId;
}

export async function seedProductsIfMissingInSupabase(
  uid: string,
  products: Product[]
): Promise<number> {
  const client = getSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  if (!client || !owner.email || products.length === 0) return 0;

  const { data: existingRows } = await client
    .from('pos_products')
    .select('id, code')
    .eq('ownerEmail', owner.email);
  const existingIds = new Set((existingRows || []).map((r) => String(r.id)));
  const existingCodes = new Set(
    (existingRows || []).map((r) => String(r.code || '').trim().toLowerCase()).filter(Boolean)
  );

  let inserted = 0;
  for (const prod of products) {
    const cId = prod.cloudId || (await productDocId(prod.code, prod.name));
    const codeKey = String(prod.code || '').trim().toLowerCase();
    if (existingIds.has(cId) || (codeKey && existingCodes.has(codeKey))) {
      // Nunca modificar productos existentes en Supabase al restaurar/respaldar
      continue;
    }
    try {
      await syncProductDeltaOrUpsert(uid, { ...prod, cloudId: cId }, undefined, { isNewProduct: true });
      existingIds.add(cId);
      if (codeKey) existingCodes.add(codeKey);
      inserted++;
    } catch {
      // skip duplicates
    }
  }
  return inserted;
}

export async function recordSaleAtomically(
  uid: string,
  sale: Sale,
  items: SaleItem[],
  allProducts: Product[]
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const localDeviceId = sale.deviceId || getOrCreateLocalDeviceId();
  const sCloudId = sale.cloudId || saleDocId(sale.timestamp, sale.totalUsd, localDeviceId, sale.id);

  // Idempotencia: si la venta ya existe en pos_sales, no volver a descontar stock
  const { data: existingSale } = await client
    .from('pos_sales')
    .select('id')
    .eq('id', sCloudId)
    .maybeSingle();
  if (existingSale) return sCloudId;

  const deltaByCloudId = new Map<string, number>();
  const productNamesByCloudId = new Map<string, string>();
  const productCloudIdByLocalId = new Map<number, string>();

  for (const item of items) {
    const prod = allProducts.find((p) => p.id === item.productId);
    if (!prod) continue;
    const pId = prod.cloudId || (await productDocId(prod.code, prod.name));
    productCloudIdByLocalId.set(prod.id, pId);
    if (prod.isRecipe) continue;
    if (prod.isCombo) {
      for (const comp of parseComboComponents(prod)) {
        const compProd = allProducts.find((p) => p.id === comp.productId);
        if (!compProd || compProd.isRecipe || compProd.isCombo) continue;
        const cId = compProd.cloudId || (await productDocId(compProd.code, compProd.name));
        productNamesByCloudId.set(cId, compProd.name);
        deltaByCloudId.set(cId, (deltaByCloudId.get(cId) || 0) - comp.quantity * item.quantity);
      }
    } else {
      productNamesByCloudId.set(pId, prod.name);
      deltaByCloudId.set(pId, (deltaByCloudId.get(pId) || 0) - item.quantity);
    }
  }

  // 1) Verificar existencias vivas en Supabase ANTES de descontar o registrar venta
  await verifyBatchStockAvailableInSupabase(owner, deltaByCloudId, productNamesByCloudId);

  // 2) Descontar existencias atómicamente con CAS en Supabase (y rollback si falla en paralelo)
  const appliedDeltas: Array<{ cloudId: string; delta: number; operationKey: string }> = [];
  try {
    for (const [cloudId, delta] of deltaByCloudId.entries()) {
      const opKey = `${sCloudId}_${cloudId}`.slice(0, 128);
      await adjustProductStockAtomic(owner, cloudId, delta, opKey);
      appliedDeltas.push({ cloudId, delta, operationKey: opKey });
    }
  } catch (err) {
    await rollbackAppliedStockDeltas(owner, appliedDeltas);
    throw err;
  }

  // 3) Insertar venta e ítems (rollback del stock si el insert falla)
  const saleRow = {
    id: sCloudId,
    ownerEmail: owner.email,
    ownerUid: owner.uid,
    customerName: String(sale.customerName || 'Consumidor Final').slice(0, 200),
    customerDocument: String(sale.customerDocument || 'V-00000000').slice(0, 60),
    timestamp: Math.floor(sale.timestamp),
    rateBcv: Math.max(0.0001, Number(sale.rateBcv || 1)),
    totalUsd: Math.max(0, Number(sale.totalUsd || 0)),
    totalBs: Math.max(0, Number(sale.totalBs || 0)),
    paymentCashUsd: Number(sale.paymentCashUsd || 0),
    paymentMobileBs: Number(sale.paymentMobileBs || 0),
    paymentCardBs: Number(sale.paymentCardBs || 0),
    paymentCreditUsd: Number(sale.paymentCreditUsd || 0),
    paymentCasheaUsd: Number(sale.paymentCasheaUsd || 0),
    isCreditPaid: Boolean(sale.isCreditPaid),
    creditPaidAmountUsd: Number(sale.creditPaidAmountUsd || 0),
    creditDueDate: Number(sale.creditDueDate || 0),
    creditNotes: String(sale.creditNotes || ''),
    igtfUsd: Number(sale.igtfUsd || 0),
    igtfBs: Number(sale.igtfBs || 0),
    baseTaxableUsd: Number(sale.baseTaxableUsd || 0),
    baseExemptUsd: Number(sale.baseExemptUsd || 0),
    ivaUsd: Number(sale.ivaUsd || 0),
    discountUsd: Math.max(0, Number(sale.discountUsd || 0)),
    cashierName: String(sale.cashierName || 'Sistema'),
    cashRegisterNumber: String(sale.cashRegisterNumber || '01'),
    totalCommissionUsd: Number(sale.totalCommissionUsd || 0),
    retencionIvaUsd: Number(sale.retencionIvaUsd || 0),
    retencionIvaPercentage: Number(sale.retencionIvaPercentage || 0),
    retencionIslrUsd: Number(sale.retencionIslrUsd || 0),
    retencionIslrPercentage: Number(sale.retencionIslrPercentage || 0),
    withholdingVoucherNumber: String(sale.withholdingVoucherNumber || ''),
    withholdingStatus: sale.withholdingStatus || 'SIN_RETENCION',
    customerEmail: String((sale as any).customerEmail || ''),
    fiscalStatus: String((sale as any).fiscalStatus || 'NO_APLICA'),
    fiscalDocNumber: String((sale as any).fiscalDocNumber || ''),
    createdByDevice: localDeviceId,
    updatedAt: new Date().toISOString(),
  };

  const { error: saleError } = await client.from('pos_sales').insert(saleRow);
  if (saleError) {
    await rollbackAppliedStockDeltas(owner, appliedDeltas);
    throw new Error(saleError.message);
  }

  if (items.length > 0) {
    const itemRows = items.map((item, idx) => ({
      id: `${sCloudId}_${idx}`.slice(0, 128),
      ownerEmail: owner.email,
      saleId: sCloudId,
      productId: productCloudIdByLocalId.get(item.productId) || '',
      productName: String(item.productName || ''),
      quantity: Math.max(0, Number(item.quantity || 0)),
      priceUsd: Math.max(0, Number(item.priceUsd || 0)),
      isTaxExempt: Boolean(item.isTaxExempt),
      commissionUsd: Number(item.commissionUsd || 0),
    }));
    const { error: itemsError } = await client
      .from('pos_sale_items')
      .upsert(itemRows, { onConflict: 'id' });
    if (itemsError) {
      // Sin lineas la venta no sirve, y el reintento no las volveria a insertar
      // (la venta ya existiria). Se deshace todo: fila de venta y stock.
      await client.from('pos_sales').delete().eq('id', sCloudId);
      await rollbackAppliedStockDeltas(owner, appliedDeltas);
      throw new Error(`No se pudieron guardar las lineas de la venta: ${itemsError.message}`);
    }
  }

  return sCloudId;
}

export class MissingCatalogStoreError extends Error {
  constructor(message = 'La cuenta no tiene una tienda creada, asi que el pedido no se pudo guardar en la nube.') {
    super(message);
    this.name = 'MissingCatalogStoreError';
  }
}

export async function recordOrderAtomically(
  uid: string,
  order: Order,
  items: OrderItem[],
  allProducts: Product[]
): Promise<string> {
  const client = requireSupabaseClient();
  const { data: negocio } = await client
    .from('negocios')
    .select('id')
    .eq('dueno', uid)
    .maybeSingle();
  if (!negocio) {
    // Antes se devolvia exito sin guardar nada y el pedido se perdia en silencio.
    throw new MissingCatalogStoreError();
  }

  const detalle = await Promise.all(
    items.map(async (it) => {
      const p = allProducts.find((x) => x.id === it.productId);
      const origenId = it.productCloudId || (p ? p.cloudId || (await productDocId(p.code, p.name)) : '');
      return {
        origen_id: origenId,
        nombre: it.productName,
        cantidad: Math.max(0, Number(it.quantity || 0)),
        precio: Math.max(0, Number(it.priceUsd || 0)),
      };
    })
  );

  const row: Record<string, unknown> = {
    negocio_id: negocio.id,
    detalle,
    total: Math.max(0, Number(order.totalUsd || 0)),
    nota: [order.customerName, order.customerPhone, order.notes].filter(Boolean).join(' · ').slice(0, 500),
    estado: ORDER_STATUS_TO_DB[order.status] || 'pendiente',
    nombre: order.customerName || '',
    cedula: order.customerDocument || '',
    telefono: (order.customerPhone || '').replace(/[^0-9]/g, ''),
    correo: order.customerEmail || '',
    descuento_usd: Number(order.discountUsd || 0),
    descuento_pct: Number(order.discountPct || 0),
  };
  // Vinculo con la factura: solo se manda si ya existe la columna en la base.
  if (order.saleCloudId) row.factura_id = order.saleCloudId;
  if (order.invoicedAtMs) row.cobrado_en = new Date(order.invoicedAtMs).toISOString();

  const { data, error } = await client.from('pedidos').insert(row).select('id').single();
  if (error) throw new Error(error.message);
  return String(data.id);
}

/**
 * Deja escrito en el pedido que factura lo cobro. Si la base todavia no tiene las
 * columnas, se avisa y el pedido sigue funcionando (solo queda sin vinculo).
 */
export async function linkOrderToSale(
  uid: string,
  orderCloudId: string,
  saleCloudId: string
): Promise<{ ok: boolean; error?: string }> {
  const client = requireSupabaseClient();
  const { data: negocio } = await client
    .from('negocios')
    .select('id')
    .eq('dueno', uid)
    .maybeSingle();
  if (!negocio) return { ok: false, error: 'La cuenta no tiene tienda creada.' };

  const { error } = await client
    .from('pedidos')
    .update({ factura_id: saleCloudId, cobrado_en: new Date().toISOString() })
    .eq('id', orderCloudId)
    .eq('negocio_id', negocio.id);
  if (error) {
    if (error.code === '42703' || /column .* does not exist/i.test(error.message)) {
      return { ok: false, error: 'Falta la columna factura_id en pedidos: aplica la migracion 20261226_pedidos_factura.sql.' };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function updateOrderStatusAtomically(
  uid: string,
  oCloudId: string,
  patch: { status?: OrderStatus; paymentStatus?: OrderPaymentStatus; notes?: string }
): Promise<{ ok: boolean; error?: string }> {
  const client = requireSupabaseClient();
  const { data: negocio } = await client
    .from('negocios')
    .select('id')
    .eq('dueno', uid)
    .maybeSingle();
  if (!negocio) return { ok: false, error: 'No hay negocio de catálogo asociado.' };

  const { data, error } = await client
    .from('pedidos')
    .select('estado')
    .eq('id', oCloudId)
    .eq('negocio_id', negocio.id)
    .maybeSingle();
  if (error || !data) return { ok: false, error: 'El pedido no existe en Supabase.' };

  const curStatus = ORDER_STATUS_FROM_DB[String(data.estado || 'pendiente')] || 'PENDIENTE';
  const updates: Record<string, unknown> = {};

  if (patch.status && patch.status !== curStatus) {
    if (!VALID_ORDER_TRANSITIONS[curStatus].includes(patch.status)) {
      return { ok: false, error: `Transición inválida: ${curStatus} → ${patch.status}` };
    }
    updates.estado = ORDER_STATUS_TO_DB[patch.status] || patch.status.toLowerCase();
  }
  if (patch.paymentStatus && !VALID_PAYMENT_TRANSITIONS.POR_COBRAR.includes(patch.paymentStatus)) {
    // pedidos solo almacena estado; se mantiene compatibilidad de firma
  }
  if (typeof patch.notes === 'string') updates.nota = patch.notes.slice(0, 500);

  if (Object.keys(updates).length === 0) return { ok: true };

  const { error: updErr } = await client
    .from('pedidos')
    .update(updates)
    .eq('id', oCloudId)
    .eq('negocio_id', negocio.id);
  if (updErr) return { ok: false, error: updErr.message };
  return { ok: true };
}

export async function recordDeliveryNoteAtomically(
  uid: string,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  allProducts: Product[]
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const dnCloudId = deliveryNoteDocId(note.noteNumber, note.timestamp);

  const { data: exists } = await client
    .from('pos_delivery_notes')
    .select('id')
    .eq('id', dnCloudId)
    .maybeSingle();
  if (exists) return dnCloudId;

  const deltaMap = new Map<string, number>();
  const productNamesByCloudId = new Map<string, string>();
  const pMap = new Map<number, string>();
  for (const it of items) {
    const prod = allProducts.find((p) => p.id === it.productId);
    if (!prod) continue;
    const pId = prod.cloudId || (await productDocId(prod.code, prod.name));
    pMap.set(prod.id, pId);
    if (!prod.isRecipe) {
      productNamesByCloudId.set(pId, prod.name);
      deltaMap.set(pId, (deltaMap.get(pId) || 0) - it.quantity);
    }
  }

  await verifyBatchStockAvailableInSupabase(owner, deltaMap, productNamesByCloudId);

  const appliedDeltas: Array<{ cloudId: string; delta: number; operationKey: string }> = [];
  try {
    for (const [cloudId, delta] of deltaMap.entries()) {
      const opKey = `${dnCloudId}_${cloudId}`.slice(0, 128);
      await adjustProductStockAtomic(owner, cloudId, delta, opKey);
      appliedDeltas.push({ cloudId, delta, operationKey: opKey });
    }
  } catch (err) {
    await rollbackAppliedStockDeltas(owner, appliedDeltas);
    throw err;
  }

  const { error: dnErr } = await client.from('pos_delivery_notes').insert({
    id: dnCloudId,
    ownerEmail: owner.email,
    ownerUid: owner.uid,
    noteNumber: note.noteNumber,
    customerName: note.customerName,
    customerDocument: note.customerDocument,
    recipientName: note.recipientName,
    reasonOrObservation: note.reasonOrObservation,
    timestamp: Math.floor(note.timestamp),
    totalEstimatedUsd: Math.max(0, Number(note.totalEstimatedUsd || 0)),
    totalEstimatedBs: Math.max(0, Number(note.totalEstimatedBs || 0)),
    rateBcv: Number(note.rateBcv || 1),
    status: note.status,
    cashierName: note.cashierName,
    cashRegisterNumber: note.cashRegisterNumber,
    displayCurrency: note.displayCurrency,
    updatedAt: new Date().toISOString(),
  });
  if (dnErr) {
    await rollbackAppliedStockDeltas(owner, appliedDeltas);
    throw new Error(dnErr.message);
  }

  if (items.length > 0) {
    const itemRows = items.map((it, idx) => ({
      id: `${dnCloudId}_${idx}`.slice(0, 128),
      ownerEmail: owner.email,
      deliveryNoteId: dnCloudId,
      productId: pMap.get(it.productId) || '',
      productName: it.productName,
      quantity: Math.max(0, Number(it.quantity || 0)),
      priceUsd: Math.max(0, Number(it.priceUsd || 0)),
    }));
    const { error: itErr } = await client
      .from('pos_delivery_note_items')
      .upsert(itemRows, { onConflict: 'id' });
    if (itErr) throw new Error(itErr.message);
  }

  return dnCloudId;
}

export async function cancelDeliveryNoteAtomically(
  uid: string,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  allProducts: Product[]
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const dnCloudId = note.cloudId || deliveryNoteDocId(note.noteNumber, note.timestamp);
  const { data } = await client
    .from('pos_delivery_notes')
    .select('status')
    .eq('id', dnCloudId)
    .maybeSingle();
  if (!data || data.status !== 'ENTREGADO') return;

  const { error } = await client
    .from('pos_delivery_notes')
    .update({ status: 'ANULADO', updatedAt: new Date().toISOString() })
    .eq('id', dnCloudId);
  if (error) throw new Error(error.message);

  const deltaMap = new Map<string, number>();
  for (const it of items) {
    const prod = allProducts.find((p) => p.id === it.productId);
    if (!prod || prod.isRecipe) continue;
    const pId = prod.cloudId || (await productDocId(prod.code, prod.name));
    deltaMap.set(pId, (deltaMap.get(pId) || 0) + it.quantity);
  }
  for (const [cloudId, delta] of deltaMap.entries()) {
    await adjustProductStockAtomic(owner, cloudId, delta, `${dnCloudId}_cancel_${cloudId}`);
  }
}

export async function invoiceDeliveryNoteAtomically(
  uid: string,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  allProducts: Product[]
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const dnCloudId = note.cloudId || deliveryNoteDocId(note.noteNumber, note.timestamp);
  const { data } = await client
    .from('pos_delivery_notes')
    .select('status')
    .eq('id', dnCloudId)
    .maybeSingle();
  if (!data || data.status !== 'ENTREGADO') return;

  const { error } = await client
    .from('pos_delivery_notes')
    .update({ status: 'FACTURADO', updatedAt: new Date().toISOString() })
    .eq('id', dnCloudId);
  if (error) throw new Error(error.message);

  const deltaMap = new Map<string, number>();
  for (const it of items) {
    const prod = allProducts.find((p) => p.id === it.productId);
    if (!prod || prod.isRecipe) continue;
    const pId = prod.cloudId || (await productDocId(prod.code, prod.name));
    deltaMap.set(pId, (deltaMap.get(pId) || 0) + it.quantity);
  }
  for (const [cloudId, delta] of deltaMap.entries()) {
    await adjustProductStockAtomic(owner, cloudId, delta, `${dnCloudId}_inv_${cloudId}`);
  }
}

export async function syncAiBatchInventoryUpdates(
  uid: string,
  updates: Array<{ product: Product; category?: string; priceUsd?: number; stockDelta?: number }>
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  for (const u of updates) {
    const cloudId = u.product.cloudId || (await productDocId(u.product.code, u.product.name));
    const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (u.category !== undefined) patch.category = u.category.slice(0, 100);
    if (u.priceUsd !== undefined) patch.priceUsd = Math.max(0, Number(u.priceUsd));
    if (Object.keys(patch).length > 1) {
      let query = client.from('pos_products').update(patch).eq('id', cloudId);
      if (owner.email) query = query.eq('ownerEmail', owner.email);
      await query;
    }
    if (typeof u.stockDelta === 'number' && !u.product.isRecipe && u.stockDelta !== 0) {
      await adjustProductStockAtomic(owner, cloudId, u.stockDelta);
    }
  }
}

export async function updateSaleFiscalCloud(
  uid: string,
  saleCloudId: string,
  patch: { fiscalStatus: 'PENDIENTE' | 'EMITIDA' | 'FALLIDA'; fiscalDocNumber?: string; fiscalError?: string }
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const dbPatch: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
    fiscalStatus: patch.fiscalStatus,
  };
  if (patch.fiscalDocNumber !== undefined) dbPatch.fiscalDocNumber = patch.fiscalDocNumber;
  let query = client.from('pos_sales').update(dbPatch).eq('id', saleCloudId);
  if (owner.email) query = query.eq('ownerEmail', owner.email);
  await query;
}

export async function deleteProductFromSupabase(uid: string, product: Product): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const targetId = product.cloudId || (await productDocId(product.code, product.name));
  let query = client.from('pos_products').delete().eq('id', targetId);
  if (owner.email) query = query.eq('ownerEmail', owner.email);
  const { error } = await query;
  if (error) throw new Error(error.message);
}

export async function updateSaleCreditOrWithholdingCloud(
  uid: string,
  saleCloudId: string,
  patch: Partial<{
    isCreditPaid: boolean;
    creditPaidAmountUsd: number;
    creditNotes: string;
    withholdingVoucherNumber: string;
    withholdingStatus: Sale['withholdingStatus'];
  }>
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  const dbPatch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (patch.isCreditPaid !== undefined) dbPatch.isCreditPaid = patch.isCreditPaid;
  if (patch.creditPaidAmountUsd !== undefined) dbPatch.creditPaidAmountUsd = patch.creditPaidAmountUsd;
  if (patch.creditNotes !== undefined) dbPatch.creditNotes = patch.creditNotes;
  if (patch.withholdingVoucherNumber !== undefined) dbPatch.withholdingVoucherNumber = patch.withholdingVoucherNumber;
  if (patch.withholdingStatus !== undefined) dbPatch.withholdingStatus = patch.withholdingStatus;
  let query = client.from('pos_sales').update(dbPatch).eq('id', saleCloudId);
  if (owner.email) query = query.eq('ownerEmail', owner.email);
  await query;
}

// =========================================================================
// RESPALDOS CIFRADOS (public.pos_backups) Y WORKSPACE (company_backups / user_backups)
// =========================================================================

export async function syncEncryptedBackupToSupabase(
  user: CloudUser,
  pkg: EncryptedPosBackupPackage,
  _backupId = 'latest',
  deviceInfo?: { deviceId?: string; deviceModel?: string }
): Promise<DirectEncryptedBackupMeta> {
  const client = requireSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!email) throw new Error('Sesión sin correo válido para respaldo cifrado.');
  const acctPass = getAccountBackupPassphrase();
  if (!acctPass) {
    throw new Error(
      'Configura la passphrase de respaldo de tu cuenta en Ajustes (o VITE_BACKUP_SYNC_PASSPHRASE) antes de subir respaldos cifrados.'
    );
  }
  const formatVersion = pkg.formatVersion === 1 ? 1 : 2;
  const encryptedPayload = await encryptBackupPackageToBase64(pkg, acctPass, formatVersion as 1 | 2);
  const nowIso = new Date().toISOString();
  const exportedAtMs = typeof pkg.exportedAt === 'number' ? Math.floor(pkg.exportedAt) : Date.now();
  const productsCount = Math.max(0, Array.isArray(pkg.products) ? pkg.products.length : 0);
  const salesCount = Math.max(0, Array.isArray(pkg.sales) ? pkg.sales.length : 0);
  const customersCount = Math.max(0, Array.isArray(pkg.customers) ? pkg.customers.length : 0);

  const row = {
    ownerEmail: email,
    source: 'web',
    ownerUid: user.uid,
    encryptedPayload,
    formatVersion,
    productsCount,
    salesCount,
    customersCount,
    deviceId: (deviceInfo?.deviceId || getOrCreateLocalDeviceId()).slice(0, 128),
    deviceModel: (deviceInfo?.deviceModel || getDeviceModelLabel()).slice(0, 128),
    exportedAtMs,
    updatedAt: nowIso,
  };

  const { error } = await client.from('pos_backups').upsert(row, { onConflict: 'ownerEmail,source' });
  if (error) throw new Error(error.message);

  return {
    id: 'latest',
    googleEmail: email,
    storeName: (pkg.storeName || 'Nombre del Comercio').slice(0, 120),
    storeRif: (pkg.storeRif || 'J-00000000-0').slice(0, 40),
    deviceId: row.deviceId,
    deviceModel: row.deviceModel,
    exportedAtMs,
    productsCount,
    salesCount,
    formatVersion,
    updatedAtIso: nowIso,
  };
}

export async function fetchEncryptedBackupFromSupabase(
  user: CloudUser,
  source: 'web' | 'app' | 'desktop'
): Promise<DirectEncryptedBackupDoc | null> {
  const client = getSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!client || !email) return null;
  // Una cuenta puede tener varias filas (web, app, escritorio): nos quedamos con la
  // mas reciente. Sin el orden y el limit, maybeSingle falla en cuanto hay mas de una.
  const { data, error } = await client
    .from('pos_backups')
    .select('*')
    .eq('ownerEmail', email)
    .eq('source', source)
    .order('exportedAtMs', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return mapRowToPosBackup(data);
}

export async function fetchLatestEncryptedBackupFromSupabase(
  user: CloudUser,
  _backupId = 'latest'
): Promise<DirectEncryptedBackupDoc | null> {
  return fetchEncryptedBackupFromSupabase(user, 'web');
}

export async function listEncryptedBackupsFromSupabase(
  user: CloudUser
): Promise<DirectEncryptedBackupMeta[]> {
  const rows = await Promise.all([
    fetchEncryptedBackupFromSupabase(user, 'web'),
    fetchEncryptedBackupFromSupabase(user, 'app'),
    fetchEncryptedBackupFromSupabase(user, 'desktop'),
  ]);
  return rows.filter(Boolean) as DirectEncryptedBackupMeta[];
}

export async function deleteEncryptedBackupFromSupabase(
  user: CloudUser,
  _backupId: string
): Promise<void> {
  const client = requireSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!email) return;
  const { error } = await client
    .from('pos_backups')
    .delete()
    .eq('ownerEmail', email)
    .eq('source', 'web');
  if (error) throw new Error(error.message);
}

export async function fetchWorkspaceSummaryFromSupabase(
  user: CloudUser
): Promise<CloudWorkspaceSummary | null> {
  const client = getSupabaseClient();
  const email = (user.email || '').trim().toLowerCase();
  if (!client || !email) return null;

  const { data, error } = await client
    .from('company_backups')
    .select('*')
    .eq('googleAccount', email)
    .maybeSingle();
  if (error || !data) return null;

  let parsed: any = {};
  try {
    parsed = data.backupJson ? JSON.parse(String(data.backupJson)) : {};
  } catch {
    parsed = {};
  }
  const payload = parsed.payload || parsed;
  return {
    storeName: String(data.storeName || ''),
    storeRif: String(data.storeRif || ''),
    bcvRate: Number(payload?.settings?.bcvRate || 1),
    licenseType: String(payload?.settings?.licenseType || 'FREE_TRIAL'),
    productsCount: Array.isArray(payload?.products) ? payload.products.length : 0,
    salesCount: Array.isArray(payload?.sales) ? payload.sales.length : 0,
    customersCount: Array.isArray(payload?.customers) ? payload.customers.length : 0,
    updatedAtIso: Number(data.updatedAt || 0)
      ? new Date(Number(data.updatedAt)).toISOString()
      : String(data.created_at || new Date().toISOString()),
  };
}

export async function listWorkspaceBackupsFromSupabase(
  user: CloudUser
): Promise<CloudBackupInstanceMeta[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  const list: CloudBackupInstanceMeta[] = [];

  const email = (user.email || '').trim().toLowerCase();
  if (email) {
    const { data: comp } = await client
      .from('company_backups')
      .select('*')
      .eq('googleAccount', email)
      .maybeSingle();
    if (comp) {
      let parsed: any = {};
      try {
        parsed = comp.backupJson ? JSON.parse(String(comp.backupJson)) : {};
      } catch {
        parsed = {};
      }
      const p = parsed.payload || parsed;
      list.push({
        id: 'latest',
        label: String(parsed.label || 'Instancia Principal'),
        storeName: String(comp.storeName || ''),
        storeRif: String(comp.storeRif || ''),
        productsCount: Array.isArray(p?.products) ? p.products.length : 0,
        salesCount: Array.isArray(p?.sales) ? p.sales.length : 0,
        customersCount: Array.isArray(p?.customers) ? p.customers.length : 0,
        updatedAtIso: Number(comp.updatedAt || 0)
          ? new Date(Number(comp.updatedAt)).toISOString()
          : String(comp.created_at || new Date().toISOString()),
      });
    }
  }

  const { data: snapshots } = await client
    .from('user_backups')
    .select('id, created_at, backup_data')
    .eq('user_id', user.uid)
    .order('created_at', { ascending: false });

  for (const s of snapshots || []) {
    const bd: any = s.backup_data || {};
    const instId = String(bd.instanceId || s.id);
    if (instId === 'latest') continue;
    const p = bd.payload || bd;
    list.push({
      id: instId,
      label: String(bd.label || instId),
      storeName: String(bd.storeName || p?.settings?.storeName || ''),
      storeRif: String(bd.storeRif || p?.settings?.storeRif || ''),
      productsCount: Array.isArray(p?.products) ? p.products.length : 0,
      salesCount: Array.isArray(p?.sales) ? p.sales.length : 0,
      customersCount: Array.isArray(p?.customers) ? p.customers.length : 0,
      updatedAtIso: String(bd.updatedAtIso || s.created_at || new Date().toISOString()),
    });
  }

  return list;
}

export async function syncWorkspaceToSupabase(
  user: CloudUser,
  payload: CloudBackupPayload,
  rawInstanceId = 'latest',
  rawLabel = 'Instancia Principal'
): Promise<CloudWorkspaceSummary> {
  const client = requireSupabaseClient();
  const instanceId = sanitizeInstanceId(rawInstanceId);
  const label = (rawLabel.trim() || instanceId).slice(0, 100);
  const storeName = (payload.settings.storeName || 'SmartPOS286').slice(0, 120);
  const storeRif = (payload.settings.storeRif || 'J-00000000-0').slice(0, 40);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const email = (user.email || '').trim().toLowerCase();

  const envelope = {
    instanceId,
    label,
    storeName,
    storeRif,
    updatedAtIso: nowIso,
    payload,
  };

  if (instanceId === 'latest' && email) {
    const { error } = await client.from('company_backups').upsert(
      {
        googleAccount: email,
        user_id: user.uid,
        storeName,
        storeRif,
        backupJson: JSON.stringify(envelope),
        updatedAt: nowMs,
      },
      { onConflict: 'googleAccount' }
    );
    if (error) throw new Error(error.message);
  } else {
    const { data: existing } = await client
      .from('user_backups')
      .select('id, backup_data')
      .eq('user_id', user.uid);
    const match = (existing || []).find(
      (r) => String((r.backup_data as any)?.instanceId || r.id) === instanceId
    );
    if (match) {
      const { error } = await client
        .from('user_backups')
        .update({ backup_data: envelope })
        .eq('id', match.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await client.from('user_backups').insert({
        user_id: user.uid,
        backup_data: envelope,
      });
      if (error) throw new Error(error.message);
    }
  }

  return {
    storeName,
    storeRif,
    bcvRate: Number(payload.settings.bcvRate) || 1,
    licenseType: payload.settings.licenseType,
    productsCount: payload.products.length,
    salesCount: payload.sales.length,
    customersCount: payload.customers.length,
    updatedAtIso: nowIso,
  };
}

export async function restoreWorkspaceFromSupabase(
  user: CloudUser,
  rawInstanceId = 'latest'
): Promise<Partial<CloudBackupPayload> | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const instanceId = sanitizeInstanceId(rawInstanceId);
  const email = (user.email || '').trim().toLowerCase();

  if (instanceId === 'latest' && email) {
    const { data } = await client
      .from('company_backups')
      .select('backupJson')
      .eq('googleAccount', email)
      .maybeSingle();
    if (data?.backupJson) {
      try {
        const parsed = JSON.parse(String(data.backupJson));
        return (parsed.payload || parsed) as Partial<CloudBackupPayload>;
      } catch {
        // intentar descifrar desde pos_backups si falla el JSON
      }
    }
  } else {
    const { data: rows } = await client
      .from('user_backups')
      .select('id, backup_data')
      .eq('user_id', user.uid);
    const match = (rows || []).find(
      (r) => String((r.backup_data as any)?.instanceId || r.id) === instanceId
    );
    if (match?.backup_data) {
      const bd: any = match.backup_data;
      return (bd.payload || bd) as Partial<CloudBackupPayload>;
    }
  }

  // Fallback: restaurar desde respaldo cifrado pos_backups
  const encDoc = await fetchLatestEncryptedBackupFromSupabase(user, 'latest');
  if (encDoc?.encryptedPayload) {
    try {
      const acctPass = getAccountBackupPassphrase();
      const pkg = await decryptPayloadToPackage(encDoc.encryptedPayload, acctPass || undefined);
      return {
        settings: {
          storeName: pkg.storeName || '',
          storeRif: pkg.storeRif || '',
          storePhone: pkg.storePhone || '',
          storeAddress: pkg.storeAddress || '',
          bcvRate: pkg.bcvRate || 1,
          companyRegistered: Boolean(pkg.isCompanyRegistered),
        } as StoreSettings,
        products: (pkg.products as Product[]) || [],
        customers: (pkg.customers as Customer[]) || [],
        suppliers: (pkg.suppliers as Supplier[]) || [],
        sales: (pkg.sales as Sale[]) || [],
        saleItems: (pkg.saleItems as SaleItem[]) || [],
        quotes: (pkg.quotes as Quote[]) || [],
        quoteItems: (pkg.quoteItems as QuoteItem[]) || [],
        deliveryNotes: (pkg.deliveryNotes as DeliveryNote[]) || [],
        deliveryNoteItems: (pkg.deliveryNoteItems as DeliveryNoteItem[]) || [],
        expenses: (pkg.expenses as Expense[]) || [],
        casheaSettlements: (pkg.casheaSettlements as CasheaSettlement[]) || [],
        posTerminalRecords: (pkg.posTerminalRecords as PosTerminalRecord[]) || [],
        purchaseInvoices: (pkg.purchaseInvoices as PurchaseInvoice[]) || [],
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function deleteWorkspaceBackupFromSupabase(
  user: CloudUser,
  rawInstanceId: string
): Promise<void> {
  const client = requireSupabaseClient();
  const instanceId = sanitizeInstanceId(rawInstanceId);
  const email = (user.email || '').trim().toLowerCase();

  if (instanceId === 'latest' && email) {
    const { error } = await client.from('company_backups').delete().eq('googleAccount', email);
    if (error) throw new Error(error.message);
    return;
  }

  const { data: rows } = await client
    .from('user_backups')
    .select('id, backup_data')
    .eq('user_id', user.uid);
  const match = (rows || []).find(
    (r) => String((r.backup_data as any)?.instanceId || r.id) === instanceId
  );
  if (match) {
    const { error } = await client.from('user_backups').delete().eq('id', match.id);
    if (error) throw new Error(error.message);
  }
}

// =========================================================================
// SINCRONIZACIÓN EN TIEMPO REAL CON SUPABASE REALTIME
// =========================================================================

export function startRealtimeSupabaseSync(
  user: CloudUser,
  isAdminDoc: boolean,
  callbacks: {
    onLicenseChange: (license: AccountLicense | null) => void;
    onAdminLicensesList: (licenses: AccountLicense[]) => void;
    onCompanyProfileChange?: (profile: CloudCompanyProfile | null) => void;
    onUsersChange?: (users: User[]) => void;
    onProductsChange?: (products: Product[]) => void;
    onCustomersChange?: (customers: Customer[]) => void;
    onSuppliersChange?: (suppliers: Supplier[]) => void;
    onPurchaseInvoicesChange?: (invoices: PurchaseInvoice[]) => void;
    onExpensesChange?: (expenses: Expense[]) => void;
    onQuotesChange?: (quotes: Quote[], items: CloudQuoteItemDoc[]) => void;
    onCasheaSettlementsChange?: (settlements: CasheaSettlement[]) => void;
    onPosTerminalRecordsChange?: (records: PosTerminalRecord[]) => void;
    onSalesChange?: (sales: Sale[], saleItems: CloudSaleItemDoc[]) => void;
    onDeliveryNotesChange?: (notes: DeliveryNote[], noteItems: CloudDeliveryNoteItemDoc[]) => void;
    onOrdersChange: (orders: Order[], items: OrderItem[], newlyReady: Order[]) => void;
    onDevicesChange: (devices: DeviceRecord[]) => void;
    onCatalogStateChange: (state: CatalogStateIndex | null) => void;
    onRemoteEncryptedBackup: (meta: { deviceId: string; exportedAtMs: number; storeName: string }) => void;
  }
): RealtimeSyncHandle {
  const client = getSupabaseClient();
  if (!client) {
    return { stopSync: () => undefined };
  }

  const email = (user.email || '').trim().toLowerCase();
  if (email) cachedSessionEmail = email;
  const isAdmin = isGlobalLicenseAdmin(email, isAdminDoc, user.emailVerified);
  const localDeviceId = getOrCreateLocalDeviceId();
  let stopped = false;
  let negocioIdCache = '';

  const knownOrderStatuses = new Map<string, OrderStatus>();
  let firstOrdersLoad = true;
  let lastNotifiedBackupMs = 0;

  const loadLicense = async () => {
    if (!email || stopped) return;
    const { data } = await fetchUserLicenseRow(email);
    if (!stopped) callbacks.onLicenseChange(data ? mapRowToLicense(data) : null);
  };

  const loadAdminLicenses = async () => {
    if (!isAdmin || stopped) return;
    const { data } = await client
      .from('user_licenses')
      .select('*')
      .order('created_at', { ascending: false });
    if (!stopped && data) callbacks.onAdminLicensesList(data.map(mapRowToLicense));
  };

  const loadProducts = async () => {
    if (!callbacks.onProductsChange || stopped || !email) return;
    const { data } = await client
      .from('pos_products')
      .select('*')
      .eq('ownerEmail', email);
    if (!stopped && data) callbacks.onProductsChange(data.map(mapRowToProduct));
  };

  const loadCustomers = async () => {
    if (!callbacks.onCustomersChange || stopped || !email) return;
    const list = await fetchCustomersFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onCustomersChange(list);
  };

  const loadSuppliers = async () => {
    if (!callbacks.onSuppliersChange || stopped || !email) return;
    const list = await fetchSuppliersFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onSuppliersChange(list);
  };

  const loadPurchaseInvoices = async () => {
    if (!callbacks.onPurchaseInvoicesChange || stopped || !email) return;
    const list = await fetchPurchaseInvoicesFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onPurchaseInvoicesChange(list);
  };

  const loadExpenses = async () => {
    if (!callbacks.onExpensesChange || stopped || !email) return;
    const list = await fetchExpensesFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onExpensesChange(list);
  };

  const loadQuotesAndItems = async () => {
    if (!callbacks.onQuotesChange || stopped || !email) return;
    const result = await fetchQuotesFromSupabase(user).catch(() => ({ quotes: [], items: [] }));
    if (!stopped) callbacks.onQuotesChange(result.quotes, result.items);
  };

  const loadCasheaSettlements = async () => {
    if (!callbacks.onCasheaSettlementsChange || stopped || !email) return;
    const list = await fetchCasheaSettlementsFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onCasheaSettlementsChange(list);
  };

  const loadTerminalRecords = async () => {
    if (!callbacks.onPosTerminalRecordsChange || stopped || !email) return;
    const list = await fetchTerminalRecordsFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onPosTerminalRecordsChange(list);
  };

  const loadSalesAndItems = async () => {
    if (!callbacks.onSalesChange || stopped || !email) return;
    const [salesRes, itemsRes] = await Promise.all([
      client.from('pos_sales').select('*').eq('ownerEmail', email).order('timestamp', { ascending: false }),
      client.from('pos_sale_items').select('*').eq('ownerEmail', email),
    ]);
    if (stopped) return;
    const sales = (salesRes.data || []).map(mapRowToSale);
    const items: CloudSaleItemDoc[] = (itemsRes.data || []).map((r) => ({
      id: String(r.id),
      saleCloudId: String(r.saleId || ''),
      productCloudId: String(r.productId || ''),
      productName: String(r.productName || ''),
      quantity: Number(r.quantity || 0),
      priceUsd: Number(r.priceUsd || 0),
      taxExempt: Boolean(r.isTaxExempt),
      commissionUsd: Number(r.commissionUsd || 0),
    }));
    callbacks.onSalesChange(sales, items);
  };

  const loadDeliveryNotesAndItems = async () => {
    if (!callbacks.onDeliveryNotesChange || stopped || !email) return;
    const [notesRes, itemsRes] = await Promise.all([
      client
        .from('pos_delivery_notes')
        .select('*')
        .eq('ownerEmail', email)
        .order('timestamp', { ascending: false }),
      client.from('pos_delivery_note_items').select('*').eq('ownerEmail', email),
    ]);
    if (stopped) return;
    const notes = (notesRes.data || []).map(mapRowToDeliveryNote);
    const items: CloudDeliveryNoteItemDoc[] = (itemsRes.data || []).map((r) => ({
      id: String(r.id),
      deliveryNoteCloudId: String(r.deliveryNoteId || ''),
      productCloudId: String(r.productId || ''),
      productName: String(r.productName || ''),
      quantity: Number(r.quantity || 0),
      priceUsd: Number(r.priceUsd || 0),
    }));
    callbacks.onDeliveryNotesChange(notes, items);
  };

  const loadOrdersAndItems = async () => {
    if (stopped) return;
    if (!negocioIdCache) {
      const { data: neg } = await client
        .from('negocios')
        .select('id')
        .eq('dueno', user.uid)
        .maybeSingle();
      if (!neg) {
        if (!stopped) callbacks.onOrdersChange([], [], []);
        return;
      }
      negocioIdCache = String(neg.id);
    }

    const { data: pedRows } = await client
      .from('pedidos')
      .select('*')
      .eq('negocio_id', negocioIdCache)
      .order('creado', { ascending: false });
    if (stopped) return;

    const orders: Order[] = [];
    const items: OrderItem[] = [];
    const newlyReady: Order[] = [];
    let nextItemId = 1;

    (pedRows || []).forEach((r, idx) => {
      const mapped = mapPedidoToOrder(r, idx);
      const key = mapped.order.cloudId || mapped.order.orderNumber;
      const prev = knownOrderStatuses.get(key);
      if (!firstOrdersLoad && prev && prev !== 'ENTREGADO' && mapped.order.status === 'ENTREGADO') {
        newlyReady.push(mapped.order);
      }
      knownOrderStatuses.set(key, mapped.order.status);
      orders.push(mapped.order);
      for (const it of mapped.items) {
        items.push({ ...it, id: nextItemId++ });
      }
    });
    firstOrdersLoad = false;
    callbacks.onOrdersChange(orders, items, newlyReady);
  };

  const loadDevices = async () => {
    if (stopped || !email) return;
    const { data } = await client.from('pos_devices').select('*').eq('ownerEmail', email);
    if (stopped || !data) return;
    const list: DeviceRecord[] = data.map((r) => ({
      id: String(r.id),
      userId: String(r.ownerUid || user.uid),
      deviceModel: String(r.deviceModel || 'Terminal'),
      googleEmail: String(r.ownerEmail || email),
      lastActiveAtMs: isoToMs(r.lastActiveAt || r.registeredAt),
      isCurrentDevice: String(r.id) === localDeviceId,
    }));
    list.sort((a, b) => b.lastActiveAtMs - a.lastActiveAtMs);
    callbacks.onDevicesChange(list);
  };

  const loadCatalogState = async () => {
    if (stopped) return;
    const idx = await readCatalogStateIndex(user.uid);
    if (idx?.negocioId) negocioIdCache = idx.negocioId;
    if (!stopped) callbacks.onCatalogStateChange(idx);
  };

  const loadLatestBackupMeta = async () => {
    if (stopped || !email) return;
    const { data } = await client
      .from('pos_backups')
      .select('deviceId, exportedAtMs')
      .eq('ownerEmail', email)
      .order('exportedAtMs', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!stopped && data) {
      const exportedAtMs = Number(data.exportedAtMs || 0);
      const remoteDeviceId = String(data.deviceId || '');
      if (exportedAtMs > lastNotifiedBackupMs && remoteDeviceId && remoteDeviceId !== localDeviceId) {
        lastNotifiedBackupMs = exportedAtMs;
        callbacks.onRemoteEncryptedBackup({
          deviceId: remoteDeviceId,
          exportedAtMs,
          storeName: '',
        });
      } else if (exportedAtMs > lastNotifiedBackupMs) {
        lastNotifiedBackupMs = exportedAtMs;
      }
    }
  };

  const loadCompanyProfile = async () => {
    if (!callbacks.onCompanyProfileChange || stopped || !email) return;
    const profile = await fetchCompanyProfileFromSupabase(user).catch(() => null);
    if (!stopped) callbacks.onCompanyProfileChange(profile);
  };

  const loadPosUsers = async () => {
    if (!callbacks.onUsersChange || stopped || !email) return;
    const list = await fetchPosUsersFromSupabase(user).catch(() => []);
    if (!stopped) callbacks.onUsersChange(list);
  };

  // Carga inicial paralela
  void loadLicense();
  void loadAdminLicenses();
  void loadCompanyProfile();
  void loadPosUsers();
  void loadProducts();
  void loadCustomers();
  void loadSuppliers();
  void loadPurchaseInvoices();
  void loadExpenses();
  void loadQuotesAndItems();
  void loadCasheaSettlements();
  void loadTerminalRecords();
  void loadSalesAndItems();
  void loadDeliveryNotesAndItems();
  void loadOrdersAndItems();
  void loadDevices();
  void loadCatalogState();
  void loadLatestBackupMeta();

  // Suscripción en tiempo real a cambios Postgres en las tablas reales
  const channel = client
    .channel(`smartpos286_${user.uid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'user_licenses' }, () => {
      void loadLicense();
      void loadAdminLicenses();
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_company_profiles', filter: `ownerEmail=eq.${email}` },
      () => void loadCompanyProfile()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_users', filter: `ownerEmail=eq.${email}` },
      () => void loadPosUsers()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_products', filter: `ownerEmail=eq.${email}` },
      () => void loadProducts()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_customers', filter: `ownerEmail=eq.${email}` },
      () => void loadCustomers()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_suppliers', filter: `ownerEmail=eq.${email}` },
      () => void loadSuppliers()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_purchase_invoices', filter: `ownerEmail=eq.${email}` },
      () => void loadPurchaseInvoices()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_expenses', filter: `ownerEmail=eq.${email}` },
      () => void loadExpenses()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_quotes', filter: `ownerEmail=eq.${email}` },
      () => void loadQuotesAndItems()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_quote_items', filter: `ownerEmail=eq.${email}` },
      () => void loadQuotesAndItems()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_cashea_settlements', filter: `ownerEmail=eq.${email}` },
      () => void loadCasheaSettlements()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_terminal_records', filter: `ownerEmail=eq.${email}` },
      () => void loadTerminalRecords()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_sales', filter: `ownerEmail=eq.${email}` },
      () => void loadSalesAndItems()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_sale_items', filter: `ownerEmail=eq.${email}` },
      () => void loadSalesAndItems()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_delivery_notes', filter: `ownerEmail=eq.${email}` },
      () => void loadDeliveryNotesAndItems()
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_delivery_note_items', filter: `ownerEmail=eq.${email}` },
      () => void loadDeliveryNotesAndItems()
    )
    .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, () => {
      void loadOrdersAndItems();
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_devices', filter: `ownerEmail=eq.${email}` },
      () => void loadDevices()
    )
    .on('postgres_changes', { event: '*', schema: 'public', table: 'productos' }, () => {
      void loadCatalogState();
    })
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'pos_backups', filter: `ownerEmail=eq.${email}` },
      () => void loadLatestBackupMeta()
    )
    .subscribe();

  return {
    stopSync: () => {
      stopped = true;
      void client.removeChannel(channel);
    },
  };
}

// =========================================================================
// CONFIGURACION DE LA IMPRENTA DIGITAL RESPALDADA CON LA CUENTA
// Vive en la fila de pos_company_profiles de la cuenta (columnas imprenta*),
// que es la fila que ya existe por cuenta. RLS: solo la sesion del dueño.
// =========================================================================

export interface AccountImprentaSettings {
  enabled: boolean;
  baseUrl: string;
  usuario: string;
  clave: string;
  serie: string;
  ambiente: 'DEMO' | 'PROD';
  correoRespaldo: string;
  updatedAt: string | null;
}

function normalizeImprentaRow(row: Record<string, unknown> | null): AccountImprentaSettings | null {
  if (!row) return null;
  return {
    enabled: Boolean(row.imprentaEnabled),
    baseUrl: String(row.imprentaBaseUrl ?? ''),
    usuario: String(row.imprentaUsuario ?? ''),
    clave: String(row.imprentaClave ?? ''),
    serie: String(row.imprentaSerie ?? ''),
    ambiente: String(row.imprentaAmbiente ?? 'DEMO').toUpperCase() === 'PROD' ? 'PROD' : 'DEMO',
    correoRespaldo: String(row.imprentaFallbackEmail ?? ''),
    updatedAt: row.imprentaUpdatedAt ? String(row.imprentaUpdatedAt) : null,
  };
}

/** Lee la configuracion de imprenta guardada en la cuenta. null = la cuenta no tiene fila. */
export async function readImprentaSettings(uid: string): Promise<AccountImprentaSettings | null> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  if (!owner.email) return null;
  const { data, error } = await client
    .from('pos_company_profiles')
    .select(
      'imprentaEnabled, imprentaBaseUrl, imprentaUsuario, imprentaClave, imprentaSerie, imprentaAmbiente, imprentaFallbackEmail, imprentaUpdatedAt'
    )
    .eq('ownerEmail', owner.email)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeImprentaRow((data as Record<string, unknown> | null) ?? null);
}

/** Guarda la configuracion de imprenta en la cuenta. Solo la escribe una sesion del dueño (RLS). */
export async function writeImprentaSettings(
  uid: string,
  config: ImprentaDigitalConfig,
  deviceId?: string
): Promise<boolean> {
  const client = requireSupabaseClient();
  const owner = await resolveOwnerContext(uid);
  if (!owner.email) return false;
  const { error } = await client.from('pos_company_profiles').upsert(
    {
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      imprentaEnabled: Boolean(config.enabled),
      imprentaBaseUrl: String(config.baseUrl ?? '').trim(),
      imprentaUsuario: String(config.usuario ?? '').trim(),
      imprentaClave: String(config.clave ?? ''),
      imprentaSerie: String(config.serie ?? '').trim(),
      imprentaAmbiente: config.ambiente === 'PROD' ? 'PROD' : 'DEMO',
      imprentaFallbackEmail: String(config.correoRespaldo ?? '').trim(),
      imprentaUpdatedAt: new Date().toISOString(),
      imprentaUpdatedByDevice: deviceId || getOrCreateLocalDeviceId(),
    },
    { onConflict: 'ownerEmail' }
  );
  if (error) throw new Error(error.message);
  return true;
}
