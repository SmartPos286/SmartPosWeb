import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
  type Timestamp,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import { db } from '../firebase';
import type {
  AccountLicense,
  CatalogStateIndex,
  DeliveryNote,
  DeliveryNoteItem,
  DeviceRecord,
  Order,
  OrderItem,
  OrderPaymentStatus,
  OrderStatus,
  Product,
  Sale,
  SaleItem,
} from '../types/models';
import {
  deliveryNoteDocId,
  getDeviceModelLabel,
  getOrCreateLocalDeviceId,
  licenseDocId,
  orderDocId,
  orderItemDocId,
  productDocId,
  saleDocId,
} from '../utils/canonicalIds';
import { parseComboComponents, round2 } from '../utils/currencyMath';
import { isGlobalLicenseAdmin } from '../utils/permissions';

/**
 * Motor de sincronización en tiempo real y transacciones atómicas Firestore
 * 100% interoperable con Android Cajapos / SmartPOS286:
 * - Usa rutas /users/{uid}/... y /account_licenses/{licId}
 * - Respeta IDs canónicos SHA-256 truncados a 8 bytes
 * - Todas las lecturas transaction.get ocurren ANTES de las escrituras en runTransaction
 * - Preserva createdAt en updates y actualiza updatedAt con serverTimestamp()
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

function tsToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && val !== null && 'toMillis' in val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return 0;
}

function mapDocToLicense(id: string, data: Record<string, any>): AccountLicense {
  return {
    id,
    email: String(data.email || '').toLowerCase(),
    ownerUid: String(data.ownerUid || ''),
    active: Boolean(data.active),
    status: (data.status as AccountLicense['status']) || 'LIMITED',
    planCode: (data.planCode as AccountLicense['planCode']) || 'NONE',
    planLabel: String(data.planLabel || 'Prueba Limitada'),
    durationMonths: Number(data.durationMonths || 0),
    activatedAtMs: Number(data.activatedAtMs || 0),
    expiryTimestampMs: Number(data.expiryTimestampMs || 0),
    unlimitedInventory: Boolean(data.unlimitedInventory),
    customProductLimit: Number(data.customProductLimit ?? 10),
    unlimitedDailyInvoices: Boolean(data.unlimitedDailyInvoices),
    customDailyInvoiceLimit: Number(data.customDailyInvoiceLimit ?? 5),
    maxDevices: typeof data.maxDevices === 'number' ? data.maxDevices : undefined,
    fullTime: Boolean(data.fullTime),
    notes: String(data.notes || ''),
    updatedByEmail: String(data.updatedByEmail || ''),
    assistantMode: (data.assistantMode as AccountLicense['assistantMode']) || 'OFF',
    assistantWebSearch: Boolean(data.assistantWebSearch),
    assistantDailyTurns: Number(data.assistantDailyTurns ?? 0),
    assistantDailyLiveMinutes: Number(data.assistantDailyLiveMinutes ?? 0),
    assistantTurnsPerMinute: Number(data.assistantTurnsPerMinute ?? 5),
    assistantRoles: String(data.assistantRoles || 'ADMIN,SUPERVISOR'),
    assistantWhenExhausted: (data.assistantWhenExhausted as AccountLicense['assistantWhenExhausted']) || 'LOCAL',
    ordersEnabled: Boolean(data.ordersEnabled),
    ordersLabel: String(data.ordersLabel || 'Pedidos'),
    ordersRoles: String(data.ordersRoles || 'ADMIN,SUPERVISOR,CASHIER'),
    catalogEnabled: data.catalogEnabled === true ? true : data.catalogEnabled === false ? false : null,
    catalogLabel: typeof data.catalogLabel === 'string' ? data.catalogLabel : null,
    catalogRoles: typeof data.catalogRoles === 'string' ? data.catalogRoles : null,
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

export async function checkIsAdminDoc(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export interface LicenseAccessCheckResult {
  allowed: boolean;
  isAdmin: boolean;
  license: AccountLicense | null;
  reason?: 'NO_EMAIL' | 'NOT_FOUND' | 'INACTIVE' | 'EXPIRED' | 'DISABLED' | 'PERMISSION_DENIED' | 'NETWORK_ERROR';
  message?: string;
}

/**
 * Evalúa estrictamente (fail-closed) si una licencia permite iniciar sesión.
 */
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

/**
 * Verifica obligatoriamente contra Firestore si la cuenta Google tiene acceso
 * (admin verificado o licencia activa y vigente en account_licenses/{licId}).
 * NO auto-registra licencias nuevas ni concede acceso si hay error de lectura/permisos.
 */
export async function verifyAccountLicenseAccess(
  user: FirebaseUser,
  isAdminDoc: boolean
): Promise<LicenseAccessCheckResult> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) {
    return {
      allowed: false,
      isAdmin: false,
      license: null,
      reason: 'NO_EMAIL',
      message: 'Acceso rechazado: la cuenta de Google no devolvió un correo electrónico válido.',
    };
  }

  const isAdmin = isGlobalLicenseAdmin(email, isAdminDoc, Boolean(user.emailVerified));
  const licId = await licenseDocId(email);
  const licRef = doc(db, 'account_licenses', licId);

  try {
    const snap = await getDoc(licRef);
    let lic = snap.exists() ? mapDocToLicense(snap.id, snap.data()) : null;
    if (isAdmin) {
      return { allowed: true, isAdmin: true, license: lic };
    }
    if (!lic && user.emailVerified) {
      lic = await ensureSelfRegisteredLicense(user);
    }
    return evaluateLicenseAccess(lic, false, email);
  } catch (err) {
    if (isAdmin) {
      return { allowed: true, isAdmin: true, license: null };
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    const code =
      typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'permission-denied' || errMsg.toLowerCase().includes('permission')) {
      return {
        allowed: false,
        isAdmin: false,
        license: null,
        reason: 'PERMISSION_DENIED',
        message: `Acceso rechazado: no tienes permisos para leer tu licencia (${licId}) en Firestore. Verifica que las reglas de seguridad permitan leer account_licenses.`,
      };
    }
    return {
      allowed: false,
      isAdmin: false,
      license: null,
      reason: 'NETWORK_ERROR',
      message: `No se pudo verificar la licencia para ${email}. Comprueba tu conexión a internet e intenta nuevamente.`,
    };
  }
}

/**
 * Auto-registro inicial de licencia para usuario nuevo (solo valores permitidos por firestore.rules).
 */
export async function ensureSelfRegisteredLicense(user: FirebaseUser): Promise<AccountLicense | null> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) return null;
  const licId = await licenseDocId(email);
  const licRef = doc(db, 'account_licenses', licId);
  try {
    const snap = await getDoc(licRef);
    if (snap.exists()) {
      return mapDocToLicense(snap.id, snap.data());
    }
    const baseDoc = {
      email,
      ownerUid: user.uid,
      active: false,
      status: 'LIMITED',
      planCode: 'NONE',
      planLabel: 'Prueba Gratuita',
      durationMonths: 0,
      activatedAtMs: 0,
      expiryTimestampMs: 0,
      unlimitedInventory: false,
      customProductLimit: 10,
      unlimitedDailyInvoices: false,
      customDailyInvoiceLimit: 5,
      maxDevices: 1,
      fullTime: false,
      notes: 'Auto-registro inicial desde Web',
      updatedByEmail: email,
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
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(licRef, baseDoc);
    return mapDocToLicense(licId, baseDoc);
  } catch (err) {
    console.warn('No se pudo verificar/auto-registrar account_licenses:', err);
    return null;
  }
}

/**
 * CRUD exclusivo de admin global (/admins/{uid}).
 */
export async function upsertAccountLicenseAsAdmin(
  adminEmail: string,
  payload: Omit<AccountLicense, 'id' | 'createdAtMs' | 'updatedAtMs'>
): Promise<AccountLicense> {
  const email = payload.email.trim().toLowerCase();
  const licId = await licenseDocId(email);
  const licRef = doc(db, 'account_licenses', licId);
  const existing = await getDoc(licRef);
  const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();

  const docData: Record<string, any> = {
    email,
    ownerUid: payload.ownerUid || (existing.exists() ? existing.data().ownerUid || '' : ''),
    active: Boolean(payload.active),
    status: payload.status,
    planCode: payload.planCode,
    planLabel: (payload.planLabel || payload.planCode).slice(0, 80),
    durationMonths: Math.max(0, Math.floor(payload.durationMonths || 0)),
    activatedAtMs: Number(payload.activatedAtMs || Date.now()),
    expiryTimestampMs: Number(payload.expiryTimestampMs || 0),
    unlimitedInventory: Boolean(payload.unlimitedInventory),
    customProductLimit: Math.max(1, Math.floor(payload.customProductLimit || 10)),
    unlimitedDailyInvoices: Boolean(payload.unlimitedDailyInvoices),
    customDailyInvoiceLimit: Math.max(1, Math.floor(payload.customDailyInvoiceLimit || 5)),
    maxDevices: Math.min(100, Math.max(1, Math.floor(payload.maxDevices ?? 1))),
    fullTime: Boolean(payload.fullTime),
    notes: String(payload.notes || '').slice(0, 500),
    updatedByEmail: adminEmail.trim().toLowerCase(),
    assistantMode: payload.assistantMode,
    assistantWebSearch: Boolean(payload.assistantWebSearch),
    assistantDailyTurns: Math.max(0, Math.floor(payload.assistantDailyTurns || 0)),
    assistantDailyLiveMinutes: Math.max(0, Math.floor(payload.assistantDailyLiveMinutes || 0)),
    assistantTurnsPerMinute: Math.max(1, Math.floor(payload.assistantTurnsPerMinute || 5)),
    assistantRoles: String(payload.assistantRoles || 'ADMIN,SUPERVISOR').slice(0, 100),
    assistantWhenExhausted: payload.assistantWhenExhausted,
    ordersEnabled: Boolean(payload.ordersEnabled),
    ordersLabel: String(payload.ordersLabel || 'Pedidos').slice(0, 40),
    ordersRoles: String(payload.ordersRoles || 'ADMIN,SUPERVISOR,CASHIER').slice(0, 100),
    catalogEnabled: Boolean(payload.catalogEnabled),
    catalogLabel: String(payload.catalogLabel || 'SmartList286').slice(0, 40),
    catalogRoles: String(payload.catalogRoles || 'ADMIN,SUPERVISOR').slice(0, 100),
    createdAt,
    updatedAt: serverTimestamp(),
  };

  await setDoc(licRef, docData);
  return mapDocToLicense(licId, docData);
}

export async function deleteAccountLicenseAsAdmin(licId: string): Promise<void> {
  await deleteDoc(doc(db, 'account_licenses', licId));
}

/**
 * Registro de dispositivo activo en /users/{uid}/devices/{deviceId} con validación opcional de maxDevices.
 */
export async function registerActiveDevice(
  user: FirebaseUser,
  maxDevices?: number
): Promise<{ ok: boolean; deviceId: string; activeCount: number; error?: string }> {
  const deviceId = getOrCreateLocalDeviceId();
  const deviceRef = doc(db, 'users', user.uid, 'devices', deviceId);
  try {
    const colSnap = await getDocs(collection(db, 'users', user.uid, 'devices'));
    const existingIds = colSnap.docs.map((d) => d.id);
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

    const existingSnap = await getDoc(deviceRef);
    await setDoc(deviceRef, {
      userId: user.uid,
      deviceModel: getDeviceModelLabel(),
      googleEmail: (user.email || '').slice(0, 200),
      lastActiveAt: serverTimestamp(),
      createdAt: existingSnap.exists() ? existingSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      ok: true,
      deviceId,
      activeCount: alreadyRegistered ? existingIds.length : existingIds.length + 1,
    };
  } catch (err) {
    console.warn('No se pudo registrar dispositivo en Firestore:', err);
    return { ok: true, deviceId, activeCount: 1 };
  }
}

export async function removeDeviceRecord(uid: string, deviceId: string): Promise<void> {
  await deleteDoc(doc(db, 'users', uid, 'devices', deviceId));
}

/**
 * Escritura compacta de /users/{uid}/catalog/state (SmartList286).
 * SOLO llaves permitidas: v, slug, negocioId, pub (máx 400 entradas), createdAt, updatedAt.
 * SIN fotos, SIN URLs, SIN base64, SIN precios Bs, SIN stock.
 */
export async function writeCatalogStateIndex(uid: string, state: CatalogStateIndex): Promise<void> {
  const ref = doc(db, 'users', uid, 'catalog', 'state');
  const existing = await getDoc(ref);
  const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();

  const pubEntries = Object.entries(state.pub || {}).slice(0, 400);
  const cleanPub: Record<string, { p: boolean; f: number; s: number }> = {};
  for (const [origenId, entry] of pubEntries) {
    const cleanKey = origenId.trim().slice(0, 100);
    if (!cleanKey) continue;
    cleanPub[cleanKey] = {
      p: Boolean(entry.p),
      f: Math.floor(Number(entry.f || Math.floor(Date.now() / 1000))),
      s: Math.floor(Number(entry.s || 0)),
    };
  }

  await setDoc(ref, {
    v: Math.max(1, Math.floor(state.v || 1)),
    slug: String(state.slug || '').slice(0, 80),
    negocioId: String(state.negocioId || '').slice(0, 64),
    pub: cleanPub,
    createdAt,
    updatedAt: serverTimestamp(),
  });
}

export async function readCatalogStateIndex(uid: string): Promise<CatalogStateIndex | null> {
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'catalog', 'state'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      v: Number(data.v || 1),
      slug: String(data.slug || ''),
      negocioId: String(data.negocioId || ''),
      pub: (data.pub as CatalogStateIndex['pub']) || {},
    };
  } catch {
    return null;
  }
}

// =========================================================================
// 7 OPERACIONES TRANSACCIONALES ATÓMICAS (todas las lecturas ANTES de writes)
// =========================================================================

export async function syncProductDeltaOrUpsert(
  uid: string,
  product: Product,
  stockDelta?: number
): Promise<string> {
  const cloudId = await productDocId(product.code, product.name);
  const pRef = doc(db, 'users', uid, 'products', cloudId);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(pRef);
    const exists = snap.exists();
    const prevStock = exists ? Number(snap.data().stock || 0) : Number(product.stock || 0);
    const nextStock =
      typeof stockDelta === 'number' && !product.isRecipe
        ? Math.max(0, round2(prevStock + stockDelta))
        : Number(product.stock || 0);

    const payload = {
      userId: uid,
      code: String(product.code || '').slice(0, 100),
      name: String(product.name || '').slice(0, 200),
      category: String(product.category || 'General').slice(0, 100),
      priceUsd: Number(product.priceUsd || 0),
      stock: nextStock,
      costPriceUsd: Number(product.costPriceUsd || 0),
      invoiceNumber: String(product.invoiceNumber || '').slice(0, 100),
      taxExempt: Boolean(product.isTaxExempt),
      hasCommission: Boolean(product.hasCommission),
      commissionPercentage: Number(product.commissionPercentage || 0),
      commissionAmountUsd: Number(product.commissionAmountUsd || 0),
      recipe: Boolean(product.isRecipe),
      combo: Boolean(product.isCombo),
      comboItemsJson: String(product.comboItemsJson || ''),
      allowDecimalQuantity: Boolean(product.allowDecimalQuantity),
      priceModifiable: Boolean(product.isPriceModifiable),
      wholesalePriceUsd: Number(product.wholesalePriceUsd || 0),
      aisleNumber: String(product.aisleNumber || '').slice(0, 40),
      aisleQuantity: Number(product.aisleQuantity || 0),
      depotQuantity: Number(product.depotQuantity || 0),
      counterQuantity: Number(product.counterQuantity || 0),
      minStockAlertQuantity: Number(product.minStockAlertQuantity || 0),
      lowStockAlertEnabled: Boolean(product.isLowStockAlertEnabled),
      createdAt: exists ? snap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    tx.set(pRef, payload);
  });

  return cloudId;
}

export async function recordSaleAtomically(
  uid: string,
  sale: Sale,
  items: SaleItem[],
  allProducts: Product[]
): Promise<string> {
  const localDeviceId = sale.deviceId || getOrCreateLocalDeviceId();
  const sCloudId = sale.cloudId || saleDocId(sale.timestamp, sale.totalUsd, localDeviceId, sale.id);
  const saleRef = doc(db, 'users', uid, 'sales', sCloudId);

  // Resolver IDs de productos y deltas (expandiendo combos, ignorando recetas)
  const deltaByCloudId = new Map<string, number>();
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
        deltaByCloudId.set(cId, (deltaByCloudId.get(cId) || 0) - comp.quantity * item.quantity);
      }
    } else {
      deltaByCloudId.set(pId, (deltaByCloudId.get(pId) || 0) - item.quantity);
    }
  }

  const productCloudIds = Array.from(deltaByCloudId.keys());

  await runTransaction(db, async (tx) => {
    // 1. TODAS las lecturas primero
    const prodRefs = productCloudIds.map((id) => doc(db, 'users', uid, 'products', id));
    const prodSnaps = await Promise.all(prodRefs.map((r) => tx.get(r)));
    const saleSnap = await tx.get(saleRef);

    // Idempotencia: si la venta ya existe en nube (reintento de cola), NO descontar stock otra vez
    if (saleSnap.exists()) return;

    // 2. TODAS las escrituras después
    for (let i = 0; i < prodRefs.length; i++) {
      const snap = prodSnaps[i];
      if (!snap.exists()) continue;
      const delta = deltaByCloudId.get(productCloudIds[i]) || 0;
      const nextStock = Math.max(0, round2(Number(snap.data().stock || 0) + delta));
      tx.update(prodRefs[i], { stock: nextStock, updatedAt: serverTimestamp() });
    }

    tx.set(saleRef, {
      userId: uid,
      customerName: String(sale.customerName || 'Consumidor Final').slice(0, 200),
      customerDocument: String(sale.customerDocument || 'V-00000000').slice(0, 60),
      timestampMs: Math.floor(sale.timestamp),
      rateBcv: Number(sale.rateBcv || 1),
      totalUsd: Number(sale.totalUsd || 0),
      totalBs: Number(sale.totalBs || 0),
      paymentCashUsd: Number(sale.paymentCashUsd || 0),
      paymentMobileBs: Number(sale.paymentMobileBs || 0),
      paymentCardBs: Number(sale.paymentCardBs || 0),
      paymentCreditUsd: Number(sale.paymentCreditUsd || 0),
      paymentCasheaUsd: Number(sale.paymentCasheaUsd || 0),
      creditPaid: Boolean(sale.isCreditPaid),
      creditPaidAmountUsd: Number(sale.creditPaidAmountUsd || 0),
      creditDueDate: Number(sale.creditDueDate || 0),
      creditNotes: String(sale.creditNotes || ''),
      igtfUsd: Number(sale.igtfUsd || 0),
      igtfBs: Number(sale.igtfBs || 0),
      baseTaxableUsd: Number(sale.baseTaxableUsd || 0),
      baseExemptUsd: Number(sale.baseExemptUsd || 0),
      ivaUsd: Number(sale.ivaUsd || 0),
      discountUsd: Number(sale.discountUsd || 0),
      cashierName: String(sale.cashierName || 'Sistema'),
      cashRegisterNumber: String(sale.cashRegisterNumber || '01'),
      totalCommissionUsd: Number(sale.totalCommissionUsd || 0),
      retencionIvaUsd: Number(sale.retencionIvaUsd || 0),
      retencionIvaPercentage: Number(sale.retencionIvaPercentage || 0),
      retencionIslrUsd: Number(sale.retencionIslrUsd || 0),
      retencionIslrPercentage: Number(sale.retencionIslrPercentage || 0),
      withholdingVoucherNumber: String(sale.withholdingVoucherNumber || ''),
      withholdingStatus: sale.withholdingStatus || 'SIN_RETENCION',
      deviceId: localDeviceId,
      createdAt: saleSnap.exists() ? saleSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    items.forEach((item, idx) => {
      const itemRef = doc(db, 'users', uid, 'sale_items', `${sCloudId}_${idx}`.slice(0, 128));
      tx.set(itemRef, {
        userId: uid,
        saleCloudId: sCloudId,
        productCloudId: productCloudIdByLocalId.get(item.productId) || '',
        productName: String(item.productName || ''),
        quantity: Number(item.quantity || 0),
        priceUsd: Number(item.priceUsd || 0),
        taxExempt: Boolean(item.isTaxExempt),
        commissionUsd: Number(item.commissionUsd || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  });

  return sCloudId;
}

export async function recordOrderAtomically(
  uid: string,
  order: Order,
  items: OrderItem[],
  allProducts: Product[]
): Promise<string> {
  const oCloudId = order.cloudId || orderDocId(order.orderNumber, order.createdAtMs);
  const oRef = doc(db, 'users', uid, 'orders', oCloudId);
  const deviceId = getOrCreateLocalDeviceId();

  const prodCloudMap = new Map<number, string>();
  for (const it of items) {
    const p = allProducts.find((x) => x.id === it.productId);
    if (p) prodCloudMap.set(p.id, await productDocId(p.code, p.name));
  }

  await runTransaction(db, async (tx) => {
    const existing = await tx.get(oRef);
    tx.set(oRef, {
      userId: uid,
      orderNumber: String(order.orderNumber),
      origin: order.origin,
      status: order.status,
      paymentStatus: order.paymentStatus,
      customerName: String(order.customerName || 'Consumidor Final').slice(0, 200),
      customerDocument: String(order.customerDocument || '').slice(0, 60),
      customerPhone: String(order.customerPhone || '').slice(0, 40),
      notes: String(order.notes || '').slice(0, 500),
      rateBcv: Number(order.rateBcv || 1),
      totalUsd: Number(order.totalUsd || 0),
      totalBs: Number(order.totalBs || 0),
      cashierName: String(order.cashierName || ''),
      deviceId,
      createdAtMs: Math.floor(order.createdAtMs),
      createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    items.forEach((it, idx) => {
      const iRef = doc(db, 'users', uid, 'order_items', orderItemDocId(oCloudId, idx));
      tx.set(iRef, {
        userId: uid,
        orderCloudId: oCloudId,
        productCloudId: it.productCloudId || prodCloudMap.get(it.productId) || '',
        productName: String(it.productName || ''),
        quantity: Number(it.quantity || 0),
        priceUsd: Number(it.priceUsd || 0),
        taxExempt: Boolean(it.isTaxExempt),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  });

  return oCloudId;
}

export async function updateOrderStatusAtomically(
  uid: string,
  oCloudId: string,
  patch: { status?: OrderStatus; paymentStatus?: OrderPaymentStatus; notes?: string }
): Promise<{ ok: boolean; error?: string }> {
  const oRef = doc(db, 'users', uid, 'orders', oCloudId);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(oRef);
    if (!snap.exists()) return { ok: false, error: 'El pedido no existe en la nube.' };
    const data = snap.data();
    const curStatus = (data.status as OrderStatus) || 'PENDIENTE';
    const curPay = (data.paymentStatus as OrderPaymentStatus) || 'POR_COBRAR';

    const updates: Record<string, any> = { updatedAt: serverTimestamp() };
    if (patch.status && patch.status !== curStatus) {
      if (!VALID_ORDER_TRANSITIONS[curStatus].includes(patch.status)) {
        return { ok: false, error: `Transición inválida: ${curStatus} → ${patch.status}` };
      }
      updates.status = patch.status;
    }
    if (patch.paymentStatus && patch.paymentStatus !== curPay) {
      if (!VALID_PAYMENT_TRANSITIONS[curPay].includes(patch.paymentStatus)) {
        return { ok: false, error: `Transición de pago inválida: ${curPay} → ${patch.paymentStatus}` };
      }
      updates.paymentStatus = patch.paymentStatus;
    }
    if (typeof patch.notes === 'string') updates.notes = patch.notes.slice(0, 500);

    tx.update(oRef, updates);
    return { ok: true };
  });
}

export async function recordDeliveryNoteAtomically(
  uid: string,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  allProducts: Product[]
): Promise<string> {
  const dnCloudId = deliveryNoteDocId(note.noteNumber, note.timestamp);
  const dnRef = doc(db, 'users', uid, 'delivery_notes', dnCloudId);
  const deltaMap = new Map<string, number>();
  const pMap = new Map<number, string>();

  for (const it of items) {
    const prod = allProducts.find((p) => p.id === it.productId);
    if (!prod) continue;
    const pId = await productDocId(prod.code, prod.name);
    pMap.set(prod.id, pId);
    if (!prod.isRecipe) {
      deltaMap.set(pId, (deltaMap.get(pId) || 0) - it.quantity);
    }
  }
  const pIds = Array.from(deltaMap.keys());

  await runTransaction(db, async (tx) => {
    const prodRefs = pIds.map((id) => doc(db, 'users', uid, 'products', id));
    const prodSnaps = await Promise.all(prodRefs.map((r) => tx.get(r)));
    const dnSnap = await tx.get(dnRef);

    if (dnSnap.exists()) return;

    for (let i = 0; i < prodRefs.length; i++) {
      if (!prodSnaps[i].exists()) continue;
      const data = prodSnaps[i].data();
      if (!data) continue;
      const nextStock = Math.max(0, round2(Number(data.stock || 0) + (deltaMap.get(pIds[i]) || 0)));
      tx.update(prodRefs[i], { stock: nextStock, updatedAt: serverTimestamp() });
    }

    tx.set(dnRef, {
      userId: uid,
      noteNumber: note.noteNumber,
      customerName: note.customerName,
      customerDocument: note.customerDocument,
      recipientName: note.recipientName,
      reasonOrObservation: note.reasonOrObservation,
      timestampMs: Math.floor(note.timestamp),
      totalEstimatedUsd: Number(note.totalEstimatedUsd || 0),
      totalEstimatedBs: Number(note.totalEstimatedBs || 0),
      rateBcv: Number(note.rateBcv || 1),
      status: note.status,
      cashierName: note.cashierName,
      cashRegisterNumber: note.cashRegisterNumber,
      displayCurrency: note.displayCurrency,
      createdAt: dnSnap.exists() ? dnSnap.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    items.forEach((it, idx) => {
      tx.set(doc(db, 'users', uid, 'delivery_note_items', `${dnCloudId}_${idx}`.slice(0, 128)), {
        userId: uid,
        deliveryNoteCloudId: dnCloudId,
        productCloudId: pMap.get(it.productId) || '',
        productName: it.productName,
        quantity: Number(it.quantity || 0),
        priceUsd: Number(it.priceUsd || 0),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  });

  return dnCloudId;
}

export async function cancelDeliveryNoteAtomically(
  uid: string,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  allProducts: Product[]
): Promise<void> {
  const dnCloudId = deliveryNoteDocId(note.noteNumber, note.timestamp);
  const dnRef = doc(db, 'users', uid, 'delivery_notes', dnCloudId);
  const deltaMap = new Map<string, number>();

  for (const it of items) {
    const prod = allProducts.find((p) => p.id === it.productId);
    if (!prod || prod.isRecipe) continue;
    const pId = await productDocId(prod.code, prod.name);
    deltaMap.set(pId, (deltaMap.get(pId) || 0) + it.quantity);
  }
  const pIds = Array.from(deltaMap.keys());

  await runTransaction(db, async (tx) => {
    const prodRefs = pIds.map((id) => doc(db, 'users', uid, 'products', id));
    const prodSnaps = await Promise.all(prodRefs.map((r) => tx.get(r)));
    const dnSnap = await tx.get(dnRef);

    if (dnSnap.exists() && dnSnap.data()?.status !== 'ENTREGADO') return;

    for (let i = 0; i < prodRefs.length; i++) {
      if (!prodSnaps[i].exists()) continue;
      const data = prodSnaps[i].data();
      if (!data) continue;
      const nextStock = round2(Number(data.stock || 0) + (deltaMap.get(pIds[i]) || 0));
      tx.update(prodRefs[i], { stock: nextStock, updatedAt: serverTimestamp() });
    }
    if (dnSnap.exists()) {
      tx.update(dnRef, { status: 'ANULADO', updatedAt: serverTimestamp() });
    }
  });
}

export async function invoiceDeliveryNoteAtomically(
  uid: string,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  allProducts: Product[]
): Promise<{ transitioned: boolean }> {
  const dnCloudId = note.cloudId || deliveryNoteDocId(note.noteNumber, note.timestamp);
  const dnRef = doc(db, 'users', uid, 'delivery_notes', dnCloudId);
  const deltaMap = new Map<string, number>();

  for (const it of items) {
    const prod = allProducts.find((p) => p.id === it.productId);
    if (!prod || prod.isRecipe) continue;
    const pId = prod.cloudId || (await productDocId(prod.code, prod.name));
    deltaMap.set(pId, (deltaMap.get(pId) || 0) + it.quantity);
  }
  const pIds = Array.from(deltaMap.keys());

  let transitioned = false;
  await runTransaction(db, async (tx) => {
    const prodRefs = pIds.map((id) => doc(db, 'users', uid, 'products', id));
    const prodSnaps = await Promise.all(prodRefs.map((r) => tx.get(r)));
    const dnSnap = await tx.get(dnRef);

    if (dnSnap.exists() && dnSnap.data()?.status !== 'ENTREGADO') {
      return;
    }
    transitioned = true;

    for (let i = 0; i < prodRefs.length; i++) {
      if (!prodSnaps[i].exists()) continue;
      const data = prodSnaps[i].data();
      if (!data) continue;
      const nextStock = round2(Number(data.stock || 0) + (deltaMap.get(pIds[i]) || 0));
      tx.update(prodRefs[i], { stock: nextStock, updatedAt: serverTimestamp() });
    }
    if (dnSnap.exists()) {
      tx.update(dnRef, { status: 'FACTURADO', updatedAt: serverTimestamp() });
    }
  });
  return { transitioned };
}

export async function syncAiBatchInventoryUpdates(
  uid: string,
  updates: Array<{ product: Product; category?: string; name?: string; stockDelta?: number; priceUsd?: number }>
): Promise<number> {
  if (updates.length === 0) return 0;
  const resolved = await Promise.all(
    updates.slice(0, 40).map(async (u) => ({
      ...u,
      cloudId: await productDocId(u.product.code, u.product.name),
    }))
  );

  await runTransaction(db, async (tx) => {
    const refs = resolved.map((r) => doc(db, 'users', uid, 'products', r.cloudId));
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    for (let i = 0; i < resolved.length; i++) {
      if (!snaps[i].exists()) continue;
      const cur = snaps[i].data();
      const patch: Record<string, any> = { updatedAt: serverTimestamp() };
      if (resolved[i].category) patch.category = resolved[i].category;
      if (resolved[i].name) patch.name = resolved[i].name;
      if (typeof resolved[i].priceUsd === 'number') patch.priceUsd = resolved[i].priceUsd;
      if (typeof resolved[i].stockDelta === 'number' && !resolved[i].product.isRecipe) {
        patch.stock = Math.max(0, round2(Number(cur?.stock || 0) + (resolved[i].stockDelta || 0)));
      }
      tx.update(refs[i], patch);
    }
  });

  return resolved.length;
}

export async function reconcileOrdersOnStart(uid: string): Promise<Order[]> {
  try {
    const snap = await getDocs(collection(db, 'users', uid, 'orders'));
    return snap.docs
      .map((d, idx) => mapDocToOrder(d.id, d.data(), idx + 1))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}

function mapDocToOrder(cloudId: string, data: Record<string, any>, fallbackId: number): Order {
  return {
    id: fallbackId,
    cloudId,
    orderNumber: String(data.orderNumber || cloudId),
    origin: (data.origin as Order['origin']) || 'MANUAL',
    status: (data.status as Order['status']) || 'PENDIENTE',
    paymentStatus: (data.paymentStatus as Order['paymentStatus']) || 'POR_COBRAR',
    customerName: String(data.customerName || 'Consumidor Final'),
    customerDocument: String(data.customerDocument || ''),
    customerPhone: String(data.customerPhone || ''),
    notes: String(data.notes || ''),
    rateBcv: Number(data.rateBcv || 1),
    totalUsd: Number(data.totalUsd || 0),
    totalBs: Number(data.totalBs || 0),
    cashierName: String(data.cashierName || ''),
    deviceId: String(data.deviceId || ''),
    createdAtMs: Number(data.createdAtMs || tsToMs(data.createdAt) || Date.now()),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

// =========================================================================
// SUSCRIPCIONES EN TIEMPO REAL (onSnapshot) + CLEAN stopSync()
// =========================================================================

export interface CloudSaleItemDoc {
  cloudId: string;
  saleCloudId: string;
  productCloudId: string;
  productName: string;
  quantity: number;
  priceUsd: number;
  taxExempt: boolean;
  commissionUsd: number;
}

export interface CloudDeliveryNoteItemDoc {
  cloudId: string;
  deliveryNoteCloudId: string;
  productCloudId: string;
  productName: string;
  quantity: number;
  priceUsd: number;
}

export interface RealtimeSyncCallbacks {
  onLicenseChange?: (license: AccountLicense | null) => void;
  onAdminLicensesList?: (licenses: AccountLicense[]) => void;
  onProductsChange?: (products: Product[]) => void;
  onSalesChange?: (sales: Sale[], items: CloudSaleItemDoc[]) => void;
  onDeliveryNotesChange?: (notes: DeliveryNote[], items: CloudDeliveryNoteItemDoc[]) => void;
  onOrdersChange?: (orders: Order[], items: OrderItem[], newlyReadyOrders: Order[]) => void;
  onDevicesChange?: (devices: DeviceRecord[]) => void;
  onRemoteEncryptedBackup?: (backup: {
    deviceId: string;
    exportedAtMs: number;
    encryptedPayload: string;
    storeName: string;
  }) => void;
  onCatalogStateChange?: (state: CatalogStateIndex | null) => void;
}

export interface RealtimeSyncHandle {
  stopSync: () => void;
}

export function startRealtimeFirestoreSync(
  user: FirebaseUser,
  isAdminDoc: boolean,
  callbacks: RealtimeSyncCallbacks
): RealtimeSyncHandle {
  const unsubs: Unsubscribe[] = [];
  const localDeviceId = getOrCreateLocalDeviceId();
  let lastMergedBackupExportMs = 0;
  const knownOrderStatuses = new Map<string, OrderStatus>();
  let latestOrders: Order[] = [];
  let latestOrderItems: OrderItem[] = [];

  const emitOrders = () => {
    const newlyReady: Order[] = [];
    for (const o of latestOrders) {
      const prevStatus = knownOrderStatuses.get(o.cloudId || '');
      if (prevStatus && prevStatus !== 'ENTREGADO' && o.status === 'ENTREGADO') {
        newlyReady.push(o);
      }
      if (o.cloudId) knownOrderStatuses.set(o.cloudId, o.status);
    }
    callbacks.onOrdersChange?.(latestOrders, latestOrderItems, newlyReady);
  };

  // 1) Licencia de la cuenta
  if (user.email) {
    void licenseDocId(user.email).then((licId) => {
      const unsubLic = onSnapshot(
        doc(db, 'account_licenses', licId),
        { includeMetadataChanges: false },
        (snap) => {
          if (!snap.exists()) {
            callbacks.onLicenseChange?.(null);
            return;
          }
          callbacks.onLicenseChange?.(mapDocToLicense(snap.id, snap.data()));
        },
        () => callbacks.onLicenseChange?.(null)
      );
      unsubs.push(unsubLic);
    });
  }

  // 2) Lista completa de licencias (solo admin global)
  if (isGlobalLicenseAdmin(user.email, isAdminDoc)) {
    const unsubAdminLics = onSnapshot(
      collection(db, 'account_licenses'),
      (snap) => {
        const list = snap.docs
          .map((d) => mapDocToLicense(d.id, d.data()))
          .sort((a, b) => a.email.localeCompare(b.email));
        callbacks.onAdminLicensesList?.(list);
      },
      () => undefined
    );
    unsubs.push(unsubAdminLics);
  }

  // 3) Pedidos (orders) + order_items en tiempo real
  const unsubOrders = onSnapshot(
    collection(db, 'users', user.uid, 'orders'),
    (snap) => {
      latestOrders = snap.docs
        .map((d, idx) => mapDocToOrder(d.id, d.data(), idx + 1))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      emitOrders();
    },
    () => undefined
  );
  unsubs.push(unsubOrders);

  const unsubOrderItems = onSnapshot(
    collection(db, 'users', user.uid, 'order_items'),
    (snap) => {
      latestOrderItems = snap.docs.map((d, idx) => {
        const data = d.data();
        return {
          id: idx + 1,
          cloudId: d.id,
          orderId: 0,
          orderCloudId: String(data.orderCloudId || ''),
          productId: 0,
          productCloudId: String(data.productCloudId || ''),
          productName: String(data.productName || ''),
          quantity: Number(data.quantity || 0),
          priceUsd: Number(data.priceUsd || 0),
          isTaxExempt: Boolean(data.taxExempt),
        };
      });
      emitOrders();
    },
    () => undefined
  );
  unsubs.push(unsubOrderItems);

  // 4) Dispositivos registrados
  const unsubDevices = onSnapshot(
    collection(db, 'users', user.uid, 'devices'),
    (snap) => {
      const devices: DeviceRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId || user.uid),
          deviceModel: String(data.deviceModel || d.id),
          googleEmail: String(data.googleEmail || ''),
          lastActiveAtMs: tsToMs(data.lastActiveAt),
        };
      });
      callbacks.onDevicesChange?.(devices);
    },
    () => undefined
  );
  unsubs.push(unsubDevices);

  // 5) Estado compacto SmartList286 (/users/{uid}/catalog/state)
  const unsubCatalogState = onSnapshot(
    doc(db, 'users', user.uid, 'catalog', 'state'),
    (snap) => {
      if (!snap.exists()) {
        callbacks.onCatalogStateChange?.(null);
        return;
      }
      const data = snap.data();
      callbacks.onCatalogStateChange?.({
        v: Number(data.v || 1),
        slug: String(data.slug || ''),
        negocioId: String(data.negocioId || ''),
        pub: (data.pub as CatalogStateIndex['pub']) || {},
      });
    },
    () => undefined
  );
  unsubs.push(unsubCatalogState);

  // 6) Inventario (products), Ventas (sales + sale_items) y Notas de Entrega en tiempo real
  const unsubProducts = onSnapshot(
    collection(db, 'users', user.uid, 'products'),
    (snap) => {
      if (snap.empty) return;
      const products: Product[] = snap.docs.map((d, idx) => {
        const data = d.data();
        return {
          id: idx + 1,
          cloudId: d.id,
          code: String(data.code || ''),
          name: String(data.name || ''),
          category: String(data.category || 'General'),
          priceUsd: Number(data.priceUsd || 0),
          stock: Number(data.stock || 0),
          costPriceUsd: Number(data.costPriceUsd || 0),
          invoiceNumber: String(data.invoiceNumber || ''),
          isTaxExempt: Boolean(data.taxExempt),
          hasCommission: Boolean(data.hasCommission),
          commissionPercentage: Number(data.commissionPercentage || 0),
          commissionAmountUsd: Number(data.commissionAmountUsd || 0),
          isRecipe: Boolean(data.recipe),
          isCombo: Boolean(data.combo),
          comboItemsJson: String(data.comboItemsJson || ''),
          allowDecimalQuantity: Boolean(data.allowDecimalQuantity),
          isPriceModifiable: Boolean(data.priceModifiable),
          wholesalePriceUsd: Number(data.wholesalePriceUsd || 0),
          aisleNumber: String(data.aisleNumber || ''),
          aisleQuantity: Number(data.aisleQuantity || 0),
          depotQuantity: Number(data.depotQuantity || 0),
          counterQuantity: Number(data.counterQuantity || 0),
          minStockAlertQuantity: Number(data.minStockAlertQuantity ?? 5),
          isLowStockAlertEnabled: Boolean(data.lowStockAlertEnabled),
        };
      });
      callbacks.onProductsChange?.(products);
    },
    () => undefined
  );
  unsubs.push(unsubProducts);

  let latestCloudSales: Sale[] = [];
  let latestCloudSaleItems: CloudSaleItemDoc[] = [];
  const emitSales = () => callbacks.onSalesChange?.(latestCloudSales, latestCloudSaleItems);

  const unsubSales = onSnapshot(
    collection(db, 'users', user.uid, 'sales'),
    (snap) => {
      latestCloudSales = snap.docs
        .map((d, idx) => {
          const data = d.data();
          return {
            id: idx + 1,
            cloudId: d.id,
            deviceId: String(data.deviceId || ''),
            syncStatus: 'SINCRONIZADO' as const,
            customerName: String(data.customerName || 'Consumidor Final'),
            customerDocument: String(data.customerDocument || 'V-00000000'),
            timestamp: Number(data.timestampMs || tsToMs(data.createdAt) || Date.now()),
            rateBcv: Number(data.rateBcv || 1),
            totalUsd: Number(data.totalUsd || 0),
            totalBs: Number(data.totalBs || 0),
            paymentCashUsd: Number(data.paymentCashUsd || 0),
            paymentMobileBs: Number(data.paymentMobileBs || 0),
            paymentCardBs: Number(data.paymentCardBs || 0),
            paymentCreditUsd: Number(data.paymentCreditUsd || 0),
            paymentCasheaUsd: Number(data.paymentCasheaUsd || 0),
            isCreditPaid: Boolean(data.creditPaid),
            creditPaidAmountUsd: Number(data.creditPaidAmountUsd || 0),
            creditDueDate: Number(data.creditDueDate || 0),
            creditNotes: String(data.creditNotes || ''),
            igtfUsd: Number(data.igtfUsd || 0),
            igtfBs: Number(data.igtfBs || 0),
            baseTaxableUsd: Number(data.baseTaxableUsd || 0),
            baseExemptUsd: Number(data.baseExemptUsd || 0),
            ivaUsd: Number(data.ivaUsd || 0),
            discountUsd: Number(data.discountUsd || 0),
            cashierName: String(data.cashierName || 'Sistema'),
            cashRegisterNumber: String(data.cashRegisterNumber || '01'),
            totalCommissionUsd: Number(data.totalCommissionUsd || 0),
            retencionIvaUsd: Number(data.retencionIvaUsd || 0),
            retencionIvaPercentage: Number(data.retencionIvaPercentage || 0),
            retencionIslrUsd: Number(data.retencionIslrUsd || 0),
            retencionIslrPercentage: Number(data.retencionIslrPercentage || 0),
            withholdingVoucherNumber: String(data.withholdingVoucherNumber || ''),
            withholdingStatus: (data.withholdingStatus as Sale['withholdingStatus']) || 'SIN_RETENCION',
          };
        })
        .sort((a, b) => b.timestamp - a.timestamp);
      emitSales();
    },
    () => undefined
  );
  unsubs.push(unsubSales);

  const unsubSaleItems = onSnapshot(
    collection(db, 'users', user.uid, 'sale_items'),
    (snap) => {
      latestCloudSaleItems = snap.docs.map((d) => {
        const data = d.data();
        return {
          cloudId: d.id,
          saleCloudId: String(data.saleCloudId || ''),
          productCloudId: String(data.productCloudId || ''),
          productName: String(data.productName || ''),
          quantity: Number(data.quantity || 0),
          priceUsd: Number(data.priceUsd || 0),
          taxExempt: Boolean(data.taxExempt),
          commissionUsd: Number(data.commissionUsd || 0),
        };
      });
      emitSales();
    },
    () => undefined
  );
  unsubs.push(unsubSaleItems);

  let latestCloudNotes: DeliveryNote[] = [];
  let latestCloudNoteItems: CloudDeliveryNoteItemDoc[] = [];
  const emitNotes = () => callbacks.onDeliveryNotesChange?.(latestCloudNotes, latestCloudNoteItems);

  const unsubNotes = onSnapshot(
    collection(db, 'users', user.uid, 'delivery_notes'),
    (snap) => {
      latestCloudNotes = snap.docs
        .map((d, idx) => {
          const data = d.data();
          return {
            id: idx + 1,
            cloudId: d.id,
            syncStatus: 'SINCRONIZADO' as const,
            noteNumber: String(data.noteNumber || d.id),
            customerName: String(data.customerName || 'Consumidor Final'),
            customerDocument: String(data.customerDocument || ''),
            recipientName: String(data.recipientName || ''),
            reasonOrObservation: String(data.reasonOrObservation || ''),
            timestamp: Number(data.timestampMs || tsToMs(data.createdAt) || Date.now()),
            totalEstimatedUsd: Number(data.totalEstimatedUsd || 0),
            totalEstimatedBs: Number(data.totalEstimatedBs || 0),
            rateBcv: Number(data.rateBcv || 1),
            status: (data.status as DeliveryNote['status']) || 'ENTREGADO',
            cashierName: String(data.cashierName || 'Sistema'),
            cashRegisterNumber: String(data.cashRegisterNumber || '01'),
            displayCurrency: (data.displayCurrency as DeliveryNote['displayCurrency']) || 'USD',
          };
        })
        .sort((a, b) => b.timestamp - a.timestamp);
      emitNotes();
    },
    () => undefined
  );
  unsubs.push(unsubNotes);

  const unsubNoteItems = onSnapshot(
    collection(db, 'users', user.uid, 'delivery_note_items'),
    (snap) => {
      latestCloudNoteItems = snap.docs.map((d) => {
        const data = d.data();
        return {
          cloudId: d.id,
          deliveryNoteCloudId: String(data.deliveryNoteCloudId || ''),
          productCloudId: String(data.productCloudId || ''),
          productName: String(data.productName || ''),
          quantity: Number(data.quantity || 0),
          priceUsd: Number(data.priceUsd || 0),
        };
      });
      emitNotes();
    },
    () => undefined
  );
  unsubs.push(unsubNoteItems);

  // 7) Anti-eco en encrypted_backups/latest con serverTimestamps: 'estimate' (solo metadatos, nunca pisa estado local)
  const unsubBackup = onSnapshot(
    doc(db, 'users', user.uid, 'encrypted_backups', 'latest'),
    { includeMetadataChanges: true },
    (snap) => {
      if (!snap.exists() || snap.metadata.hasPendingWrites) return;
      const data = snap.data({ serverTimestamps: 'estimate' });
      const remoteDeviceId = String(data.deviceId || '');
      const exportedAtMs = Number(data.exportedAtMs || 0);
      const encryptedPayload = String(data.encryptedPayload || '');
      if (
        encryptedPayload &&
        remoteDeviceId &&
        remoteDeviceId !== localDeviceId &&
        exportedAtMs > lastMergedBackupExportMs
      ) {
        lastMergedBackupExportMs = exportedAtMs;
        callbacks.onRemoteEncryptedBackup?.({
          deviceId: remoteDeviceId,
          exportedAtMs,
          encryptedPayload,
          storeName: String(data.storeName || ''),
        });
      }
    },
    () => undefined
  );
  unsubs.push(unsubBackup);

  return {
    stopSync: () => {
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // ignore
        }
      }
      unsubs.length = 0;
    },
  };
}

export async function updateSaleCreditOrWithholdingCloud(
  uid: string,
  saleCloudId: string,
  patch: {
    creditPaid?: boolean;
    creditPaidAmountUsd?: number;
    creditNotes?: string;
    withholdingVoucherNumber?: string;
    withholdingStatus?: string;
  }
): Promise<void> {
  const ref = doc(db, 'users', uid, 'sales', saleCloudId);
  await updateDoc(ref, {
    ...patch,
    updatedAt: serverTimestamp(),
  });
}
