import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  SEED_CUSTOMERS,
  SEED_EXPENSES,
  SEED_PRODUCTS,
  SEED_SUPPLIERS,
  SEED_USERS,
} from '../data/seedData';
import type {
  AccountLicense,
  AppRoute,
  AssistantAction,
  AssistantMessage,
  CartItem,
  CasheaSettlement,
  CatalogStateIndex,
  Customer,
  DeliveryNote,
  DeliveryNoteItem,
  DeviceRecord,
  Expense,
  HeldSale,
  HeldSaleItem,
  Order,
  OrderItem,
  OrderOrigin,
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
  ToastNotification,
  User,
} from '../types/models';
import {
  calculateAvailableComboStock,
  calculateCartBreakdown,
  calculateDivisasDiscountUsd,
  calculateComboCost,
  calculateUnitCommission,
  formatBs,
  formatUsd,
  isLowStockTriggered,
  isOutOfStockTriggered,
  parseComboComponents,
  round2,
} from '../utils/currencyMath';
import type { ParsedCsvProductRow } from '../utils/csvInventory';
import { isGlobalLicenseAdmin, resolveEffectiveRoutes } from '../utils/permissions';
import { evaluateAssistantGate, recordAssistantTurnUsage } from '../utils/assistantGate';
import { deliveryNoteDocId, getDeviceModelLabel, getOrCreateLocalDeviceId, orderDocId, productDocId, saleDocId } from '../utils/canonicalIds';
import { productSupabaseId, supplierSupabaseId } from '../utils/supabaseEntityIds';
import {
  cancelDeliveryNoteAtomically,
  checkIsAdminDoc,
  deleteAccountLicenseAsAdmin,
  deleteEncryptedBackupFromSupabase as deleteEncryptedBackupFromFirestore,
  deletePosUserFromSupabase,
  deleteProductFromSupabase,
  deleteWorkspaceBackupFromSupabase as deleteWorkspaceBackupFromFirebase,
  DuplicateSupabaseProductError,
  evaluateLicenseAccess,
  fetchCompanyProfileFromSupabase,
  fetchLatestEncryptedBackupFromSupabase as fetchLatestEncryptedBackupFromFirestore,
  fetchWorkspaceSummaryFromSupabase as fetchWorkspaceSummaryFromFirebase,
  InsufficientSupabaseStockError,
  invoiceDeliveryNoteAtomically,
  linkOrderToSale,
  MissingCatalogStoreError,
  listEncryptedBackupsFromSupabase as listEncryptedBackupsFromFirestore,
  listWorkspaceBackupsFromSupabase as listWorkspaceBackupsFromFirebase,
  onSupabaseAuthStateChanged as onAuthStateChanged,
  recordDeliveryNoteAtomically,
  recordOrderAtomically,
  readImprentaSettings,
  recordSaleAtomically,
  refreshProductsFromSupabase,
  registerActiveDevice,
  removeDeviceRecord,
  restoreWorkspaceFromSupabase as restoreWorkspaceFromFirebase,
  sanitizeInstanceId,
  seedProductsIfMissingInSupabase,
  signInWithSupabaseEmail,
  signOutSupabase as signOutGoogleAccount,
  signUpWithSupabaseEmail,
  startRealtimeSupabaseSync as startRealtimeFirestoreSync,
  syncAiBatchInventoryUpdates,
  syncEncryptedBackupToSupabase as syncEncryptedBackupToFirestore,
  syncProductDeltaOrUpsert,
  syncWorkspaceToSupabase as syncWorkspaceToFirebase,
  testSupabaseConnection as testConnection,
  updateOrderStatusAtomically,
  updateSaleFiscalCloud,
  updateSaleCreditOrWithholdingCloud,
  upsertAccountLicenseAsAdmin,
  upsertCompanyProfileToSupabase,
  upsertPosUserToSupabase,
  verifyAccountLicenseAccess,
  writeCompanyLogoToSupabase,
  writeImprentaSettings,
  type CloudBackupInstanceMeta,
  type CloudCompanyProfile,
  type CloudWorkspaceSummary,
  type DirectEncryptedBackupDoc,
  type DirectEncryptedBackupMeta,
  type RealtimeSyncHandle,
} from '../services/supabaseSyncService';
import type { CloudUser as FirebaseUser } from '../services/supabaseClient';
import {
  pushLocalBusinessEntitiesToSupabase,
  updateQuoteStatusInSupabase,
  upsertCasheaSettlementToSupabase,
  upsertCustomerToSupabase,
  upsertExpenseToSupabase,
  upsertPurchaseInvoiceToSupabase,
  upsertQuoteToSupabase,
  upsertSupplierToSupabase,
  upsertTerminalRecordToSupabase,
  type CloudQuoteItemDoc,
} from '../services/supabaseBusinessSync';
import { emitFiscalSale } from '../services/fiscalEmissionService';

const clearCachedDriveAccessToken = () => undefined;
const getCachedDriveAccessToken = (): string | null => null;
void sanitizeInstanceId;
import {
  BACKUP_HEADER_V1,
  BACKUP_HEADER_V2,
  buildEncryptedPosBackupPackage,
  decryptPayloadToPackage,
  encryptJsonToBinary,
  getAccountBackupPassphrase,
  restoreEncryptedPosBackupPackage,
  uint8ArrayToBase64,
  type EncryptedPosBackupPackage,
} from '../utils/encryptedBackup';
import {
  findHiddenCajaPosFile,
  readHiddenCajaPosFile,
  sealDriveBackupPayload,
  upsertHiddenCajaPosFile,
  verifyAndExtractDriveBackupPayload,
  type DriveFileMeta,
} from '../utils/googleDriveBackup';
import { exportDatabaseToSql, importDatabaseFromSql } from '../utils/sqlBackup';

const STORAGE_KEY_PREFIX = 'smartpos286_store_v1_';
const PENDING_CLOUD_SALES_KEY_PREFIX = 'smartpos286_pending_cloud_sales_v1_';
const PENDING_CLOUD_ORDERS_KEY_PREFIX = 'smartpos286_pending_cloud_orders_v1_';

function getStorageKey(uid?: string | null): string {
  return uid ? `${STORAGE_KEY_PREFIX}${uid}` : '';
}

function getPendingCloudSalesKey(uid?: string | null): string {
  return uid ? `${PENDING_CLOUD_SALES_KEY_PREFIX}${uid}` : '';
}

interface PendingCloudSale {
  cloudId: string;
  sale: Sale;
  items: SaleItem[];
  productsSnapshot: Product[];
}

interface PendingCloudOrder {
  cloudId: string;
  order: Order;
  items: OrderItem[];
}

function getPendingCloudOrdersKey(uid?: string | null): string {
  return uid ? `${PENDING_CLOUD_ORDERS_KEY_PREFIX}${uid}` : '';
}

function loadPendingCloudOrders(uid?: string | null): PendingCloudOrder[] {
  const key = getPendingCloudOrdersKey(uid);
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingCloudOrder[]) : [];
  } catch {
    return [];
  }
}

function savePendingCloudOrders(uid: string | null | undefined, list: PendingCloudOrder[]): void {
  const key = getPendingCloudOrdersKey(uid);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // sin espacio en el navegador
  }
}

function loadPendingCloudSales(uid?: string | null): PendingCloudSale[] {
  const key = getPendingCloudSalesKey(uid);
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingCloudSale[]) : [];
  } catch {
    return [];
  }
}

function savePendingCloudSales(uid: string | null | undefined, list: PendingCloudSale[]): void {
  const key = getPendingCloudSalesKey(uid);
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

interface PersistedState {
  settings: StoreSettings;
  users: User[];
  products: Product[];
  customers: Customer[];
  sales: Sale[];
  saleItems: SaleItem[];
  quotes: Quote[];
  quoteItems: QuoteItem[];
  deliveryNotes: DeliveryNote[];
  deliveryNoteItems: DeliveryNoteItem[];
  heldSales: HeldSale[];
  heldSaleItems: HeldSaleItem[];
  suppliers: Supplier[];
  purchaseInvoices: PurchaseInvoice[];
  expenses: Expense[];
  casheaSettlements: CasheaSettlement[];
  posTerminalRecords: PosTerminalRecord[];
  currentUserId: number | null;
}

function createBlankState(): PersistedState {
  return {
    settings: { ...DEFAULT_SETTINGS },
    users: [...SEED_USERS],
    products: [...SEED_PRODUCTS],
    customers: [...SEED_CUSTOMERS],
    sales: [],
    saleItems: [],
    quotes: [],
    quoteItems: [],
    deliveryNotes: [],
    deliveryNoteItems: [],
    heldSales: [],
    heldSaleItems: [],
    suppliers: [...SEED_SUPPLIERS],
    purchaseInvoices: [],
    expenses: [...SEED_EXPENSES],
    casheaSettlements: [],
    posTerminalRecords: [],
    currentUserId: null,
  };
}

function loadInitialState(uid?: string | null): PersistedState {
  const storageKey = getStorageKey(uid);
  if (!storageKey) return createBlankState();
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const rawUsers: User[] = Array.isArray(parsed.users) ? parsed.users : [];
      return {
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        users: rawUsers,
        products: Array.isArray(parsed.products) ? parsed.products : [],
        customers: Array.isArray(parsed.customers) ? parsed.customers : [],
        sales: Array.isArray(parsed.sales) ? parsed.sales : [],
        saleItems: Array.isArray(parsed.saleItems) ? parsed.saleItems : [],
        quotes: Array.isArray(parsed.quotes) ? parsed.quotes : [],
        quoteItems: Array.isArray(parsed.quoteItems) ? parsed.quoteItems : [],
        deliveryNotes: Array.isArray(parsed.deliveryNotes) ? parsed.deliveryNotes : [],
        deliveryNoteItems: Array.isArray(parsed.deliveryNoteItems) ? parsed.deliveryNoteItems : [],
        heldSales: Array.isArray(parsed.heldSales) ? parsed.heldSales : [],
        heldSaleItems: Array.isArray(parsed.heldSaleItems) ? parsed.heldSaleItems : [],
        suppliers: Array.isArray(parsed.suppliers) ? parsed.suppliers : [],
        purchaseInvoices: Array.isArray(parsed.purchaseInvoices) ? parsed.purchaseInvoices : [],
        expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
        casheaSettlements: Array.isArray(parsed.casheaSettlements) ? parsed.casheaSettlements : [],
        posTerminalRecords: Array.isArray(parsed.posTerminalRecords) ? parsed.posTerminalRecords : [],
        currentUserId: typeof parsed.currentUserId === 'number' ? parsed.currentUserId : null,
      };
    }
  } catch {
    // ignore storage parse error
  }
  return createBlankState();
}

function nextId(items: Array<{ id: number }>): number {
  return items.reduce((max, item) => (item.id > max ? item.id : max), 0) + 1;
}

/**
 * Une las filas que llegan de Supabase con las que ya estan en el navegador.
 * Respeta el id numerico local (la app entera trabaja con el) y conserva las
 * filas locales que todavia no tienen cloudId, para no perder nada que se haya
 * creado en este equipo sin conexion.
 */
function mergeCloudEntities<T extends { id: number; cloudId?: string }>(
  prev: T[],
  cloud: T[],
  naturalKey: (item: T) => string
): T[] {
  const keyOf = (item: T) => naturalKey(item).trim().toLowerCase();
  const prevByCloud = new Map<string, T>();
  const prevByNatural = new Map<string, T>();
  for (const item of prev) {
    if (item.cloudId) prevByCloud.set(item.cloudId, item);
    const key = keyOf(item);
    if (key) prevByNatural.set(key, item);
  }

  const usedIds = new Set<number>();
  let nextLocalId = nextId(prev);
  const merged: T[] = cloud.map((cloudItem) => {
    const key = keyOf(cloudItem);
    const existing =
      (cloudItem.cloudId ? prevByCloud.get(cloudItem.cloudId) : undefined) ||
      (key ? prevByNatural.get(key) : undefined);
    const localId = existing && !usedIds.has(existing.id) ? existing.id : nextLocalId++;
    usedIds.add(localId);
    return { ...cloudItem, id: localId };
  });

  const cloudIds = new Set(cloud.map((c) => c.cloudId).filter(Boolean) as string[]);
  const cloudKeys = new Set(cloud.map(keyOf).filter(Boolean));
  for (const localItem of prev) {
    if (localItem.cloudId && cloudIds.has(localItem.cloudId)) continue;
    const key = keyOf(localItem);
    if (key && cloudKeys.has(key)) continue;
    merged.push(localItem);
  }
  return merged;
}

export interface ProcessSaleInput {
  customerId: number | null;
  customerName: string;
  customerDocument: string;
  discountUsd: number;
  paymentCashUsd: number;
  paymentMobileBs: number;
  paymentCardBs: number;
  paymentCreditUsd: number;
  paymentCasheaUsd: number;
  creditDueDate: number;
  creditNotes: string;
  applyCustomerWithholding: boolean;
}

interface PosContextValue {
  state: PersistedState;
  currentUser: User | null;
  allowedRoutes: Set<Exclude<AppRoute, 'home'>>;
  activeRoute: AppRoute;
  setActiveRoute: (route: AppRoute) => void;

  // Theme & Settings
  toggleTheme: () => void;
  updateSettings: (patch: Partial<StoreSettings>) => void;
  isCompanyProfileLoaded: boolean;
  registerCompanyProfile: (input: {
    storeName: string;
    storeRif: string;
    storePhone: string;
    storeAddress: string;
    bcvRate: number;
    cashRegisterNumber: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  refreshLiveInventoryFromSupabase: () => Promise<Product[]>;
  activateLicense: (key: string) => boolean;
  syncBcvRateFromApi: () => Promise<boolean>;
  isSyncingRate: boolean;

  // Auth
  login: (username: string, pin: string) => boolean;
  registerFirstAdminUser: (username: string, pin: string) => { ok: boolean; error?: string };
  logout: () => void;
  changeCurrentUserPin: (currentPin: string, newPin: string) => boolean;

  // Carts
  posCart: CartItem[];
  quoteCart: CartItem[];
  deliveryCart: CartItem[];
  addToCart: (target: 'pos' | 'quote' | 'delivery', product: Product, qty?: number) => void;
  updateCartQty: (target: 'pos' | 'quote' | 'delivery', productId: number, qty: number) => void;
  updateCartCustomPrice: (target: 'pos' | 'quote' | 'delivery', productId: number, priceUsd: number) => void;
  removeFromCart: (target: 'pos' | 'quote' | 'delivery', productId: number) => void;
  clearCart: (target: 'pos' | 'quote' | 'delivery') => void;

  // Licensing Limits
  isLicensed: boolean;
  todaySalesCount: number;
  isProductLimitReached: boolean;
  isDailyInvoiceLimitReached: boolean;

  // Alerts
  lowStockProducts: Product[];
  outOfStockProducts: Product[];

  // Transactions
  lastCreatedSale: { sale: Sale; items: SaleItem[] } | null;
  clearLastCreatedSale: () => void;
  processSale: (
    input: ProcessSaleInput
  ) => Promise<{ ok: boolean; sale?: Sale; items?: SaleItem[]; error?: string }>;
  returnSale: (saleId: number, reason: string) => void;
  paySaleCredit: (saleId: number, amountUsd: number) => void;
  updateSaleWithholdingVoucher: (saleId: number, voucherNumber: string, status: Sale['withholdingStatus']) => void;

  // Held Sales
  holdPosCart: (customerName: string, customerDocument: string, note: string) => boolean;
  restoreHeldSale: (heldSaleId: number) => void;

  // Quotes
  createQuote: (params: {
    customerName: string;
    customerDocument: string;
    customerPhone: string;
    validityDays: number;
    discountUsd: number;
    notesOrConditions: string;
  }) => { quote: Quote; items: QuoteItem[] } | null;
  updateQuoteStatus: (quoteId: number, status: Quote['status']) => void;
  loadQuoteIntoPosCart: (quoteId: number) => void;

  // Delivery Notes
  processDeliveryNote: (params: {
    customerName: string;
    customerDocument: string;
    recipientName: string;
    reasonOrObservation: string;
    displayCurrency: 'USD' | 'BS';
  }) => Promise<{ note: DeliveryNote; items: DeliveryNoteItem[] } | null>;
  cancelDeliveryNote: (noteId: number) => void;
  loadDeliveryNoteIntoPosCart: (noteId: number) => void;

  // Inventory
  saveProduct: (product: Omit<Product, 'id'> & { id?: number }) => { ok: boolean; product?: Product; error?: string };
  deleteProduct: (productId: number) => Promise<boolean>;
  importCsvProducts: (rows: ParsedCsvProductRow[]) => number;
  applyInventoryCategoryUpdates: (updates: Array<{ id: number; category: string; suggestedName?: string }>) => number;

  // Customers & Suppliers (non-deletable audit trail)
  saveCustomer: (customer: Omit<Customer, 'id'> & { id?: number }) => Customer;
  saveSupplier: (supplier: Omit<Supplier, 'id'> & { id?: number }) => Supplier;
  createPurchaseInvoice: (invoice: Omit<PurchaseInvoice, 'id'>) => PurchaseInvoice;
  payPurchaseInvoice: (invoiceId: number) => void;
  updatePurchaseWithholdingVoucher: (
    invoiceId: number,
    voucherNumber: string,
    status: PurchaseInvoice['withholdingStatus']
  ) => void;

  // Expenses, Cashea, POS Terminals (emitted records cannot be deleted)
  addExpense: (expense: Omit<Expense, 'id'>) => Expense;
  addCasheaSettlement: (settlement: Omit<CasheaSettlement, 'id' | 'createdAt'>) => CasheaSettlement;
  addPosTerminalRecord: (record: Omit<PosTerminalRecord, 'id' | 'createdAt'>) => PosTerminalRecord;

  // Users
  saveUser: (user: Omit<User, 'id'> & { id?: number }) => { ok: boolean; error?: string };
  deleteUser: (id: number) => { ok: boolean; error?: string };

  // Backup (JSON, Encrypted JSON, SQL)
  exportBackupJson: () => string;
  importBackupJson: (jsonText: string) => { ok: boolean; error?: string };
  exportEncryptedBackup: (passphrase?: string, formatVersion?: 1 | 2) => Promise<string>;
  exportEncryptedBackupBinary: (passphrase?: string, formatVersion?: 1 | 2) => Promise<Uint8Array>;
  importEncryptedBackup: (encryptedInput: string | Uint8Array, passphrase?: string) => Promise<{ ok: boolean; error?: string }>;
  exportSqlBackup: () => string;
  importSqlBackup: (sqlText: string) => { ok: boolean; error?: string };
  wipeAppData: () => void;

  // Firebase & Google Auth + Multi-Instance + Google Drive (Admin)
  firebaseUser: FirebaseUser | null;
  isFirebaseAuthReady: boolean;
  isFirebaseSyncing: boolean;
  firebaseConnected: boolean | null;
  firebaseStatusText: string;
  cloudSummary: CloudWorkspaceSummary | null;
  cloudInstances: CloudBackupInstanceMeta[];
  hasDriveToken: boolean;
  driveRealtimeEnabled: boolean;
  setDriveRealtimeEnabled: (enabled: boolean) => void;
  driveSyncStatus: 'IDLE' | 'SYNCING' | 'OK' | 'ERROR';
  driveLastSyncedAt: string | null;
  driveFileMeta: DriveFileMeta | null;
  loginWithGoogleAdmin: () => Promise<boolean>;
  logoutGoogleAdmin: () => Promise<void>;
  checkFirebaseConnection: () => Promise<boolean>;
  refreshCloudInstances: () => Promise<void>;
  backupToFirebase: (instanceId?: string, label?: string) => Promise<boolean>;
  restoreFromFirebase: (instanceId?: string) => Promise<boolean>;
  deleteFirebaseInstance: (instanceId: string) => Promise<boolean>;
  latestEncryptedBackupMeta: DirectEncryptedBackupDoc | null;
  encryptedBackupList: DirectEncryptedBackupMeta[];
  refreshEncryptedBackups: () => Promise<void>;
  syncLatestEncryptedBackupToFirestore: (instanceId?: string) => Promise<boolean>;
  restoreLatestEncryptedBackupFromFirestore: (backupId?: string) => Promise<boolean>;
  syncCajaPosToDriveNow: (silent?: boolean) => Promise<boolean>;
  restoreCajaPosFromDrive: () => Promise<boolean>;
  refreshDriveFileMeta: () => Promise<void>;

  // Android-Parity Real-Time Cloud State (Licenses, Orders, Devices, SmartList286 Index)
  licenseAccessState: 'CHECKING' | 'DENIED' | 'GRANTED';
  isVerifyingLicense: boolean;
  authGateError: string | null;
  signInWithSupabaseLicenseGate: (email: string, password: string) => Promise<boolean>;
  signUpWithSupabaseLicenseGate: (email: string, password: string) => Promise<{ ok: boolean; needsConfirmation?: boolean }>;
  signInWithGoogleLicenseGate: () => Promise<boolean>;
  signOutGoogleLicenseGate: () => Promise<void>;
  accountLicense: AccountLicense | null;
  isGlobalAdmin: boolean;
  adminLicensesList: AccountLicense[];
  saveAccountLicenseAdmin: (payload: Omit<AccountLicense, 'id' | 'createdAtMs' | 'updatedAtMs'>) => Promise<boolean>;
  deleteAccountLicenseAdmin: (licId: string) => Promise<boolean>;
  devices: DeviceRecord[];
  unlinkDevice: (deviceId: string) => Promise<boolean>;
  catalogStateIndex: CatalogStateIndex | null;
  orders: Order[];
  orderItems: OrderItem[];
  createOrder: (input: {
    origin: OrderOrigin;
    customerName: string;
    customerDocument: string;
    customerPhone: string;
    notes: string;
    items: Array<{
      productId: number;
      productName: string;
      quantity: number;
      priceUsd: number;
      isTaxExempt: boolean;
    }>;
  }) => Promise<boolean>;
  transitionOrderStatus: (
    order: Order,
    patch: { status?: OrderStatus; paymentStatus?: OrderPaymentStatus; notes?: string }
  ) => Promise<boolean>;
  collectOrderIntoPos: (order: Order) => Promise<void>;
  todayMovementsCount: number;

  // Assistant "Oli"
  assistantMessages: AssistantMessage[];
  isAssistantLoading: boolean;
  sendAssistantMessage: (text: string) => Promise<void>;
  executeAssistantAction: (messageId: string, action: AssistantAction) => void;
  clearAssistantMessages: () => void;

  // UI Helpers & Modals
  isAssistantOpen: boolean;
  setIsAssistantOpen: (v: boolean) => void;
  isLicenseOpen: boolean;
  setIsLicenseOpen: (v: boolean) => void;
  isAboutOpen: boolean;
  setIsAboutOpen: (v: boolean) => void;
  isDebtsOpen: boolean;
  setIsDebtsOpen: (v: boolean) => void;
  isAlertsOpen: boolean;
  setIsAlertsOpen: (v: boolean) => void;
  isOcrModalOpen: boolean;
  setIsOcrModalOpen: (v: boolean) => void;

  // Notifications
  toasts: ToastNotification[];
  notify: (title: string, message: string, type?: ToastNotification['type']) => void;
  dismissToast: (id: string) => void;
}

const PosContext = createContext<PosContextValue | null>(null);

export const PosProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<PersistedState>(() => createBlankState());
  const [activeAccountUid, setActiveAccountUid] = useState<string | null>(null);
  const stateLoadedForUidRef = useRef<string | null>(null);
  const [isCompanyProfileLoaded, setIsCompanyProfileLoaded] = useState(false);
  const [activeRoute, setActiveRouteState] = useState<AppRoute>('home');
  const [posCart, setPosCart] = useState<CartItem[]>([]);
  // De donde vino el carrito actual: un pedido o una nota de entrega que se esta cobrando.
  // Sirve para cerrar el pedido o la nota SOLO cuando la venta ya existe de verdad.
  const posCartSourceRef = useRef<{ kind: 'order' | 'delivery'; id: number; cloudId?: string } | null>(null);
  const [quoteCart, setQuoteCart] = useState<CartItem[]>([]);
  const [deliveryCart, setDeliveryCart] = useState<CartItem[]>([]);
  const [isSyncingRate, setIsSyncingRate] = useState(false);
  const [lastCreatedSale, setLastCreatedSale] = useState<{ sale: Sale; items: SaleItem[] } | null>(null);

  const [isAssistantOpen, setIsAssistantOpen] = useState(false);
  const [isLicenseOpen, setIsLicenseOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isDebtsOpen, setIsDebtsOpen] = useState(false);
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const [isOcrModalOpen, setIsOcrModalOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isFirebaseAuthReady, setIsFirebaseAuthReady] = useState(false);
  const [isFirebaseSyncing, setIsFirebaseSyncing] = useState(false);
  const [firebaseConnected, setFirebaseConnected] = useState<boolean | null>(null);
  const [firebaseStatusText, setFirebaseStatusText] = useState('Verificando Supabase...');
  const [cloudSummary, setCloudSummary] = useState<CloudWorkspaceSummary | null>(null);
  const [cloudInstances, setCloudInstances] = useState<CloudBackupInstanceMeta[]>([]);
  const [latestEncryptedBackupMeta, setLatestEncryptedBackupMeta] = useState<DirectEncryptedBackupDoc | null>(null);
  const [encryptedBackupList, setEncryptedBackupList] = useState<DirectEncryptedBackupMeta[]>([]);
  const [hasDriveToken, setHasDriveToken] = useState(false);
  const [driveRealtimeEnabled, setDriveRealtimeEnabledState] = useState(false);
  const [driveSyncStatus, setDriveSyncStatus] = useState<'IDLE' | 'SYNCING' | 'OK' | 'ERROR'>('IDLE');
  const [driveLastSyncedAt, setDriveLastSyncedAt] = useState<string | null>(null);
  const [driveFileMeta, setDriveFileMeta] = useState<DriveFileMeta | null>(null);
  const [licenseAccessState, setLicenseAccessState] = useState<'CHECKING' | 'DENIED' | 'GRANTED'>('CHECKING');
  const [isVerifyingLicense, setIsVerifyingLicense] = useState(false);
  const [authGateError, setAuthGateError] = useState<string | null>(null);
  const authGateReasonRef = useRef<string | null>(null);
  const [accountLicense, setAccountLicense] = useState<AccountLicense | null>(null);
  const [hasAdminDoc, setHasAdminDoc] = useState(false);
  const [adminLicensesList, setAdminLicensesList] = useState<AccountLicense[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [catalogStateIndex, setCatalogStateIndex] = useState<CatalogStateIndex | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [isAssistantLoading, setIsAssistantLoading] = useState(false);
  const [assistantMessages, setAssistantMessages] = useState<AssistantMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: '¡Hola! Soy Oli, tu asistente de SmartPOS286. Puedo informarte sobre ventas del día, stock bajo, tasa BCV o ayudarte a registrar gastos y navegar por el sistema.',
      timestamp: Date.now(),
    },
  ]);

  const playOrderReadyChime = useCallback(() => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {
      // audio blocked or unavailable
    }
  }, []);

  useEffect(() => {
    let syncHandle: RealtimeSyncHandle | null = null;

    const unsub = onAuthStateChanged((user) => {
      if (syncHandle) {
        syncHandle.stopSync();
        syncHandle = null;
      }

      setFirebaseUser(user);
      setIsFirebaseAuthReady(true);

      if (!user) {
        clearCachedDriveAccessToken();
        setHasDriveToken(false);
        setDriveRealtimeEnabledState(false);
        setDriveFileMeta(null);
        setDriveSyncStatus('IDLE');
        setCloudSummary(null);
        setCloudInstances([]);
        setLatestEncryptedBackupMeta(null);
        setEncryptedBackupList([]);
        setAccountLicense(null);
        setHasAdminDoc(false);
        setAdminLicensesList([]);
        setDevices([]);
        setCatalogStateIndex(null);
        setLicenseAccessState('DENIED');
        setIsVerifyingLicense(false);
        setIsCompanyProfileLoaded(false);
        if (authGateReasonRef.current) {
          setAuthGateError(authGateReasonRef.current);
          authGateReasonRef.current = null;
        }
        stateLoadedForUidRef.current = null;
        setActiveAccountUid(null);
        setOrders([]);
        setOrderItems([]);
        setPosCart([]);
        setQuoteCart([]);
        setDeliveryCart([]);
        setLastCreatedSale(null);
        setState(createBlankState());
      } else {
        setLicenseAccessState('CHECKING');
        setIsVerifyingLicense(true);
        setIsCompanyProfileLoaded(false);
        void (async () => {
          const isAdmDoc = await checkIsAdminDoc(user.uid);
          const access = await verifyAccountLicenseAccess(user, isAdmDoc);

          if (!access.allowed) {
            const msg =
              access.message ||
              'Acceso rechazado: tu cuenta no posee una licencia activa en SmartPOS286.';
            authGateReasonRef.current = msg;
            setAuthGateError(msg);
            setLicenseAccessState('DENIED');
            setIsVerifyingLicense(false);
            setIsCompanyProfileLoaded(false);
            setAccountLicense(null);
            setHasAdminDoc(false);
            stateLoadedForUidRef.current = null;
            setActiveAccountUid(null);
            setState(createBlankState());
            await signOutGoogleAccount().catch(() => null);
            return;
          }

          setHasAdminDoc(isAdmDoc);
          setAccountLicense(access.license);

          if (!access.isAdmin) {
            const devRes = await registerActiveDevice(user, access.license?.maxDevices);
            if (!devRes.ok) {
              const msg =
                devRes.error ||
                'Acceso rechazado: alcanzaste el límite máximo de dispositivos permitidos por tu licencia.';
              authGateReasonRef.current = msg;
              setAuthGateError(msg);
              setLicenseAccessState('DENIED');
              setIsVerifyingLicense(false);
              setIsCompanyProfileLoaded(false);
              setAccountLicense(null);
              stateLoadedForUidRef.current = null;
              setActiveAccountUid(null);
              setState(createBlankState());
              await signOutGoogleAccount().catch(() => null);
              return;
            }
          } else {
            void registerActiveDevice(user, access.license?.maxDevices).catch(() => null);
          }

          stateLoadedForUidRef.current = user.uid;
          setActiveAccountUid(user.uid);
          setState(loadInitialState(user.uid));

          authGateReasonRef.current = null;
          setAuthGateError(null);
          setLicenseAccessState('GRANTED');
          setIsVerifyingLicense(false);

          syncHandle = startRealtimeFirestoreSync(user, isAdmDoc, {
            onLicenseChange: (lic) => {
              if (!access.isAdmin) {
                const liveCheck = evaluateLicenseAccess(lic, false, user.email || undefined);
                if (!liveCheck.allowed) {
                  const revokeMsg =
                    liveCheck.message ||
                    'Tu sesión fue cerrada porque la licencia dejó de estar activa.';
                  authGateReasonRef.current = revokeMsg;
                  setAuthGateError(revokeMsg);
                  setLicenseAccessState('DENIED');
                  setIsCompanyProfileLoaded(false);
                  setAccountLicense(null);
                  stateLoadedForUidRef.current = null;
                  setActiveAccountUid(null);
                  setState(createBlankState());
                  void signOutGoogleAccount().catch(() => null);
                  return;
                }
              }
              setAccountLicense(lic);
            },
            onAdminLicensesList: (list) => {
              setAdminLicensesList(list);
            },
            onCompanyProfileChange: (profile: CloudCompanyProfile | null) => {
              setIsCompanyProfileLoaded(true);
              if (profile && profile.isCompanyRegistered && profile.storeName.trim()) {
                setState((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    storeName: profile.storeName,
                    storeRif: profile.storeRif || prev.settings.storeRif,
                    storePhone: profile.storePhone || prev.settings.storePhone,
                    storeAddress: profile.storeAddress || prev.settings.storeAddress,
                    bcvRate: profile.bcvRate > 0 ? profile.bcvRate : prev.settings.bcvRate,
                    isMinProfitMarginEnabled: profile.minProfitMarginEnabled,
                    minProfitMarginPercent: profile.minProfitMarginPercent,
                    commissionRegisters: profile.commissionEnabledRegisters || prev.settings.commissionRegisters,
                    companyRegistered: true,
                  },
                }));
              }
              // El logo viaja en su propia columna y con su propia marca de tiempo:
              // solo se aplica si el de la nube es mas nuevo que el de este equipo.
              if (profile && profile.logoDataUrl && profile.logoUpdatedAtMs > 0) {
                setState((prev) => {
                  if (profile.logoUpdatedAtMs <= (prev.settings.storeLogoUpdatedAtMs || 0)) return prev;
                  return {
                    ...prev,
                    settings: {
                      ...prev.settings,
                      storeLogoDataUrl: profile.logoDataUrl,
                      storeLogoUpdatedAtMs: profile.logoUpdatedAtMs,
                    },
                  };
                });
              }
            },
            onUsersChange: (cloudUsers) => {
              setState((prev) => {
                if (cloudUsers.length === 0 && prev.users.length === 0) return prev;
                const prevByKey = new Map<string, User>();
                for (const u of prev.users) {
                  if (u.cloudId) prevByKey.set(u.cloudId, u);
                  prevByKey.set(`name:${u.username.trim().toLowerCase()}`, u);
                }
                const usedIds = new Set<number>();
                let nextLocalId = nextId(prev.users);
                const merged: User[] = cloudUsers.map((cu) => {
                  const existing =
                    (cu.cloudId ? prevByKey.get(cu.cloudId) : undefined) ||
                    prevByKey.get(`name:${cu.username.trim().toLowerCase()}`);
                  const localId = existing && !usedIds.has(existing.id) ? existing.id : nextLocalId++;
                  usedIds.add(localId);
                  return { ...cu, id: localId };
                });
                const cloudNames = new Set(cloudUsers.map((cu) => cu.username.trim().toLowerCase()));
                for (const lu of prev.users) {
                  if (!lu.cloudId && !cloudNames.has(lu.username.trim().toLowerCase())) {
                    merged.push(lu);
                  }
                }
                let nextCurrentUserId = prev.currentUserId;
                if (prev.currentUserId !== null && !merged.some((u) => u.id === prev.currentUserId)) {
                  const prevCur = prev.users.find((u) => u.id === prev.currentUserId);
                  const matched = prevCur
                    ? merged.find((u) => u.username.trim().toLowerCase() === prevCur.username.trim().toLowerCase())
                    : undefined;
                  nextCurrentUserId = matched ? matched.id : null;
                }
                return { ...prev, users: merged, currentUserId: nextCurrentUserId };
              });
            },
            onProductsChange: (cloudProducts) => {
              setState((prev) => {
                const prevByCloud = new Map<string, Product>();
                for (const p of prev.products) {
                  if (p.cloudId) prevByCloud.set(p.cloudId, p);
                }
                const usedIds = new Set<number>();
                let nextLocalId = nextId(prev.products);
                const merged: Product[] = cloudProducts.map((cp) => {
                  const existing = cp.cloudId ? prevByCloud.get(cp.cloudId) : undefined;
                  const localId = existing && !usedIds.has(existing.id) ? existing.id : nextLocalId++;
                  usedIds.add(localId);
                  return { ...cp, id: localId };
                });
                const cloudCodeSet = new Set(
                  cloudProducts.map((cp) => cp.code.trim().toLowerCase()).filter(Boolean)
                );
                for (const localProd of prev.products) {
                  const codeKey = localProd.code.trim().toLowerCase();
                  if (!localProd.cloudId && (!codeKey || !cloudCodeSet.has(codeKey))) {
                    merged.push(localProd);
                  }
                }
                return { ...prev, products: merged };
              });
            },
            onSalesChange: (cloudSales, cloudSaleItems) => {
              setState((prev) => {
                const pendingSet = new Set(loadPendingCloudSales(user.uid).map((p) => p.cloudId));
                const prevByCloud = new Map<string, Sale>();
                for (const s of prev.sales) {
                  if (s.cloudId) prevByCloud.set(s.cloudId, s);
                }
                const usedIds = new Set<number>();
                let nextLocalSaleId = nextId(prev.sales);
                const saleLocalIdByCloud = new Map<string, number>();

                const mergedSales: Sale[] = cloudSales.map((cs) => {
                  const existing = cs.cloudId ? prevByCloud.get(cs.cloudId) : undefined;
                  const localId = existing && !usedIds.has(existing.id) ? existing.id : nextLocalSaleId++;
                  usedIds.add(localId);
                  if (cs.cloudId) saleLocalIdByCloud.set(cs.cloudId, localId);
                  return {
                    ...cs,
                    id: localId,
                    status: existing?.status,
                    returnedAt: existing?.returnedAt,
                    returnedBy: existing?.returnedBy,
                    returnReason: existing?.returnReason,
                  };
                });

                const cloudSaleIds = new Set(cloudSales.map((cs) => cs.cloudId).filter(Boolean));
                for (const localSale of prev.sales) {
                  const keepLocal =
                    !localSale.cloudId ||
                    pendingSet.has(localSale.cloudId) ||
                    localSale.syncStatus === 'PENDIENTE_DE_NUBE' ||
                    !cloudSaleIds.has(localSale.cloudId);
                  if (keepLocal && (!localSale.cloudId || !cloudSaleIds.has(localSale.cloudId))) {
                    mergedSales.push(localSale);
                  }
                }
                mergedSales.sort((a, b) => b.timestamp - a.timestamp);

                const prodIdByCloud = new Map<string, number>();
                for (const p of prev.products) {
                  if (p.cloudId) prodIdByCloud.set(p.cloudId, p.id);
                }
                let nextLocalItemId = nextId(prev.saleItems);
                const mergedItems: SaleItem[] = prev.saleItems.filter(
                  (it) => !Array.from(saleLocalIdByCloud.values()).includes(it.saleId)
                );
                for (const ci of cloudSaleItems) {
                  const localSaleId = saleLocalIdByCloud.get(ci.saleCloudId);
                  if (!localSaleId) continue;
                  mergedItems.push({
                    id: nextLocalItemId++,
                    saleId: localSaleId,
                    productId: prodIdByCloud.get(ci.productCloudId) || 0,
                    productName: ci.productName,
                    quantity: ci.quantity,
                    priceUsd: ci.priceUsd,
                    costPriceUsd: 0,
                    isTaxExempt: ci.taxExempt,
                    commissionUsd: ci.commissionUsd,
                  });
                }

                return { ...prev, sales: mergedSales, saleItems: mergedItems };
              });
            },
            onDeliveryNotesChange: (cloudNotes, cloudNoteItems) => {
              setState((prev) => {
                const prevByCloud = new Map<string, DeliveryNote>();
                for (const n of prev.deliveryNotes) {
                  if (n.cloudId) prevByCloud.set(n.cloudId, n);
                }
                const usedIds = new Set<number>();
                let nextNoteId = nextId(prev.deliveryNotes);
                const noteLocalByCloud = new Map<string, number>();
                const mergedNotes: DeliveryNote[] = cloudNotes.map((cn) => {
                  const existing = cn.cloudId ? prevByCloud.get(cn.cloudId) : undefined;
                  const localId = existing && !usedIds.has(existing.id) ? existing.id : nextNoteId++;
                  usedIds.add(localId);
                  if (cn.cloudId) noteLocalByCloud.set(cn.cloudId, localId);
                  return { ...cn, id: localId };
                });
                const cloudNoteIds = new Set(cloudNotes.map((cn) => cn.cloudId).filter(Boolean));
                for (const localNote of prev.deliveryNotes) {
                  if (!localNote.cloudId || !cloudNoteIds.has(localNote.cloudId)) {
                    mergedNotes.push(localNote);
                  }
                }
                mergedNotes.sort((a, b) => b.timestamp - a.timestamp);

                const prodIdByCloud = new Map<string, number>();
                for (const p of prev.products) {
                  if (p.cloudId) prodIdByCloud.set(p.cloudId, p.id);
                }
                let nextItemId = nextId(prev.deliveryNoteItems);
                const mergedItems: DeliveryNoteItem[] = prev.deliveryNoteItems.filter(
                  (it) => !Array.from(noteLocalByCloud.values()).includes(it.deliveryNoteId)
                );
                for (const ci of cloudNoteItems) {
                  const localNoteId = noteLocalByCloud.get(ci.deliveryNoteCloudId);
                  if (!localNoteId) continue;
                  mergedItems.push({
                    id: nextItemId++,
                    deliveryNoteId: localNoteId,
                    productId: prodIdByCloud.get(ci.productCloudId) || 0,
                    productName: ci.productName,
                    quantity: ci.quantity,
                    priceUsd: ci.priceUsd,
                    costPriceUsd: 0,
                    isTaxExempt: false,
                  });
                }
                return { ...prev, deliveryNotes: mergedNotes, deliveryNoteItems: mergedItems };
              });
            },
            onCustomersChange: (cloudCustomers) => {
              setState((prev) => ({
                ...prev,
                customers: mergeCloudEntities(prev.customers, cloudCustomers, (c) =>
                  (c.documentId || '').trim().toUpperCase() || c.name
                ),
              }));
            },
            onSuppliersChange: (cloudSuppliers) => {
              setState((prev) => ({
                ...prev,
                suppliers: mergeCloudEntities(prev.suppliers, cloudSuppliers, (s) =>
                  (s.documentId || '').trim().toUpperCase() || s.name
                ),
              }));
            },
            onPurchaseInvoicesChange: (cloudInvoices) => {
              setState((prev) => {
                const supplierIdByCloud = new Map<string, number>();
                for (const s of prev.suppliers) {
                  if (s.cloudId) supplierIdByCloud.set(s.cloudId, s.id);
                }
                const withLocalSupplier = cloudInvoices.map((inv) => ({
                  ...inv,
                  supplierId: inv.supplierCloudId
                    ? supplierIdByCloud.get(inv.supplierCloudId) || inv.supplierId
                    : inv.supplierId,
                }));
                return {
                  ...prev,
                  purchaseInvoices: mergeCloudEntities(
                    prev.purchaseInvoices,
                    withLocalSupplier,
                    (i) => `${(i.invoiceNumber || '').trim().toUpperCase()}|${Math.floor(i.timestamp)}`
                  ),
                };
              });
            },
            onExpensesChange: (cloudExpenses) => {
              setState((prev) => ({
                ...prev,
                expenses: mergeCloudEntities(prev.expenses, cloudExpenses, (e) =>
                  `${Math.floor(e.timestamp)}|${Math.round(e.amountUsd * 100)}`
                ),
              }));
            },
            onQuotesChange: (cloudQuotes, cloudQuoteItems) => {
              setState((prev) => {
                const quotes = mergeCloudEntities(prev.quotes, cloudQuotes, (q) =>
                  `${(q.quoteNumber || '').trim().toUpperCase()}|${Math.floor(q.timestamp)}`
                );
                const quoteIdByCloud = new Map<string, number>();
                for (const q of quotes) {
                  if (q.cloudId) quoteIdByCloud.set(q.cloudId, q.id);
                }
                const productIdByCloud = new Map<string, number>();
                for (const p of prev.products) {
                  if (p.cloudId) productIdByCloud.set(p.cloudId, p.id);
                }
                let nextItemId = nextId(prev.quoteItems);
                const remoteQuoteIds = new Set(quoteIdByCloud.values());
                const items: QuoteItem[] = prev.quoteItems.filter((it) => !remoteQuoteIds.has(it.quoteId));
                for (const ci of cloudQuoteItems as CloudQuoteItemDoc[]) {
                  const localQuoteId = quoteIdByCloud.get(ci.quoteCloudId);
                  if (!localQuoteId) continue;
                  items.push({
                    id: nextItemId++,
                    quoteId: localQuoteId,
                    productId: productIdByCloud.get(ci.productCloudId) || 0,
                    productName: ci.productName,
                    quantity: ci.quantity,
                    priceUsd: ci.priceUsd,
                    isTaxExempt: ci.isTaxExempt,
                  });
                }
                return { ...prev, quotes, quoteItems: items };
              });
            },
            onCasheaSettlementsChange: (cloudSettlements) => {
              setState((prev) => ({
                ...prev,
                casheaSettlements: mergeCloudEntities(prev.casheaSettlements, cloudSettlements, (c) =>
                  `${Math.floor(c.settlementDate)}|${Math.round(c.grossAmountUsd * 100)}`
                ),
              }));
            },
            onPosTerminalRecordsChange: (cloudRecords) => {
              setState((prev) => ({
                ...prev,
                posTerminalRecords: mergeCloudEntities(prev.posTerminalRecords, cloudRecords, (r) =>
                  `${Math.floor(r.transactionTimestamp)}|${(r.receiptNumber || '').trim()}`
                ),
              }));
            },
            onOrdersChange: (nextOrders, nextItems, newlyReady) => {
              setOrders(nextOrders);
              setOrderItems(nextItems);
              if (newlyReady.length > 0) {
                playOrderReadyChime();
                setToasts((prev) => [
                  ...prev.slice(-3),
                  {
                    id: `ord-ready-${Date.now()}`,
                    title: 'Pedido Listo',
                    message: `Pedido #${newlyReady[0].orderNumber} marcado como ENTREGADO.`,
                    type: 'success',
                  },
                ]);
              }
            },
            onDevicesChange: (list) => setDevices(list),
            onCatalogStateChange: (idx) => setCatalogStateIndex(idx),
            onRemoteEncryptedBackup: (remote) => {
              // El blob cifrado es solo respaldo y compatibilidad Android: nunca reemplaza el estado local.
              setLatestEncryptedBackupMeta((prev) =>
                prev
                  ? { ...prev, deviceId: remote.deviceId, exportedAtMs: remote.exportedAtMs, storeName: remote.storeName }
                  : prev
              );
            },
          });
        })();

        void fetchLatestEncryptedBackupFromFirestore(user, 'latest')
          .then((latestDoc) => {
            if (latestDoc) setLatestEncryptedBackupMeta(latestDoc);
          })
          .catch(() => null);
        void listEncryptedBackupsFromFirestore(user)
          .then((list) => {
            setEncryptedBackupList(list);
          })
          .catch(() => null);
      }
    });
    void testConnection().then((res) => {
      setFirebaseConnected(res.ok);
      setFirebaseStatusText(res.statusText);
    });
    return () => {
      if (syncHandle) syncHandle.stopSync();
      unsub();
    };
  }, [playOrderReadyChime]);

  // Persist to per-account localStorage
  useEffect(() => {
    if (!activeAccountUid || stateLoadedForUidRef.current !== activeAccountUid) return;
    try {
      localStorage.setItem(getStorageKey(activeAccountUid), JSON.stringify(state));
    } catch {
      // ignore storage quota exceeded
    }
  }, [activeAccountUid, state]);

  // Retry durable queue of PENDIENTE_DE_NUBE sales when connected
  useEffect(() => {
    if (!firebaseUser || licenseAccessState !== 'GRANTED') return;
    const uid = firebaseUser.uid;
    const flushQueue = async () => {
      const queue = loadPendingCloudSales(uid);
      if (queue.length === 0) return;
      const remaining: PendingCloudSale[] = [];
      for (const entry of queue) {
        try {
          await recordSaleAtomically(uid, entry.sale, entry.items, entry.productsSnapshot);
          setState((prev) => ({
            ...prev,
            sales: prev.sales.map((s) =>
              s.cloudId === entry.cloudId ? { ...s, syncStatus: 'SINCRONIZADO' } : s
            ),
          }));
        } catch (err) {
          if (err instanceof InsufficientSupabaseStockError) {
            // No reintentar infinitamente si Supabase ya no tiene stock suficiente
            setState((prev) => ({
              ...prev,
              sales: prev.sales.map((s) =>
                s.cloudId === entry.cloudId
                  ? {
                      ...s,
                      status: 'DEVUELTA',
                      returnedAt: Date.now(),
                      returnedBy: 'Supabase',
                      returnReason: err.message,
                    }
                  : s
              ),
            }));
          } else {
            remaining.push(entry);
          }
        }
      }
      savePendingCloudSales(uid, remaining);
    };
    void flushQueue();
    const timer = window.setInterval(() => void flushQueue(), 25_000);
    window.addEventListener('online', flushQueue);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', flushQueue);
    };
  }, [firebaseUser, licenseAccessState]);

  // Reintento de facturas fiscales que quedaron pendientes o fallidas. Se vuelven a
  // emitir con el mismo numero reservado (o con uno nuevo si nunca lo tuvieron),
  // y el resultado se guarda en la venta de la nube para que no se pierda.
  const fiscalRetryRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!firebaseUser || licenseAccessState !== 'GRANTED') return;
    if (!state.settings.imprentaDigital?.enabled) return;
    const pendientes = state.sales.filter(
      (s) => (s.fiscalStatus === 'PENDIENTE' || s.fiscalStatus === 'FALLIDA') && !fiscalRetryRef.current.has(s.id)
    );
    if (pendientes.length === 0) return;
    const settingsSnapshot = state.settings;
    const saleItemsSnapshot = state.saleItems;
    const uid = firebaseUser.uid;
    pendientes.slice(0, 5).forEach((sale) => {
      fiscalRetryRef.current.add(sale.id);
      const items = saleItemsSnapshot.filter((i) => i.saleId === sale.id);
      void emitFiscalSale({ settings: settingsSnapshot, sale, items })
        .then((result) => {
          if (result.status === 'OFF') return;
          setState((prev) => ({
            ...prev,
            sales: prev.sales.map((s) => (s.id === result.sale.id ? result.sale : s)),
          }));
          if (sale.cloudId) {
            void updateSaleFiscalCloud(uid, sale.cloudId, {
              fiscalStatus: result.sale.fiscalStatus || 'PENDIENTE',
              fiscalDocNumber: result.sale.fiscalDocNumber,
              fiscalError: result.sale.fiscalError,
            }).catch(() => undefined);
          }
          if (result.status === 'EMITIDA') {
            setToasts((prev) => [
              ...prev.slice(-3),
              {
                id: `fiscal-${result.sale.id}-${Date.now()}`,
                title: 'Factura fiscal emitida',
                message: `Documento ${result.sale.fiscalDocNumber} (reintento).`,
                type: 'success',
              },
            ]);
          }
        })
        .catch(() => undefined);
    });
  }, [firebaseUser, licenseAccessState, state.saleItems, state.sales, state.settings]);

  // Cola de pedidos que no se pudieron subir (sin tienda creada o sin red).
  // Se reintenta sola, como la de ventas, para que no se pierda ninguno.
  useEffect(() => {
    if (!firebaseUser || licenseAccessState !== 'GRANTED') return;
    const uid = firebaseUser.uid;
    const flushOrders = async () => {
      const queue = loadPendingCloudOrders(uid);
      if (queue.length === 0) return;
      const remaining: PendingCloudOrder[] = [];
      let uploaded = 0;
      for (const entry of queue) {
        try {
          await recordOrderAtomically(uid, entry.order, entry.items, state.products);
          uploaded += 1;
        } catch {
          remaining.push(entry);
        }
      }
      savePendingCloudOrders(uid, remaining);
      if (uploaded > 0) {
        const pendingIds = new Set(remaining.map((r) => r.cloudId));
        setOrders((prev) =>
          prev.map((o) =>
            o.cloudId && !pendingIds.has(o.cloudId) ? { ...o, syncStatus: 'SINCRONIZADO' } : o
          )
        );
        setToasts((prev) => [
          ...prev.slice(-3),
          {
            id: `orders-queue-${Date.now()}`,
            title: 'Pedidos subidos',
            message: `${uploaded} pedido${uploaded === 1 ? '' : 's'} de la cola ya está en la nube.`,
            type: 'success',
          },
        ]);
      }
    };
    void flushOrders();
    const timer = window.setInterval(() => void flushOrders(), 30_000);
    window.addEventListener('online', flushOrders);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', flushOrders);
    };
  }, [firebaseUser, licenseAccessState, state.products]);

  // Primera subida de lo que la web tenia guardado solo en el navegador.
  // Corre una vez por cuenta, cuando la primera carga desde Supabase ya trajo
  // los cloudId, y usa ignoreDuplicates: nunca pisa una fila que ya esta en la nube.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    if (!firebaseUser || licenseAccessState !== 'GRANTED') return;
    const uid = firebaseUser.uid;
    const flagKey = `smartpos286_biz_pushed_${uid}`;
    try {
      if (localStorage.getItem(flagKey) === '1') return;
    } catch {
      return;
    }
    const timer = window.setTimeout(() => {
      const snapshot = stateRef.current;
      void pushLocalBusinessEntitiesToSupabase(firebaseUser, {
        products: snapshot.products,
        customers: snapshot.customers,
        suppliers: snapshot.suppliers,
        purchaseInvoices: snapshot.purchaseInvoices,
        expenses: snapshot.expenses,
        quotes: snapshot.quotes,
        quoteItems: snapshot.quoteItems,
        casheaSettlements: snapshot.casheaSettlements,
        posTerminalRecords: snapshot.posTerminalRecords,
      })
        .then(() => {
          try {
            localStorage.setItem(flagKey, '1');
          } catch {
            // sin espacio en el navegador, se reintenta en la proxima sesion
          }
        })
        .catch(() => undefined);
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [firebaseUser, licenseAccessState]);

  // Sync Tailwind .dark class
  useEffect(() => {
    const root = document.documentElement;
    if (state.settings.themeMode === 'DARK') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.settings.themeMode]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (title: string, message: string, type: ToastNotification['type'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, message, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const currentUser = useMemo(
    () => state.users.find((u) => u.id === state.currentUserId) ?? null,
    [state.users, state.currentUserId]
  );

  const isGlobalAdmin = useMemo(
    () => isGlobalLicenseAdmin(firebaseUser?.email, hasAdminDoc, Boolean(firebaseUser?.emailVerified)),
    [firebaseUser?.email, firebaseUser?.emailVerified, hasAdminDoc]
  );

  const isLicensed = useMemo(() => {
    if (accountLicense) {
      if (accountLicense.active && accountLicense.status === 'ACTIVE') {
        if (accountLicense.fullTime || accountLicense.expiryTimestampMs === 0) return true;
        return accountLicense.expiryTimestampMs > Date.now();
      }
      return false;
    }
    return state.settings.licenseType !== 'FREE_TRIAL';
  }, [accountLicense, state.settings.licenseType]);

  const allowedRoutes = useMemo(
    () => resolveEffectiveRoutes(currentUser, accountLicense, isLicensed),
    [accountLicense, currentUser, isLicensed]
  );

  const setActiveRoute = useCallback(
    (route: AppRoute) => {
      if (route !== 'home' && !allowedRoutes.has(route)) {
        notify('Acceso Restringido', 'Tu perfil o licencia no tiene permiso para acceder a este módulo.', 'warning');
        return;
      }
      setActiveRouteState(route);
    },
    [allowedRoutes, notify]
  );

  // Configuracion de la imprenta digital: se toma de la cuenta (pos_imprenta_settings)
  // al abrir la sesion del dueño; si la cuenta no tiene fila, se sube la local.
  // El valor local sigue siendo el respaldo cuando no hay conexion o no hay fila.
  const imprentaHydratedRef = useRef<string | null>(null);
  const settingsForImprentaRef = useRef(state.settings);
  settingsForImprentaRef.current = state.settings;
  useEffect(() => {
    if (!firebaseUser?.uid || licenseAccessState !== 'GRANTED') return;
    if (currentUser?.role !== 'ADMIN') return;
    const uid = firebaseUser.uid;
    if (imprentaHydratedRef.current === uid) return;
    imprentaHydratedRef.current = uid;
    let cancelled = false;
    void (async () => {
      try {
        const remote = await readImprentaSettings(uid);
        if (cancelled) return;
        if (remote) {
          setState((prev) => {
            const current = prev.settings.imprentaDigital;
            return {
              ...prev,
              settings: {
                ...prev.settings,
                imprentaDigital: {
                  enabled: remote.enabled,
                  baseUrl: remote.baseUrl,
                  usuario: remote.usuario,
                  clave: remote.clave || current?.clave || '',
                  serie: remote.serie || current?.serie || 'A',
                  ambiente: remote.ambiente,
                  correoRespaldo: remote.correoRespaldo,
                  ultimoNumeroEmitido: current?.ultimoNumeroEmitido ?? '',
                },
              },
            };
          });
          return;
        }
        const local = settingsForImprentaRef.current.imprentaDigital;
        if (local && (local.baseUrl.trim() || local.usuario.trim() || local.clave.trim())) {
          await writeImprentaSettings(uid, local);
        }
      } catch {
        // Sin conexion o sin fila: se mantiene el valor local como respaldo.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [firebaseUser?.uid, licenseAccessState, currentUser?.role]);

  const todaySalesCount = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return state.sales.filter((s) => s.timestamp >= start.getTime() && s.status !== 'DEVUELTA').length;
  }, [state.sales]);

  // Límite diario interoperable con Android: ventas + notas de entrega + presupuestos del día
  const todayMovementsCount = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const startMs = start.getTime();
    const sCount = state.sales.filter((s) => s.timestamp >= startMs && s.status !== 'DEVUELTA').length;
    const dnCount = state.deliveryNotes.filter((n) => n.timestamp >= startMs && n.status !== 'ANULADO').length;
    const qCount = state.quotes.filter((q) => q.timestamp >= startMs && q.status !== 'ANULADO').length;
    return sCount + dnCount + qCount;
  }, [state.deliveryNotes, state.quotes, state.sales]);

  const effectiveMaxProducts = accountLicense
    ? accountLicense.unlimitedInventory
      ? Number.MAX_SAFE_INTEGER
      : accountLicense.customProductLimit
    : state.settings.maxProductsLimit;

  const effectiveMaxDailyInvoices = accountLicense
    ? accountLicense.unlimitedDailyInvoices
      ? Number.MAX_SAFE_INTEGER
      : accountLicense.customDailyInvoiceLimit
    : state.settings.maxDailyInvoicesLimit;

  const isProductLimitReached = !isLicensed && state.products.length >= effectiveMaxProducts;
  const isDailyInvoiceLimitReached = !isLicensed && todayMovementsCount >= effectiveMaxDailyInvoices;

  const lowStockProducts = useMemo(
    () => state.products.filter((p) => isLowStockTriggered(p, state.products)),
    [state.products]
  );

  const outOfStockProducts = useMemo(
    () => state.products.filter((p) => isOutOfStockTriggered(p, state.products)),
    [state.products]
  );

  const toggleTheme = useCallback(() => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        themeMode: prev.settings.themeMode === 'DARK' ? 'LIGHT' : 'DARK',
      },
    }));
  }, []);

  const refreshLiveInventoryFromSupabase = useCallback(async () => {
    if (!firebaseUser) return state.products;
    try {
      const liveProducts = await refreshProductsFromSupabase(firebaseUser.uid);
      setState((prev) => {
        const prevByCloud = new Map<string, Product>();
        for (const p of prev.products) {
          if (p.cloudId) prevByCloud.set(p.cloudId, p);
        }
        const usedIds = new Set<number>();
        let nextLocalId = nextId(prev.products);
        const merged: Product[] = liveProducts.map((lp) => {
          const ex = lp.cloudId ? prevByCloud.get(lp.cloudId) : undefined;
          const localId = ex && !usedIds.has(ex.id) ? ex.id : nextLocalId++;
          usedIds.add(localId);
          return { ...lp, id: localId };
        });
        const liveCodes = new Set(liveProducts.map((lp) => lp.code.trim().toLowerCase()).filter(Boolean));
        for (const localProd of prev.products) {
          const codeKey = localProd.code.trim().toLowerCase();
          if (!localProd.cloudId && (!codeKey || !liveCodes.has(codeKey))) {
            merged.push(localProd);
          }
        }
        return { ...prev, products: merged };
      });
      return liveProducts;
    } catch {
      return state.products;
    }
  }, [firebaseUser, state.products]);

  const registerCompanyProfile = useCallback(
    async (input: {
      storeName: string;
      storeRif: string;
      storePhone: string;
      storeAddress: string;
      bcvRate: number;
      cashRegisterNumber: string;
    }) => {
      if (!firebaseUser) {
        return { ok: false, error: 'Debes iniciar sesión con Supabase primero.' };
      }
      if (currentUser && currentUser.role !== 'ADMIN') {
        return { ok: false, error: 'Solo el Administrador puede registrar los datos iniciales de la empresa.' };
      }
      const cleanName = input.storeName.trim();
      const cleanRif = input.storeRif.trim();
      if (cleanName.length < 2) {
        return { ok: false, error: 'Ingresa el nombre o razón social de la empresa.' };
      }
      if (cleanRif.length < 4) {
        return { ok: false, error: 'Ingresa el RIF o identificación fiscal del comercio.' };
      }
      const nextSettings: StoreSettings = {
        ...state.settings,
        storeName: cleanName,
        storeRif: cleanRif,
        storePhone: input.storePhone.trim(),
        storeAddress: input.storeAddress.trim(),
        bcvRate: input.bcvRate > 0 ? round2(input.bcvRate) : state.settings.bcvRate,
        cashRegisterNumber: input.cashRegisterNumber.trim() || '01',
        companyRegistered: true,
      };
      try {
        await upsertCompanyProfileToSupabase(firebaseUser, nextSettings);
        setState((prev) => ({
          ...prev,
          settings: nextSettings,
        }));
        setIsCompanyProfileLoaded(true);
        notify('Empresa Registrada', `${cleanName} configurada y sincronizada en Supabase.`, 'success');
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar el perfil de la empresa en Supabase.';
        notify('Error al Guardar Empresa', msg, 'error');
        return { ok: false, error: msg };
      }
    },
    [currentUser, firebaseUser, notify, state.settings]
  );

  const updateSettings = useCallback(
    (patch: Partial<StoreSettings>) => {
      const sanitizedPatch = { ...patch };
      if (currentUser?.role !== 'ADMIN') {
        delete sanitizedPatch.storeName;
        delete sanitizedPatch.storeRif;
        delete sanitizedPatch.storeAddress;
        delete sanitizedPatch.storePhone;
        delete sanitizedPatch.storeLogoDataUrl;
        delete sanitizedPatch.companyCode;
        delete sanitizedPatch.companyRegistered;
        delete sanitizedPatch.imprentaDigital;
      }
      const logoChanged =
        typeof sanitizedPatch.storeLogoDataUrl === 'string' &&
        sanitizedPatch.storeLogoDataUrl !== state.settings.storeLogoDataUrl;
      if (logoChanged) {
        sanitizedPatch.storeLogoUpdatedAtMs = Date.now();
      }
      const nextSettings: StoreSettings = {
        ...state.settings,
        ...sanitizedPatch,
        companyRegistered:
          sanitizedPatch.companyRegistered ??
          (state.settings.companyRegistered || Boolean((sanitizedPatch.storeName ?? state.settings.storeName).trim())),
      };
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...sanitizedPatch, companyRegistered: nextSettings.companyRegistered },
      }));
      if (
        firebaseUser &&
        currentUser?.role === 'ADMIN' &&
        nextSettings.companyRegistered &&
        nextSettings.storeName.trim()
      ) {
        void upsertCompanyProfileToSupabase(firebaseUser, nextSettings).catch(() => null);
      }
      // La configuracion de la imprenta se respalda en la cuenta (solo el dueño la escribe).
      if (patch.imprentaDigital && currentUser?.role === 'ADMIN' && firebaseUser?.uid) {
        void writeImprentaSettings(firebaseUser.uid, patch.imprentaDigital).catch(() => undefined);
      }
      // El logo se guarda en su propia columna para que no lo pise el perfil.
      if (logoChanged && currentUser?.role === 'ADMIN' && firebaseUser) {
        void writeCompanyLogoToSupabase(firebaseUser, String(sanitizedPatch.storeLogoDataUrl || '')).catch(
          () => undefined
        );
      }
    },
    [currentUser?.role, firebaseUser, state.settings]
  );

  const activateLicense = useCallback(
    (_rawKey: string) => {
      notify(
        'Licencia en la Nube',
        'La activación de licencias se gestiona exclusivamente desde el servidor en Firestore (account_licenses).',
        'warning'
      );
      return false;
    },
    [notify]
  );

  const syncBcvRateFromApi = useCallback(async () => {
    setIsSyncingRate(true);
    try {
      const res = await fetch('/api/bcv-rate');
      const data = (await res.json()) as { ok?: boolean; bcvRateUsd?: number; error?: string };
      if (!res.ok || !data.ok || !data.bcvRateUsd) {
        notify('Error BCV', data.error || 'No se pudo consultar la tasa oficial.', 'error');
        return false;
      }
      updateSettings({ bcvRate: round2(data.bcvRateUsd) });
      notify('Tasa BCV Actualizada', `Nueva tasa oficial: Bs. ${data.bcvRateUsd.toFixed(2)}`, 'success');
      return true;
    } catch {
      notify('Sin Conexión BCV', 'No fue posible conectar con el servicio de tasa BCV.', 'error');
      return false;
    } finally {
      setIsSyncingRate(false);
    }
  }, [notify, updateSettings]);

  const login = useCallback(
    (username: string, pin: string) => {
      if (licenseAccessState !== 'GRANTED') {
        notify(
          'Licencia Requerida',
          'Primero debes iniciar sesión con una cuenta de Google que posea licencia activa.',
          'error'
        );
        return false;
      }
      const trimmedUser = username.trim();
      const trimmedPin = pin.trim();

      const found = state.users.find(
        (u) => u.username.trim().toLowerCase() === trimmedUser.toLowerCase() && u.pin === trimmedPin
      );
      if (!found) {
        notify('Credenciales Incorrectas', 'Usuario o PIN inválido.', 'error');
        return false;
      }
      setState((prev) => ({ ...prev, currentUserId: found.id }));
      setActiveRouteState('home');
      notify('Bienvenido', `Sesión iniciada como ${found.username} (${found.role}).`, 'success');
      return true;
    },
    [licenseAccessState, notify, state.users]
  );

  const registerFirstAdminUser = useCallback(
    (username: string, pin: string) => {
      if (licenseAccessState !== 'GRANTED') {
        return { ok: false, error: 'Se requiere una licencia activa verificada en Google.' };
      }
      if (state.users.length > 0) {
        return { ok: false, error: 'Ya existen usuarios registrados en este comercio.' };
      }
      const cleanName = username.trim();
      const cleanPin = pin.trim();
      if (cleanName.length < 3) {
        return { ok: false, error: 'El nombre de usuario debe tener al menos 3 caracteres.' };
      }
      if (cleanPin.length < 4) {
        return { ok: false, error: 'El PIN o clave debe tener al menos 4 caracteres.' };
      }
      const adminUser: User = {
        id: 1,
        username: cleanName,
        pin: cleanPin,
        role: 'ADMIN',
        avatarUrl: '',
        canEarnCommission: false,
        allowedModules: '*',
      };
      setState((prev) => ({
        ...prev,
        users: [adminUser],
        currentUserId: adminUser.id,
      }));
      if (firebaseUser) {
        void upsertPosUserToSupabase(firebaseUser, adminUser)
          .then((cloudId) => {
            setState((prev) => ({
              ...prev,
              users: prev.users.map((u) => (u.id === adminUser.id ? { ...u, cloudId } : u)),
            }));
          })
          .catch(() => null);
      }
      setActiveRouteState('home');
      notify('Administrador Creado', `Cuenta "${cleanName}" creada e iniciada.`, 'success');
      return { ok: true };
    },
    [firebaseUser, licenseAccessState, notify, state.users.length]
  );

  const logout = useCallback(() => {
    setState((prev) => ({ ...prev, currentUserId: null }));
    setActiveRouteState('home');
    setPosCart([]);
  }, []);

  const changeCurrentUserPin = useCallback(
    (currentPin: string, newPin: string) => {
      if (!currentUser) return false;
      if (currentUser.pin !== currentPin) {
        notify('PIN Incorrecto', 'El PIN actual no coincide.', 'error');
        return false;
      }
      if (newPin.trim().length < 4) {
        notify('PIN Corto', 'El nuevo PIN debe tener al menos 4 caracteres.', 'warning');
        return false;
      }
      const nextPin = newPin.trim();
      setState((prev) => ({
        ...prev,
        users: prev.users.map((u) => (u.id === currentUser.id ? { ...u, pin: nextPin } : u)),
      }));
      if (firebaseUser) {
        void upsertPosUserToSupabase(firebaseUser, { ...currentUser, pin: nextPin }).catch(() => null);
      }
      notify('PIN Actualizado', 'Tu clave de acceso ha sido cambiada.', 'success');
      return true;
    },
    [currentUser, firebaseUser, notify]
  );

  const getCartSetter = (target: 'pos' | 'quote' | 'delivery') => {
    if (target === 'quote') return setQuoteCart;
    if (target === 'delivery') return setDeliveryCart;
    return setPosCart;
  };

  const addToCart = useCallback(
    (target: 'pos' | 'quote' | 'delivery', product: Product, qty = 1) => {
      const setter = getCartSetter(target);
      setter((prev) => {
        const existing = prev.find((item) => item.product.id === product.id);
        const currentQty = existing ? existing.quantity : 0;
        const nextQty = round2(currentQty + qty);

        if (target !== 'quote' && !product.isRecipe) {
          const available = product.isCombo
            ? calculateAvailableComboStock(product, state.products)
            : product.stock;
          if (nextQty > available + 1e-6) {
            notify('Stock Insuficiente', `Disponible para ${product.name}: ${available}`, 'warning');
            return prev;
          }
        }

        if (existing) {
          return prev.map((item) =>
            item.product.id === product.id ? { ...item, product, quantity: nextQty } : item
          );
        }
        return [...prev, { product, quantity: qty }];
      });
    },
    [notify, state.products]
  );

  const updateCartQty = useCallback(
    (target: 'pos' | 'quote' | 'delivery', productId: number, qty: number) => {
      const setter = getCartSetter(target);
      if (qty <= 0) {
        setter((prev) => prev.filter((item) => item.product.id !== productId));
        return;
      }
      setter((prev) =>
        prev.map((item) => {
          if (item.product.id !== productId) return item;
          if (target !== 'quote' && !item.product.isRecipe) {
            const available = item.product.isCombo
              ? calculateAvailableComboStock(item.product, state.products)
              : item.product.stock;
            if (qty > available + 1e-6) {
              notify('Stock Insuficiente', `Máximo disponible: ${available}`, 'warning');
              return item;
            }
          }
          return { ...item, quantity: item.product.allowDecimalQuantity ? round2(qty) : Math.round(qty) };
        })
      );
    },
    [notify, state.products]
  );

  const updateCartCustomPrice = useCallback(
    (target: 'pos' | 'quote' | 'delivery', productId: number, priceUsd: number) => {
      const setter = getCartSetter(target);
      setter((prev) =>
        prev.map((item) =>
          item.product.id === productId ? { ...item, customPriceUsd: Math.max(0, priceUsd) } : item
        )
      );
    },
    []
  );

  const removeFromCart = useCallback((target: 'pos' | 'quote' | 'delivery', productId: number) => {
    getCartSetter(target)((prev) => prev.filter((i) => i.product.id !== productId));
  }, []);

  const clearCart = useCallback((target: 'pos' | 'quote' | 'delivery') => {
    if (target === 'pos') posCartSourceRef.current = null;
    getCartSetter(target)([]);
  }, []);

  const deductProductsStock = (products: Product[], items: Array<{ product: Product; quantity: number }>): Product[] => {
    const updated = products.map((p) => ({ ...p }));
    for (const item of items) {
      if (item.product.isRecipe) continue;
      if (item.product.isCombo) {
        const comps = parseComboComponents(item.product);
        for (const comp of comps) {
          const targetIdx = updated.findIndex((p) => p.id === comp.productId);
          if (targetIdx >= 0 && !updated[targetIdx].isRecipe && !updated[targetIdx].isCombo) {
            updated[targetIdx].stock = Math.max(0, round2(updated[targetIdx].stock - comp.quantity * item.quantity));
          }
        }
      } else {
        const targetIdx = updated.findIndex((p) => p.id === item.product.id);
        if (targetIdx >= 0) {
          updated[targetIdx].stock = Math.max(0, round2(updated[targetIdx].stock - item.quantity));
        }
      }
    }
    return updated;
  };

  const restoreProductsStock = (products: Product[], items: Array<{ productId: number; quantity: number }>): Product[] => {
    const updated = products.map((p) => ({ ...p }));
    for (const item of items) {
      const prod = updated.find((p) => p.id === item.productId);
      if (!prod || prod.isRecipe) continue;
      if (prod.isCombo) {
        const comps = parseComboComponents(prod);
        for (const comp of comps) {
          const target = updated.find((p) => p.id === comp.productId);
          if (target && !target.isRecipe) {
            target.stock = round2(target.stock + comp.quantity * item.quantity);
          }
        }
      } else {
        prod.stock = round2(prod.stock + item.quantity);
      }
    }
    return updated;
  };

  const processSale = useCallback(
    async (input: ProcessSaleInput) => {
      if (posCart.length === 0) {
        return { ok: false, error: 'El carrito está vacío.' };
      }
      if (isDailyInvoiceLimitReached) {
        setIsLicenseOpen(true);
        return {
          ok: false,
          error: `Límite diario gratuito (${state.settings.maxDailyInvoicesLimit} facturas/día) alcanzado. Activa una licencia.`,
        };
      }

      const rate = state.settings.bcvRate > 0 ? state.settings.bcvRate : 1;
      const breakdown = calculateCartBreakdown(posCart, input.discountUsd);
      const igtfUsd = input.paymentCashUsd > 0.001 ? round2(input.paymentCashUsd * 0.03) : 0;
      const igtfBs = round2(igtfUsd * rate);
      // Descuento por pagar en divisas: se RESTA del subtotal y es configurable.
      // No confundir con el IGTF, que es un impuesto del 3% y se SUMA.
      const divisasDiscountPct = Math.max(0, Math.min(100, Number(state.settings.divisasDiscountPct) || 0));
      const pagaEnDivisas = input.paymentCashUsd > 0.001;
      const divisasDiscountUsd = pagaEnDivisas
        ? calculateDivisasDiscountUsd(breakdown.subtotalWithIvaUsd, divisasDiscountPct)
        : 0;
      const totalUsd = round2(breakdown.subtotalWithIvaUsd - divisasDiscountUsd + igtfUsd);
      const totalBs = round2(totalUsd * rate);

      const customer = input.customerId ? state.customers.find((c) => c.id === input.customerId) : undefined;
      const applyRetention = Boolean(input.applyCustomerWithholding && customer?.isWithholdingAgent);
      const retIvaPct = applyRetention ? customer?.ivaRetentionPercentage ?? 0 : 0;
      const retIslrPct = applyRetention ? customer?.islrRetentionPercentage ?? 0 : 0;
      const retIvaUsd = round2(breakdown.ivaUsd * (retIvaPct / 100));
      const retIslrUsd = round2((breakdown.baseTaxableUsd + breakdown.baseExemptUsd) * (retIslrPct / 100));

      const registerNum = state.settings.cashRegisterNumber || '01';
      const enabledRegisters = state.settings.commissionRegisters
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const commissionEligible =
        Boolean(currentUser?.canEarnCommission) &&
        (enabledRegisters.length === 0 || enabledRegisters.includes(registerNum));

      let totalCommissionUsd = 0;
      const newSaleId = nextId(state.sales);
      let nextItemId = nextId(state.saleItems);
      const saleTimestamp = Date.now();
      const localDeviceId = getOrCreateLocalDeviceId();
      const sCloudId = saleDocId(saleTimestamp, totalUsd, localDeviceId, newSaleId);

      const newItems: SaleItem[] = posCart.map((ci) => {
        const unitPrice = ci.customPriceUsd ?? ci.product.priceUsd;
        const unitCost = ci.product.isCombo
          ? calculateComboCost(ci.product, state.products)
          : ci.product.costPriceUsd;
        const unitComm = commissionEligible ? calculateUnitCommission(ci.product, unitPrice) : 0;
        const lineComm = round2(unitComm * ci.quantity);
        totalCommissionUsd = round2(totalCommissionUsd + lineComm);

        return {
          id: nextItemId++,
          saleId: newSaleId,
          productId: ci.product.id,
          productName: ci.product.name,
          quantity: ci.quantity,
          priceUsd: unitPrice,
          costPriceUsd: unitCost,
          isTaxExempt: ci.product.isTaxExempt,
          commissionUsd: lineComm,
        };
      });

      const cartSnapshot = [...posCart];
      const productsSnapshot = [...state.products];

      const newSale: Sale = {
        id: newSaleId,
        cloudId: sCloudId,
        deviceId: localDeviceId,
        syncStatus: firebaseUser ? 'SINCRONIZADO' : 'PENDIENTE_DE_NUBE',
        customerName: input.customerName.trim() || 'Consumidor Final',
        customerDocument: input.customerDocument.trim() || 'V-00000000',
        timestamp: saleTimestamp,
        rateBcv: rate,
        totalUsd,
        totalBs,
        paymentCashUsd: round2(input.paymentCashUsd),
        paymentMobileBs: round2(input.paymentMobileBs),
        paymentCardBs: round2(input.paymentCardBs),
        paymentCreditUsd: round2(input.paymentCreditUsd),
        paymentCasheaUsd: round2(input.paymentCasheaUsd),
        isCreditPaid: input.paymentCreditUsd <= 0.001,
        creditPaidAmountUsd: 0,
        creditDueDate: input.creditDueDate,
        creditNotes: input.creditNotes,
        igtfUsd,
        igtfBs,
        divisasDiscountUsd,
        divisasDiscountPct: pagaEnDivisas ? divisasDiscountPct : 0,
        baseTaxableUsd: breakdown.baseTaxableUsd,
        baseExemptUsd: breakdown.baseExemptUsd,
        ivaUsd: breakdown.ivaUsd,
        discountUsd: breakdown.discountUsd,
        cashierName: currentUser?.username || 'Sistema',
        cashRegisterNumber: registerNum,
        totalCommissionUsd,
        retencionIvaUsd: retIvaUsd,
        retencionIvaPercentage: retIvaPct,
        retencionIslrUsd: retIslrUsd,
        retencionIslrPercentage: retIslrPct,
        withholdingVoucherNumber: '',
        withholdingStatus: retIvaUsd > 0 || retIslrUsd > 0 ? 'PENDIENTE_COMPROBANTE' : 'SIN_RETENCION',
      };

      let finalSale = newSale;
      if (firebaseUser) {
        try {
          await recordSaleAtomically(firebaseUser.uid, newSale, newItems, productsSnapshot);
        } catch (err) {
          if (err instanceof InsufficientSupabaseStockError) {
            void refreshLiveInventoryFromSupabase();
            notify('Stock Insuficiente en Supabase', err.message, 'error');
            return { ok: false, error: err.message };
          }
          const errMsg = err instanceof Error ? err.message : 'Error de sincronización con Supabase';
          finalSale = { ...newSale, syncStatus: 'PENDIENTE_DE_NUBE' };
          const queue = loadPendingCloudSales(firebaseUser.uid);
          if (!queue.some((q) => q.cloudId === sCloudId)) {
            savePendingCloudSales(firebaseUser.uid, [
              ...queue,
              { cloudId: sCloudId, sale: finalSale, items: newItems, productsSnapshot },
            ]);
          }
          notify(
            'Venta en Cola (PENDIENTE_DE_NUBE)',
            `Se guardó localmente y se reintentará subir automáticamente. Detalle: ${errMsg}`,
            'warning'
          );
        }
      } else {
        const queue = loadPendingCloudSales(activeAccountUid);
        if (!queue.some((q) => q.cloudId === sCloudId)) {
          savePendingCloudSales(activeAccountUid, [
            ...queue,
            { cloudId: sCloudId, sale: finalSale, items: newItems, productsSnapshot },
          ]);
        }
      }

      setState((prev) => ({
        ...prev,
        products: deductProductsStock(prev.products, cartSnapshot),
        sales: [finalSale, ...prev.sales],
        saleItems: [...prev.saleItems, ...newItems],
      }));
      const cartSource = posCartSourceRef.current;
      posCartSourceRef.current = null;
      setPosCart([]);
      setLastCreatedSale({ sale: finalSale, items: newItems });

      // Si el carrito venia de una nota de entrega o de un pedido, recien ahora se
      // cierra: la nota queda facturada (repone su stock, que la venta ya desconto) y
      // el pedido queda cobrado con el numero de la factura.
      if (cartSource && firebaseUser) {
        if (cartSource.kind === 'delivery') {
          const note = state.deliveryNotes.find((n) => n.id === cartSource.id);
          const noteItems = state.deliveryNoteItems.filter((i) => i.deliveryNoteId === cartSource.id);
          if (note) {
            try {
              await invoiceDeliveryNoteAtomically(firebaseUser.uid, note, noteItems, state.products);
              setState((prev) => ({
                ...prev,
                products: restoreProductsStock(prev.products, noteItems),
                deliveryNotes: prev.deliveryNotes.map((n) =>
                  n.id === cartSource.id ? { ...n, status: 'FACTURADO' } : n
                ),
              }));
            } catch (err) {
              notify(
                'Nota sin cerrar',
                `La venta quedó, pero la nota ${note.noteNumber} no se pudo marcar facturada: ${
                  err instanceof Error ? err.message : 'error de sincronización'
                }`,
                'warning'
              );
            }
          }
        } else {
          const order = orders.find((o) => o.id === cartSource.id);
          const facturaId = finalSale.cloudId || sCloudId;
          if (order?.cloudId) {
            const linked = await linkOrderToSale(firebaseUser.uid, order.cloudId, facturaId).catch((err) => ({
              ok: false,
              error: err instanceof Error ? err.message : 'error de sincronización',
            }));
            if (!linked.ok) notify('Pedido sin vincular', linked.error || 'No se pudo guardar el vínculo con la factura.', 'warning');
          }
          setOrders((prev) =>
            prev.map((o) =>
              o.id === cartSource.id
                ? { ...o, paymentStatus: 'COBRADO', saleCloudId: facturaId, invoicedAtMs: Date.now() }
                : o
            )
          );
        }
      }

      if (state.settings.imprentaDigital?.enabled) {
        const settingsSnapshot = state.settings;
        const fiscalCustomer = state.customers.find(
          (c) => c.name.trim().toLowerCase() === (finalSale.customerName || '').trim().toLowerCase()
        );
        void emitFiscalSale({
          settings: settingsSnapshot,
          sale: finalSale,
          items: newItems,
          customerAddress: fiscalCustomer?.address,
          customerPhone: fiscalCustomer?.phone,
          customerEmail:
            fiscalCustomer?.email?.trim() || settingsSnapshot.imprentaDigital?.correoRespaldo?.trim() || '',
        })
          .then((result) => {
            if (result.status === 'OFF') return;
            setState((prev) => ({
              ...prev,
              sales: prev.sales.map((s) => (s.id === result.sale.id ? result.sale : s)),
            }));
            // El numero fiscal y su estado se guardan en la venta de la nube: sin esto
            // otro equipo (o el mismo, al recargar) ve la factura sin numero.
            if (firebaseUser) {
              void updateSaleFiscalCloud(firebaseUser.uid, finalSale.cloudId || sCloudId, {
                fiscalStatus: result.sale.fiscalStatus || 'PENDIENTE',
                fiscalDocNumber: result.sale.fiscalDocNumber,
                fiscalError: result.sale.fiscalError,
              }).catch(() => undefined);
            }
            if (result.status === 'EMITIDA') {
              notify('Factura fiscal emitida', `Documento ${result.sale.fiscalDocNumber}`, 'success');
            } else {              notify(
                result.status === 'PENDIENTE' ? 'Factura fiscal pendiente' : 'Factura fiscal fallida',
                result.error || 'Revisa la configuración de la Imprenta Digital.',
                result.status === 'PENDIENTE' ? 'warning' : 'error'
              );
            }
          })
          .catch(() => undefined);
      }

      notify(
        finalSale.syncStatus === 'PENDIENTE_DE_NUBE' ? 'Venta Guardada (Pendiente de Nube)' : 'Venta Procesada',
        `Factura #${finalSale.id} por ${formatUsd(totalUsd)} (${formatBs(totalBs)})`,
        finalSale.syncStatus === 'PENDIENTE_DE_NUBE' ? 'warning' : 'success'
      );
      return { ok: true, sale: finalSale, items: newItems };
    },
    [
      activeAccountUid,
      currentUser,
      firebaseUser,
      isDailyInvoiceLimitReached,
      notify,
      orders,
      posCart,
      refreshLiveInventoryFromSupabase,
      state.customers,
      state.deliveryNoteItems,
      state.deliveryNotes,
      state.products,
      state.saleItems,
      state.sales,
      state.settings,
    ]
  );

  const returnSale = useCallback(
    (saleId: number, reason: string) => {
      const sale = state.sales.find((s) => s.id === saleId);
      if (!sale || sale.status === 'DEVUELTA') return;
      const items = state.saleItems.filter((i) => i.saleId === saleId);
      const cleanReason = reason.trim() || 'Devolución de mercancía';
      const now = Date.now();
      setState((prev) => ({
        ...prev,
        products: restoreProductsStock(prev.products, items),
        sales: prev.sales.map((s) =>
          s.id === saleId
            ? {
                ...s,
                status: 'DEVUELTA',
                returnedAt: now,
                returnedBy: currentUser?.username || 'Sistema',
                returnReason: cleanReason,
                isCreditPaid: true,
              }
            : s
        ),
      }));
      notify(
        'Devolución Registrada',
        `Se emitió la devolución de la factura #${saleId}, se repuso el stock y se conservó el registro.`,
        'info'
      );
    },
    [currentUser?.username, notify, state.saleItems, state.sales]
  );

  const paySaleCredit = useCallback(
    (saleId: number, amountUsd: number) => {
      const targetSale = state.sales.find((s) => s.id === saleId);
      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) => {
          if (s.id !== saleId) return s;
          const nextPaid = round2(s.creditPaidAmountUsd + amountUsd);
          const isPaid = nextPaid >= s.paymentCreditUsd - 0.01;
          return {
            ...s,
            creditPaidAmountUsd: Math.min(s.paymentCreditUsd, nextPaid),
            isCreditPaid: isPaid,
          };
        }),
      }));
      if (firebaseUser && targetSale?.cloudId) {
        const nextPaid = Math.min(targetSale.paymentCreditUsd, round2(targetSale.creditPaidAmountUsd + amountUsd));
        const isPaid = nextPaid >= targetSale.paymentCreditUsd - 0.01;
        void updateSaleCreditOrWithholdingCloud(firebaseUser.uid, targetSale.cloudId, {
          creditPaidAmountUsd: nextPaid,
          isCreditPaid: isPaid,
        }).catch(() => undefined);
      }
      notify('Abono Registrado', `Se abonó ${formatUsd(amountUsd)} a la factura #${saleId}.`, 'success');
    },
    [firebaseUser, notify, state.sales]
  );

  const updateSaleWithholdingVoucher = useCallback(
    (saleId: number, voucherNumber: string, status: Sale['withholdingStatus']) => {
      const targetSale = state.sales.find((s) => s.id === saleId);
      setState((prev) => ({
        ...prev,
        sales: prev.sales.map((s) =>
          s.id === saleId ? { ...s, withholdingVoucherNumber: voucherNumber, withholdingStatus: status } : s
        ),
      }));
      if (firebaseUser && targetSale?.cloudId) {
        void updateSaleCreditOrWithholdingCloud(firebaseUser.uid, targetSale.cloudId, {
          withholdingVoucherNumber: voucherNumber,
          withholdingStatus: status,
        }).catch(() => undefined);
      }
      notify('Comprobante Actualizado', `Retención de factura #${saleId} actualizada.`, 'success');
    },
    [firebaseUser, notify, state.sales]
  );

  const holdPosCart = useCallback(
    (customerName: string, customerDocument: string, note: string) => {
      if (posCart.length === 0) return false;
      const totalUsd = round2(
        posCart.reduce((sum, ci) => sum + (ci.customPriceUsd ?? ci.product.priceUsd) * ci.quantity, 0)
      );
      const heldId = nextId(state.heldSales);
      let itemId = nextId(state.heldSaleItems);
      const held: HeldSale = {
        id: heldId,
        customerName: customerName.trim() || 'Cliente en Espera',
        customerDocument: customerDocument.trim() || 'V-00000000',
        timestamp: Date.now(),
        totalUsd,
        note,
      };
      const items: HeldSaleItem[] = posCart.map((ci) => ({
        id: itemId++,
        heldSaleId: heldId,
        productId: ci.product.id,
        productName: ci.product.name,
        quantity: ci.quantity,
        priceUsd: ci.customPriceUsd ?? ci.product.priceUsd,
      }));
      setState((prev) => ({
        ...prev,
        heldSales: [held, ...prev.heldSales],
        heldSaleItems: [...prev.heldSaleItems, ...items],
      }));
      setPosCart([]);
      notify('Venta Retenida', `Pedido guardado en espera para ${held.customerName}.`, 'info');
      return true;
    },
    [notify, posCart, state.heldSaleItems, state.heldSales]
  );

  const restoreHeldSale = useCallback(
    (heldSaleId: number) => {
      const items = state.heldSaleItems.filter((i) => i.heldSaleId === heldSaleId);
      const cart: CartItem[] = [];
      for (const it of items) {
        const prod = state.products.find((p) => p.id === it.productId);
        if (prod) {
          cart.push({
            product: prod,
            quantity: it.quantity,
            customPriceUsd: it.priceUsd !== prod.priceUsd ? it.priceUsd : undefined,
          });
        }
      }
      setPosCart(cart);
      setState((prev) => ({
        ...prev,
        heldSales: prev.heldSales.filter((h) => h.id !== heldSaleId),
        heldSaleItems: prev.heldSaleItems.filter((i) => i.heldSaleId !== heldSaleId),
      }));
      setActiveRouteState('pos');
      notify('Carrito Restaurado', 'Pedido en espera cargado en Facturación.', 'success');
    },
    [notify, state.heldSaleItems, state.products]
  );

  const createQuote = useCallback(
    (params: {
      customerName: string;
      customerDocument: string;
      customerPhone: string;
      validityDays: number;
      discountUsd: number;
      notesOrConditions: string;
    }) => {
      if (quoteCart.length === 0) return null;
      const rate = state.settings.bcvRate > 0 ? state.settings.bcvRate : 1;
      const breakdown = calculateCartBreakdown(quoteCart, params.discountUsd);
      const id = nextId(state.quotes);
      let itemId = nextId(state.quoteItems);
      const now = Date.now();
      const quote: Quote = {
        id,
        quoteNumber: `PRE-${String(id).padStart(5, '0')}`,
        customerName: params.customerName.trim() || 'Consumidor Final',
        customerDocument: params.customerDocument.trim() || 'V-00000000',
        customerPhone: params.customerPhone.trim(),
        timestamp: now,
        validityDays: params.validityDays,
        validUntil: now + params.validityDays * 86400000,
        rateBcv: rate,
        baseTaxableUsd: breakdown.baseTaxableUsd,
        baseExemptUsd: breakdown.baseExemptUsd,
        ivaUsd: breakdown.ivaUsd,
        discountUsd: breakdown.discountUsd,
        totalUsd: breakdown.subtotalWithIvaUsd,
        totalBs: round2(breakdown.subtotalWithIvaUsd * rate),
        notesOrConditions: params.notesOrConditions,
        status: 'VIGENTE',
        cashierName: currentUser?.username || 'Sistema',
        cashRegisterNumber: state.settings.cashRegisterNumber || '01',
      };
      const items: QuoteItem[] = quoteCart.map((ci) => ({
        id: itemId++,
        quoteId: id,
        productId: ci.product.id,
        productName: ci.product.name,
        quantity: ci.quantity,
        priceUsd: ci.customPriceUsd ?? ci.product.priceUsd,
        isTaxExempt: ci.product.isTaxExempt,
      }));
      setState((prev) => ({
        ...prev,
        quotes: [quote, ...prev.quotes],
        quoteItems: [...prev.quoteItems, ...items],
      }));
      setQuoteCart([]);
      notify('Presupuesto Emitido', `${quote.quoteNumber} creado sin descontar stock.`, 'success');
      if (firebaseUser) {
        const productCloudIdByLocalId = new Map<number, string>();
        for (const p of state.products) {
          productCloudIdByLocalId.set(p.id, p.cloudId || productSupabaseId(p.code, p.name));
        }
        void upsertQuoteToSupabase(firebaseUser, quote, items, productCloudIdByLocalId)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              quotes: prev.quotes.map((q) => (q.id === quote.id ? { ...q, cloudId } : q)),
            }))
          )
          .catch(() => undefined);
      }
      return { quote, items };
    },
    [currentUser, firebaseUser, notify, quoteCart, state.quoteItems, state.products, state.quotes, state.settings]
  );

  const updateQuoteStatus = useCallback(
    (quoteId: number, status: Quote['status']) => {
      const target = state.quotes.find((q) => q.id === quoteId);
      setState((prev) => ({
        ...prev,
        quotes: prev.quotes.map((q) => (q.id === quoteId ? { ...q, status } : q)),
      }));
      if (firebaseUser && target) {
        void updateQuoteStatusInSupabase(firebaseUser, target, status).catch(() => undefined);
      }
    },
    [firebaseUser, state.quotes]
  );

  const loadQuoteIntoPosCart = useCallback(
    (quoteId: number) => {
      const items = state.quoteItems.filter((i) => i.quoteId === quoteId);
      const cart: CartItem[] = [];
      for (const it of items) {
        const prod = state.products.find((p) => p.id === it.productId);
        if (prod) {
          cart.push({
            product: prod,
            quantity: it.quantity,
            customPriceUsd: it.priceUsd !== prod.priceUsd ? it.priceUsd : undefined,
          });
        }
      }
      setPosCart(cart);
      updateQuoteStatus(quoteId, 'FACTURADO');
      setActiveRouteState('pos');
      notify('Presupuesto Cargado', 'Productos enviados a Facturación POS.', 'success');
    },
    [notify, state.products, state.quoteItems, updateQuoteStatus]
  );

  const processDeliveryNote = useCallback(
    async (params: {
      customerName: string;
      customerDocument: string;
      recipientName: string;
      reasonOrObservation: string;
      displayCurrency: 'USD' | 'BS';
    }) => {
      if (deliveryCart.length === 0) return null;
      const rate = state.settings.bcvRate > 0 ? state.settings.bcvRate : 1;
      const id = nextId(state.deliveryNotes);
      let itemId = nextId(state.deliveryNoteItems);
      const totalEstimatedUsd = round2(
        deliveryCart.reduce((sum, ci) => sum + (ci.customPriceUsd ?? ci.product.priceUsd) * ci.quantity, 0)
      );
      const totalEstimatedBs = round2(totalEstimatedUsd * rate);

      const note: DeliveryNote = {
        id,
        noteNumber: `NE-${String(id).padStart(5, '0')}`,
        customerName: params.customerName.trim() || 'Cliente General',
        customerDocument: params.customerDocument.trim() || 'V-00000000',
        recipientName: params.recipientName.trim(),
        reasonOrObservation: params.reasonOrObservation.trim() || 'Despacho de mercancía sin factura fiscal',
        timestamp: Date.now(),
        totalEstimatedUsd,
        totalEstimatedBs,
        rateBcv: rate,
        status: 'ENTREGADO',
        cashierName: currentUser?.username || 'Sistema',
        cashRegisterNumber: state.settings.cashRegisterNumber || '01',
        displayCurrency: params.displayCurrency,
      };
      const items: DeliveryNoteItem[] = deliveryCart.map((ci) => ({
        id: itemId++,
        deliveryNoteId: id,
        productId: ci.product.id,
        productName: ci.product.name,
        quantity: ci.quantity,
        priceUsd: ci.customPriceUsd ?? ci.product.priceUsd,
        costPriceUsd: ci.product.isCombo
          ? calculateComboCost(ci.product, state.products)
          : ci.product.costPriceUsd,
        isTaxExempt: ci.product.isTaxExempt,
      }));
      const dnCloudId = deliveryNoteDocId(note.noteNumber, note.timestamp);
      let syncedNote: DeliveryNote = {
        ...note,
        cloudId: dnCloudId,
        syncStatus: firebaseUser ? 'SINCRONIZADO' : 'PENDIENTE_DE_NUBE',
      };
      const cartSnapshot = [...deliveryCart];
      const productsSnapshot = [...state.products];

      if (firebaseUser) {
        try {
          await recordDeliveryNoteAtomically(firebaseUser.uid, syncedNote, items, productsSnapshot);
        } catch (err) {
          if (err instanceof InsufficientSupabaseStockError) {
            void refreshLiveInventoryFromSupabase();
            notify('Stock Insuficiente en Supabase', err.message, 'error');
            return null;
          }
          syncedNote = { ...syncedNote, syncStatus: 'PENDIENTE_DE_NUBE' };
          notify(
            'Nota en espera de nube',
            err instanceof Error ? err.message : 'No se pudo sincronizar la nota de entrega.',
            'warning'
          );
        }
      }

      setState((prev) => ({
        ...prev,
        products: deductProductsStock(prev.products, cartSnapshot),
        deliveryNotes: [syncedNote, ...prev.deliveryNotes],
        deliveryNoteItems: [...prev.deliveryNoteItems, ...items],
      }));
      setDeliveryCart([]);
      notify('Nota de Entrega Emitida', `${note.noteNumber} generada y stock descontado.`, 'success');
      return { note: syncedNote, items };
    },
    [
      currentUser,
      deliveryCart,
      firebaseUser,
      notify,
      refreshLiveInventoryFromSupabase,
      state.deliveryNoteItems,
      state.deliveryNotes,
      state.products,
      state.settings,
    ]
  );

  const cancelDeliveryNote = useCallback(
    (noteId: number) => {
      const note = state.deliveryNotes.find((n) => n.id === noteId);
      if (!note || note.status === 'ANULADO') return;
      const items = state.deliveryNoteItems.filter((i) => i.deliveryNoteId === noteId);
      const shouldRestore = note.status === 'ENTREGADO';
      setState((prev) => ({
        ...prev,
        products: shouldRestore ? restoreProductsStock(prev.products, items) : prev.products,
        deliveryNotes: prev.deliveryNotes.map((n) => (n.id === noteId ? { ...n, status: 'ANULADO' } : n)),
      }));
      if (firebaseUser && shouldRestore) {
        void cancelDeliveryNoteAtomically(firebaseUser.uid, note, items, state.products).catch((err) => {
          notify(
            'Error sincronizando anulación',
            err instanceof Error ? err.message : 'No se pudo anular la nota en Firestore.',
            'warning'
          );
        });
      }
      notify(
        'Nota Anulada',
        shouldRestore
          ? `Nota ${note.noteNumber} anulada y mercancía devuelta a inventario.`
          : `Nota ${note.noteNumber} marcada como anulada sin modificar inventario.`,
        'info'
      );
    },
    [firebaseUser, notify, state.deliveryNoteItems, state.deliveryNotes, state.products]
  );

  const loadDeliveryNoteIntoPosCart = useCallback(
    (noteId: number) => {
      const note = state.deliveryNotes.find((n) => n.id === noteId);
      if (!note) return;
      if (note.status === 'FACTURADO') {
        notify('Nota ya facturada', `La nota ${note.noteNumber} ya fue cargada/facturada anteriormente.`, 'info');
        return;
      }
      if (note.status === 'ANULADO') {
        notify('Nota anulada', `La nota ${note.noteNumber} está anulada y no puede facturarse.`, 'warning');
        return;
      }

      const items = state.deliveryNoteItems.filter((i) => i.deliveryNoteId === noteId);
      if (posCartSourceRef.current && posCartSourceRef.current.kind !== 'delivery') {
        notify('Hay un pedido en la caja', 'Cobra o vacía el carrito actual antes de cargar una nota.', 'warning');
        return;
      }
      const cart: CartItem[] = [];
      for (const it of items) {
        const prod = state.products.find((p) => p.id === it.productId);
        if (prod) {
          cart.push({
            product: prod,
            quantity: it.quantity,
            customPriceUsd: it.priceUsd !== prod.priceUsd ? it.priceUsd : undefined,
          });
        }
      }
      if (cart.length === 0) {
        notify('Sin productos', 'No se encontraron los artículos de la nota en el inventario.', 'warning');
        return;
      }
      // La nota NO se toca aca: sigue ENTREGADO y su stock sigue descontado.
      // Si el cajero abandona el carrito, no queda nada a medias. La nota se marca
      // facturada y repone su stock cuando la factura existe (processSale).
      posCartSourceRef.current = { kind: 'delivery', id: noteId, cloudId: note.cloudId };
      setPosCart(cart);
      setActiveRouteState('pos');
      notify(
        'Nota cargada en Facturación',
        `Los artículos de ${note.noteNumber} están en el carrito. La nota se marca facturada al emitir la factura.`,
        'success'
      );
    },
    [notify, state.deliveryNoteItems, state.deliveryNotes, state.products]
  );

  const saveProduct = useCallback(
    (prodInput: Omit<Product, 'id'> & { id?: number }) => {
      const isNew = !prodInput.id;
      if (isNew && isProductLimitReached) {
        setIsLicenseOpen(true);
        return {
          ok: false,
          error: `Límite gratuito de ${state.settings.maxProductsLimit} productos alcanzado.`,
        };
      }
      const cleanCode = prodInput.code.trim().toLowerCase();
      if (isNew && cleanCode && state.products.some((p) => p.code.trim().toLowerCase() === cleanCode)) {
        const dupMsg = `Ya existe un producto con el código "${prodInput.code.trim()}". Edita el producto existente sin sobrescribir su existencia.`;
        notify('Producto Existente', dupMsg, 'warning');
        return { ok: false, error: dupMsg };
      }

      const prevProduct = prodInput.id ? state.products.find((p) => p.id === prodInput.id) : undefined;
      const stockDelta =
        prevProduct && !prodInput.isRecipe ? round2(Number(prodInput.stock || 0) - Number(prevProduct.stock || 0)) : undefined;
      const saved: Product = prodInput.id
        ? { ...prodInput, id: prodInput.id, cloudId: prevProduct?.cloudId }
        : { ...prodInput, id: nextId(state.products) };

      setState((prev) => ({
        ...prev,
        products: prodInput.id
          ? prev.products.map((p) => (p.id === saved.id ? saved : p))
          : [saved, ...prev.products],
      }));
      if (firebaseUser) {
        void syncProductDeltaOrUpsert(firebaseUser.uid, saved, stockDelta, { isNewProduct: isNew })
          .then((cloudId) => {
            setState((prev) => ({
              ...prev,
              products: prev.products.map((p) => (p.id === saved.id ? { ...p, cloudId } : p)),
            }));
          })
          .catch((err) => {
            if (err instanceof DuplicateSupabaseProductError && err.existingProduct) {
              const existingCloud = err.existingProduct;
              setState((prev) => ({
                ...prev,
                products: prev.products.map((p) =>
                  p.id === saved.id ? { ...existingCloud, id: saved.id } : p
                ),
              }));
              notify('Producto Ya Existe en Supabase', err.message, 'warning');
              return;
            }
            notify(
              'Error sincronizando producto',
              err instanceof Error ? err.message : 'No se pudo guardar el producto en Supabase.',
              'warning'
            );
          });
      }
      notify(isNew ? 'Producto Creado' : 'Producto Actualizado', prodInput.name, 'success');
      return { ok: true, product: saved };
    },
    [firebaseUser, isProductLimitReached, notify, state.products, state.settings.maxProductsLimit]
  );

  const deleteProduct = useCallback(
    async (productId: number) => {
      const product = state.products.find((p) => p.id === productId);
      if (!product) return false;
      // Se borra primero en la nube: si falla, el producto se queda y se avisa.
      // Asi no vuelve a aparecer en el siguiente cambio de inventario.
      if (firebaseUser) {
        try {
          await deleteProductFromSupabase(firebaseUser.uid, product);
        } catch (err) {
          notify(
            'No se pudo eliminar',
            `El producto sigue en la nube: ${err instanceof Error ? err.message : 'error de sincronización'}`,
            'error'
          );
          return false;
        }
      }
      setState((prev) => ({
        ...prev,
        products: prev.products.filter((p) => p.id !== productId),
      }));
      notify('Producto Eliminado', 'El artículo se borró del inventario y de la nube.', 'info');
      return true;
    },
    [firebaseUser, notify, state.products]
  );

  const importCsvProducts = useCallback(
    (rows: ParsedCsvProductRow[]) => {
      let count = 0;
      const productsSnapshot = [...state.products];
      setState((prev) => {
        const list = [...prev.products];
        let idGen = nextId(list);
        for (const r of rows) {
          if (!isLicensed && list.length >= prev.settings.maxProductsLimit) break;
          const existingIdx = list.findIndex(
            (p) =>
              (r.code && p.code.toLowerCase() === r.code.toLowerCase()) ||
              p.name.toLowerCase() === r.name.toLowerCase()
          );
          if (existingIdx >= 0) {
            list[existingIdx] = {
              ...list[existingIdx],
              stock: round2(list[existingIdx].stock + r.stock),
              costPriceUsd: r.costPriceUsd > 0 ? r.costPriceUsd : list[existingIdx].costPriceUsd,
              priceUsd: r.priceUsd > 0 ? r.priceUsd : list[existingIdx].priceUsd,
              wholesalePriceUsd:
                r.wholesalePriceUsd > 0 ? r.wholesalePriceUsd : list[existingIdx].wholesalePriceUsd,
              category: r.category || list[existingIdx].category,
            };
          } else {
            list.unshift({
              id: idGen++,
              code: r.code,
              name: r.name,
              category: r.category || 'General',
              priceUsd: r.priceUsd,
              stock: r.stock,
              costPriceUsd: r.costPriceUsd,
              invoiceNumber: '',
              isTaxExempt: r.isTaxExempt,
              hasCommission: false,
              commissionPercentage: 0,
              commissionAmountUsd: 0,
              isRecipe: false,
              isCombo: false,
              comboItemsJson: '',
              allowDecimalQuantity: false,
              isPriceModifiable: false,
              wholesalePriceUsd: r.wholesalePriceUsd,
              aisleNumber: '',
              aisleQuantity: 0,
              depotQuantity: 0,
              counterQuantity: 0,
              minStockAlertQuantity: 5,
              isLowStockAlertEnabled: true,
            });
          }
          count += 1;
        }
        return { ...prev, products: list };
      });
      if (firebaseUser) {
        void (async () => {
          for (const r of rows) {
            const existing = productsSnapshot.find(
              (p) =>
                (r.code && p.code.toLowerCase() === r.code.toLowerCase()) ||
                p.name.toLowerCase() === r.name.toLowerCase()
            );
            const cloudId = existing?.cloudId || (await productDocId(r.code, r.name));
            const target: Product = existing
              ? {
                  ...existing,
                  cloudId,
                  costPriceUsd: r.costPriceUsd > 0 ? r.costPriceUsd : existing.costPriceUsd,
                  priceUsd: r.priceUsd > 0 ? r.priceUsd : existing.priceUsd,
                  wholesalePriceUsd: r.wholesalePriceUsd > 0 ? r.wholesalePriceUsd : existing.wholesalePriceUsd,
                  category: r.category || existing.category,
                }
              : {
                  id: 0,
                  cloudId,
                  code: r.code,
                  name: r.name,
                  category: r.category || 'General',
                  priceUsd: r.priceUsd,
                  stock: r.stock,
                  costPriceUsd: r.costPriceUsd,
                  invoiceNumber: '',
                  isTaxExempt: r.isTaxExempt,
                  hasCommission: false,
                  commissionPercentage: 0,
                  commissionAmountUsd: 0,
                  isRecipe: false,
                  isCombo: false,
                  comboItemsJson: '',
                  allowDecimalQuantity: false,
                  isPriceModifiable: false,
                  wholesalePriceUsd: r.wholesalePriceUsd,
                  aisleNumber: '',
                  aisleQuantity: 0,
                  depotQuantity: 0,
                  counterQuantity: 0,
                  minStockAlertQuantity: 5,
                  isLowStockAlertEnabled: true,
                };
            await syncProductDeltaOrUpsert(
              firebaseUser.uid,
              target,
              existing ? r.stock : undefined,
              { isNewProduct: !existing }
            ).catch(() => null);
          }
          await refreshLiveInventoryFromSupabase();
        })();
      }
      notify('Importación Completada', `Se procesaron ${count} productos del archivo CSV.`, 'success');
      return count;
    },
    [firebaseUser, isLicensed, notify, refreshLiveInventoryFromSupabase, state.products]
  );

  const applyInventoryCategoryUpdates = useCallback(
    (updates: Array<{ id: number; category: string; suggestedName?: string }>) => {
      const map = new Map(updates.map((u) => [u.id, u]));
      const cloudUpdates: Array<{ product: Product; category?: string; name?: string }> = [];
      for (const u of updates) {
        const prod = state.products.find((p) => p.id === u.id);
        if (prod) {
          cloudUpdates.push({
            product: prod,
            category: u.category || prod.category,
            name: u.suggestedName?.trim() ? u.suggestedName.trim() : undefined,
          });
        }
      }
      setState((prev) => ({
        ...prev,
        products: prev.products.map((p) => {
          const u = map.get(p.id);
          if (!u) return p;
          return {
            ...p,
            category: u.category || p.category,
            name: u.suggestedName?.trim() ? u.suggestedName.trim() : p.name,
          };
        }),
      }));
      if (firebaseUser && cloudUpdates.length > 0) {
        void syncAiBatchInventoryUpdates(firebaseUser.uid, cloudUpdates).catch(() => null);
      }
      notify('Inventario Organizado con IA', `Se actualizaron ${updates.length} productos.`, 'success');
      return updates.length;
    },
    [firebaseUser, notify, state.products]
  );

  const saveCustomer = useCallback(
    (cust: Omit<Customer, 'id'> & { id?: number }) => {
      const saved: Customer = cust.id
        ? { ...cust, id: cust.id }
        : { ...cust, id: nextId(state.customers) };
      setState((prev) => ({
        ...prev,
        customers: cust.id
          ? prev.customers.map((c) => (c.id === saved.id ? saved : c))
          : [saved, ...prev.customers],
      }));
      notify('Cliente Guardado', cust.name, 'success');
      if (firebaseUser) {
        void upsertCustomerToSupabase(firebaseUser, saved)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              customers: prev.customers.map((c) => (c.id === saved.id ? { ...c, cloudId } : c)),
            }))
          )
          .catch(() => undefined);
      }
      return saved;
    },
    [firebaseUser, notify, state.customers]
  );

  const saveSupplier = useCallback(
    (supp: Omit<Supplier, 'id'> & { id?: number }) => {
      const saved: Supplier = supp.id
        ? { ...supp, id: supp.id }
        : { ...supp, id: nextId(state.suppliers) };
      setState((prev) => ({
        ...prev,
        suppliers: supp.id
          ? prev.suppliers.map((s) => (s.id === saved.id ? saved : s))
          : [saved, ...prev.suppliers],
      }));
      notify('Proveedor Guardado', supp.name, 'success');
      if (firebaseUser) {
        void upsertSupplierToSupabase(firebaseUser, saved)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              suppliers: prev.suppliers.map((s) => (s.id === saved.id ? { ...s, cloudId } : s)),
            }))
          )
          .catch(() => undefined);
      }
      return saved;
    },
    [firebaseUser, notify, state.suppliers]
  );

  const createPurchaseInvoice = useCallback(
    (inv: Omit<PurchaseInvoice, 'id'>) => {
      const created: PurchaseInvoice = { ...inv, id: nextId(state.purchaseInvoices) };
      setState((prev) => ({ ...prev, purchaseInvoices: [created, ...prev.purchaseInvoices] }));
      notify('Factura de Compra Guardada', `Factura #${inv.invoiceNumber}`, 'success');
      if (firebaseUser) {
        const supplier = state.suppliers.find((s) => s.id === created.supplierId);
        const supplierCloudId = supplier
          ? supplier.cloudId || supplierSupabaseId(supplier.documentId, supplier.name)
          : created.supplierCloudId || '';
        void upsertPurchaseInvoiceToSupabase(firebaseUser, created, supplierCloudId)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              purchaseInvoices: prev.purchaseInvoices.map((i) =>
                i.id === created.id ? { ...i, cloudId, supplierCloudId } : i
              ),
            }))
          )
          .catch(() => undefined);
      }
      return created;
    },
    [firebaseUser, notify, state.purchaseInvoices, state.suppliers]
  );

  const payPurchaseInvoice = useCallback(
    (invoiceId: number) => {
      const current = state.purchaseInvoices.find((i) => i.id === invoiceId);
      const updated: PurchaseInvoice | undefined = current
        ? { ...current, isPaid: true, paidTimestamp: Date.now() }
        : undefined;
      setState((prev) => ({
        ...prev,
        purchaseInvoices: prev.purchaseInvoices.map((i) => (i.id === invoiceId ? { ...i, isPaid: true, paidTimestamp: updated?.paidTimestamp || Date.now() } : i)),
      }));
      notify('Factura Pagada', 'Cuenta por pagar marcada como solvente.', 'success');
      if (firebaseUser && updated) {
        void upsertPurchaseInvoiceToSupabase(firebaseUser, updated, updated.supplierCloudId || '').catch(
          () => undefined
        );
      }
    },
    [firebaseUser, notify, state.purchaseInvoices]
  );

  const updatePurchaseWithholdingVoucher = useCallback(
    (invoiceId: number, voucherNumber: string, status: PurchaseInvoice['withholdingStatus']) => {
      const current = state.purchaseInvoices.find((i) => i.id === invoiceId);
      const updated: PurchaseInvoice | undefined = current
        ? { ...current, withholdingVoucherNumber: voucherNumber, withholdingStatus: status }
        : undefined;
      setState((prev) => ({
        ...prev,
        purchaseInvoices: prev.purchaseInvoices.map((i) =>
          i.id === invoiceId ? { ...i, withholdingVoucherNumber: voucherNumber, withholdingStatus: status } : i
        ),
      }));
      notify('Retención Actualizada', 'Estado SENIAT actualizado.', 'success');
      if (firebaseUser && updated) {
        void upsertPurchaseInvoiceToSupabase(firebaseUser, updated, updated.supplierCloudId || '').catch(
          () => undefined
        );
      }
    },
    [firebaseUser, notify, state.purchaseInvoices]
  );

  const addExpense = useCallback(
    (exp: Omit<Expense, 'id'>) => {
      const created: Expense = { ...exp, id: nextId(state.expenses) };
      setState((prev) => ({ ...prev, expenses: [created, ...prev.expenses] }));
      notify('Gasto Registrado', `${exp.category} • ${formatUsd(exp.amountUsd)}`, 'success');
      if (firebaseUser) {
        void upsertExpenseToSupabase(firebaseUser, created)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              expenses: prev.expenses.map((e) => (e.id === created.id ? { ...e, cloudId } : e)),
            }))
          )
          .catch(() => undefined);
      }
      return created;
    },
    [firebaseUser, notify, state.expenses]
  );

  const addCasheaSettlement = useCallback(
    (item: Omit<CasheaSettlement, 'id' | 'createdAt'>) => {
      const created: CasheaSettlement = { ...item, id: nextId(state.casheaSettlements), createdAt: Date.now() };
      setState((prev) => ({ ...prev, casheaSettlements: [created, ...prev.casheaSettlements] }));
      notify('Liquidación Cashea', `Neto recibido: ${formatUsd(item.netReceivedUsd)}`, 'success');
      if (firebaseUser) {
        void upsertCasheaSettlementToSupabase(firebaseUser, created)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              casheaSettlements: prev.casheaSettlements.map((c) =>
                c.id === created.id ? { ...c, cloudId } : c
              ),
            }))
          )
          .catch(() => undefined);
      }
      return created;
    },
    [firebaseUser, notify, state.casheaSettlements]
  );

  const addPosTerminalRecord = useCallback(
    (rec: Omit<PosTerminalRecord, 'id' | 'createdAt'>) => {
      const created: PosTerminalRecord = { ...rec, id: nextId(state.posTerminalRecords), createdAt: Date.now() };
      setState((prev) => ({ ...prev, posTerminalRecords: [created, ...prev.posTerminalRecords] }));
      notify('Voucher Guardado', `${rec.bankOrTerminal || 'POS'} • ${rec.totalAmount.toFixed(2)} ${rec.currency}`, 'success');
      if (firebaseUser) {
        void upsertTerminalRecordToSupabase(firebaseUser, created)
          .then((cloudId) =>
            setState((prev) => ({
              ...prev,
              posTerminalRecords: prev.posTerminalRecords.map((r) =>
                r.id === created.id ? { ...r, cloudId } : r
              ),
            }))
          )
          .catch(() => undefined);
      }
      return created;
    },
    [firebaseUser, notify, state.posTerminalRecords]
  );

  const saveUser = useCallback(
    (userInput: Omit<User, 'id'> & { id?: number }) => {
      const trimmedName = userInput.username.trim();
      if (!trimmedName || userInput.pin.trim().length < 4) {
        return { ok: false, error: 'Nombre de usuario y PIN (mínimo 4 caracteres) son obligatorios.' };
      }
      const duplicate = state.users.find(
        (u) => u.username.toLowerCase() === trimmedName.toLowerCase() && u.id !== userInput.id
      );
      if (duplicate) {
        return { ok: false, error: 'Ya existe otro usuario con ese nombre.' };
      }
      const existing = userInput.id ? state.users.find((u) => u.id === userInput.id) : undefined;
      const savedUser: User = userInput.id
        ? { ...userInput, id: userInput.id, cloudId: existing?.cloudId }
        : { ...userInput, id: nextId(state.users) };

      setState((prev) => ({
        ...prev,
        users: userInput.id
          ? prev.users.map((u) => (u.id === savedUser.id ? savedUser : u))
          : [...prev.users, savedUser],
      }));
      if (firebaseUser) {
        void upsertPosUserToSupabase(firebaseUser, savedUser)
          .then((cloudId) => {
            setState((prev) => ({
              ...prev,
              users: prev.users.map((u) => (u.id === savedUser.id ? { ...u, cloudId } : u)),
            }));
          })
          .catch(() => null);
      }
      notify(userInput.id ? 'Usuario Actualizado' : 'Usuario Creado', trimmedName, 'success');
      return { ok: true };
    },
    [firebaseUser, notify, state.users]
  );

  const deleteUser = useCallback(
    (id: number) => {
      const target = state.users.find((u) => u.id === id);
      if (!target) return { ok: false, error: 'Usuario no encontrado.' };
      if (currentUser?.id === id) return { ok: false, error: 'No puedes eliminar el usuario con sesión activa.' };
      const uname = target.username.toLowerCase();
      const hasEmittedDocs =
        state.sales.some((s) => s.cashierName.toLowerCase() === uname || s.returnedBy?.toLowerCase() === uname) ||
        state.quotes.some((q) => q.cashierName.toLowerCase() === uname) ||
        state.deliveryNotes.some((n) => n.cashierName.toLowerCase() === uname) ||
        state.expenses.some((e) => e.registeredBy.toLowerCase() === uname);
      if (hasEmittedDocs) {
        return {
          ok: false,
          error: 'No se puede eliminar un usuario que ya ha emitido documentos o registros contables.',
        };
      }
      setState((prev) => ({ ...prev, users: prev.users.filter((u) => u.id !== id) }));
      if (firebaseUser) {
        void deletePosUserFromSupabase(firebaseUser, target).catch(() => null);
      }
      notify('Usuario Eliminado', target.username, 'info');
      return { ok: true };
    },
    [currentUser, firebaseUser, notify, state.deliveryNotes, state.expenses, state.quotes, state.sales, state.users]
  );

  const exportBackupJson = useCallback(() => {
    const pkg = buildEncryptedPosBackupPackage(state, 1);
    return JSON.stringify(
      {
        app: 'SmartPOS286',
        version: '2.5.0',
        ...pkg,
        data: state,
      },
      null,
      2
    );
  }, [state]);

  const importBackupJson = useCallback(
    (jsonText: string) => {
      try {
        const parsed = JSON.parse(jsonText);
        const data = (parsed.data ?? parsed) as Partial<PersistedState & EncryptedPosBackupPackage>;
        if (!Array.isArray(data.products)) {
          return { ok: false, error: 'El archivo JSON no corresponde a un respaldo válido de SmartPOS286 / CajaPOS.' };
        }
        const restored = restoreEncryptedPosBackupPackage(data, state.settings);
        setState((prev) => {
          const usersToKeep = Array.isArray(data.users) && data.users.length > 0 ? (data.users as User[]) : prev.users;
          return {
            ...prev,
            ...restored,
            users: usersToKeep,
            currentUserId: prev.currentUserId,
          };
        });
        notify('Respaldo Restaurado', 'Todos los datos del comercio fueron importados con éxito.', 'success');
        return { ok: true };
      } catch {
        return { ok: false, error: 'Error al leer el archivo JSON de respaldo.' };
      }
    },
    [notify, state.settings]
  );

  const exportEncryptedBackup = useCallback(
    async (passphrase?: string, formatVersion: 1 | 2 = 1) => {
      const pkg = buildEncryptedPosBackupPackage(state, formatVersion);
      const binary = await encryptJsonToBinary(
        JSON.stringify(pkg),
        passphrase || getAccountBackupPassphrase(),
        formatVersion
      );
      return uint8ArrayToBase64(binary);
    },
    [state]
  );

  const exportEncryptedBackupBinary = useCallback(
    async (passphrase?: string, formatVersion: 1 | 2 = 1) => {
      const pkg = buildEncryptedPosBackupPackage(state, formatVersion);
      return encryptJsonToBinary(
        JSON.stringify(pkg),
        passphrase || getAccountBackupPassphrase(),
        formatVersion
      );
    },
    [state]
  );

  const importEncryptedBackup = useCallback(
    async (encryptedInput: string | Uint8Array, passphrase?: string) => {
      try {
        const pkg = await decryptPayloadToPackage(
          encryptedInput,
          passphrase || getAccountBackupPassphrase() || undefined
        );
        const restored = restoreEncryptedPosBackupPackage(pkg, state.settings);

        setState((prev) => {
          const usersToKeep = restored.users.length > 0 ? restored.users : prev.users;
          return {
            ...prev,
            ...restored,
            users: usersToKeep,
            currentUserId: prev.currentUserId,
          };
        });

        if (firebaseUser) {
          void (async () => {
            await seedProductsIfMissingInSupabase(firebaseUser.uid, restored.products).catch(() => null);
            await refreshLiveInventoryFromSupabase();
            for (const u of restored.users) {
              await upsertPosUserToSupabase(firebaseUser, u).catch(() => null);
            }
            const existingProf = await fetchCompanyProfileFromSupabase(firebaseUser).catch(() => null);
            if (!existingProf && restored.settings.companyRegistered && restored.settings.storeName.trim()) {
              await upsertCompanyProfileToSupabase(firebaseUser, restored.settings).catch(() => null);
            }
          })();
        }

        notify(
          'Respaldo Encriptado Restaurado',
          `Paquete (${pkg.formatVersion === 2 ? 'V2 GZIP' : 'V1 JSON'}) sincronizado con éxito. Tienda: ${pkg.storeName || state.settings.storeName}`,
          'success'
        );
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo descifrar el respaldo.';
        return { ok: false, error: msg };
      }
    },
    [firebaseUser, notify, refreshLiveInventoryFromSupabase, state.settings]
  );

  const exportSqlBackup = useCallback(() => {
    return exportDatabaseToSql({
      settings: state.settings,
      users: state.users,
      products: state.products,
      customers: state.customers,
      suppliers: state.suppliers,
      sales: state.sales,
      saleItems: state.saleItems,
      quotes: state.quotes,
      quoteItems: state.quoteItems,
      deliveryNotes: state.deliveryNotes,
      deliveryNoteItems: state.deliveryNoteItems,
      purchaseInvoices: state.purchaseInvoices,
      expenses: state.expenses,
      casheaSettlements: state.casheaSettlements,
      posTerminalRecords: state.posTerminalRecords,
    });
  }, [state]);

  const importSqlBackup = useCallback(
    (sqlText: string) => {
      try {
        const data = importDatabaseFromSql(sqlText);
        setState((prev) => ({
          ...prev,
          settings: data.settings ? { ...prev.settings, ...data.settings } : prev.settings,
          users: Array.isArray(data.users) && data.users.length > 0 ? data.users : prev.users,
          products: data.products ?? prev.products,
          customers: data.customers ?? prev.customers,
          suppliers: data.suppliers ?? prev.suppliers,
          sales: data.sales ?? prev.sales,
          saleItems: data.saleItems ?? prev.saleItems,
          quotes: data.quotes ?? prev.quotes,
          quoteItems: data.quoteItems ?? prev.quoteItems,
          deliveryNotes: data.deliveryNotes ?? prev.deliveryNotes,
          deliveryNoteItems: data.deliveryNoteItems ?? prev.deliveryNoteItems,
          purchaseInvoices: data.purchaseInvoices ?? prev.purchaseInvoices,
          expenses: data.expenses ?? prev.expenses,
          casheaSettlements: data.casheaSettlements ?? prev.casheaSettlements,
          posTerminalRecords: data.posTerminalRecords ?? prev.posTerminalRecords,
          currentUserId: prev.currentUserId,
        }));
        notify('Respaldo SQL Restaurado', 'Instancia SQL importada correctamente al sistema.', 'success');
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo importar el archivo SQL.';
        return { ok: false, error: msg };
      }
    },
    [notify]
  );

  const wipeAppData = useCallback(() => {
    if (currentUser?.role !== 'ADMIN') {
      notify('Acceso Restringido', 'Solo el Administrador puede vaciar la información de la aplicación.', 'warning');
      return;
    }
    setState((prev) => ({
      ...prev,
      products: [],
      customers: [],
      sales: [],
      saleItems: [],
      quotes: [],
      quoteItems: [],
      deliveryNotes: [],
      deliveryNoteItems: [],
      heldSales: [],
      heldSaleItems: [],
      suppliers: [],
      purchaseInvoices: [],
      expenses: [],
      casheaSettlements: [],
      posTerminalRecords: [],
    }));
    setPosCart([]);
    setQuoteCart([]);
    setDeliveryCart([]);
    setLastCreatedSale(null);
    notify('Aplicación Reiniciada', 'Se ha vaciado toda la información (inventario, ventas, gastos, clientes). Estado de primer uso.', 'success');
  }, [currentUser?.role, notify]);

  const refreshCloudInstances = useCallback(async () => {
    if (!firebaseUser || currentUser?.role !== 'ADMIN') return;
    try {
      const [summary, list] = await Promise.all([
        fetchWorkspaceSummaryFromFirebase(firebaseUser).catch(() => null),
        listWorkspaceBackupsFromFirebase(firebaseUser).catch(() => []),
      ]);
      setCloudSummary(summary);
      setCloudInstances(list);
    } catch {
      // handled on explicit actions
    }
  }, [currentUser?.role, firebaseUser]);

  useEffect(() => {
    if (!isFirebaseAuthReady || !firebaseUser || currentUser?.role !== 'ADMIN') return;
    void refreshCloudInstances();
  }, [currentUser?.role, firebaseUser, isFirebaseAuthReady, refreshCloudInstances]);

  const checkFirebaseConnection = useCallback(async () => {
    const res = await testConnection();
    setFirebaseConnected(res.ok);
    setFirebaseStatusText(res.statusText);
    notify(res.ok ? 'Firebase En Línea' : 'Error de Conexión Firebase', res.statusText, res.ok ? 'success' : 'error');
    return res.ok;
  }, [notify]);

  const refreshDriveFileMeta = useCallback(async () => {
    const token = getCachedDriveAccessToken();
    if (!token) {
      setDriveFileMeta(null);
      return;
    }
    try {
      const meta = await findHiddenCajaPosFile(token);
      setDriveFileMeta(meta);
    } catch {
      // silent check
    }
  }, []);

  const syncCajaPosToDriveNow = useCallback(
    async (silent = false) => {
      if (currentUser?.role !== 'ADMIN') {
        if (!silent) {
          notify('Acceso Restringido', 'Solo el Administrador puede sincronizar el respaldo en Drive.', 'warning');
        }
        return false;
      }
      const token = getCachedDriveAccessToken();
      if (!token) {
        setHasDriveToken(false);
        setDriveRealtimeEnabledState(false);
        if (!silent) {
          notify(
            'Autorización Drive Requerida',
            'Inicia sesión nuevamente con Google para obtener el token de acceso a Google Drive.',
            'warning'
          );
        }
        return false;
      }
      setDriveSyncStatus('SYNCING');
      try {
        const sealedPayload = await sealDriveBackupPayload(exportBackupJson());
        const meta = await upsertHiddenCajaPosFile(token, sealedPayload);
        setDriveFileMeta(meta);
        setDriveLastSyncedAt(new Date().toISOString());
        setDriveSyncStatus('OK');
        if (!silent) {
          notify(
            'Respaldo Drive Actualizado',
            'Respaldo protegido sincronizado correctamente en Google Drive.',
            'success'
          );
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al sincronizar con Google Drive.';
        setDriveSyncStatus('ERROR');
        if (msg.includes('401') || msg.includes('403')) {
          clearCachedDriveAccessToken();
          setHasDriveToken(false);
          setDriveRealtimeEnabledState(false);
        }
        if (!silent) {
          notify('Error en Google Drive', msg, 'error');
        }
        return false;
      }
    },
    [currentUser?.role, exportBackupJson, notify]
  );

  const setDriveRealtimeEnabled = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        if (currentUser?.role !== 'ADMIN') return;
        const token = getCachedDriveAccessToken();
        if (!token) {
          setHasDriveToken(false);
          notify(
            'Sesión Google sin Token Drive',
            'Vuelve a pulsar "Iniciar sesión con Google" para habilitar el respaldo en tiempo real en Google Drive.',
            'warning'
          );
          return;
        }
        setDriveRealtimeEnabledState(true);
        void syncCajaPosToDriveNow(false);
      } else {
        setDriveRealtimeEnabledState(false);
        notify('Sincronización Pausada', 'El respaldo automático en tiempo real en Google Drive fue desactivado.', 'info');
      }
    },
    [currentUser?.role, notify, syncCajaPosToDriveNow]
  );

  // Debounced real-time sync to private Google Drive backup
  useEffect(() => {
    if (!driveRealtimeEnabled || currentUser?.role !== 'ADMIN') return;
    const token = getCachedDriveAccessToken();
    if (!token) {
      setHasDriveToken(false);
      setDriveRealtimeEnabledState(false);
      return;
    }

    const timer = window.setTimeout(() => {
      void syncCajaPosToDriveNow(true);
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [state, driveRealtimeEnabled, currentUser?.role, syncCajaPosToDriveNow]);

  const restoreCajaPosFromDrive = useCallback(async () => {
    if (currentUser?.role !== 'ADMIN') return false;
    const token = getCachedDriveAccessToken();
    if (!token) {
      setHasDriveToken(false);
      notify('Autorización Drive Requerida', 'Inicia sesión con Google para leer el respaldo en Drive.', 'warning');
      return false;
    }
    setDriveSyncStatus('SYNCING');
    try {
      const result = await readHiddenCajaPosFile(token);
      if (!result) {
        setDriveSyncStatus('IDLE');
        notify('Respaldo No Encontrado', 'No existe aún un respaldo guardado en tu Google Drive.', 'info');
        return false;
      }
      setDriveFileMeta(result.meta);
      const verifiedJson = await verifyAndExtractDriveBackupPayload(result.content);
      const imported = importBackupJson(verifiedJson);
      if (!imported.ok) {
        setDriveSyncStatus('ERROR');
        notify('Error al Restaurar Drive', imported.error || 'Contenido inválido en el respaldo de Google Drive.', 'error');
        return false;
      }
      setDriveLastSyncedAt(result.meta.modifiedTime || new Date().toISOString());
      setDriveSyncStatus('OK');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error leyendo el respaldo desde Google Drive.';
      setDriveSyncStatus('ERROR');
      notify('Error en Google Drive', msg, 'error');
      return false;
    }
  }, [currentUser?.role, importBackupJson, notify]);

  const signInWithSupabaseLicenseGate = useCallback(
    async (email: string, password: string) => {
      setAuthGateError(null);
      authGateReasonRef.current = null;
      setIsVerifyingLicense(true);
      try {
        const user = await signInWithSupabaseEmail(email, password);
        const isAdmDoc = await checkIsAdminDoc(user.uid);
        const access = await verifyAccountLicenseAccess(user, isAdmDoc);

        if (!access.allowed) {
          const msg =
            access.message ||
            'Acceso rechazado: tu cuenta no posee una licencia activa en SmartPOS286.';
          authGateReasonRef.current = msg;
          setAuthGateError(msg);
          setLicenseAccessState('DENIED');
          setAccountLicense(null);
          setHasAdminDoc(false);
          setState((prev) => (prev.currentUserId !== null ? { ...prev, currentUserId: null } : prev));
          await signOutGoogleAccount().catch(() => null);
          notify('Acceso Rechazado', msg, 'error');
          return false;
        }

        if (!access.isAdmin) {
          const devRes = await registerActiveDevice(user, access.license?.maxDevices);
          if (!devRes.ok) {
            const msg =
              devRes.error ||
              'Acceso rechazado: alcanzaste el límite máximo de dispositivos permitidos por tu licencia.';
            authGateReasonRef.current = msg;
            setAuthGateError(msg);
            setLicenseAccessState('DENIED');
            setAccountLicense(null);
            setState((prev) => (prev.currentUserId !== null ? { ...prev, currentUserId: null } : prev));
            await signOutGoogleAccount().catch(() => null);
            notify('Acceso Rechazado', msg, 'error');
            return false;
          }
        }

        if (stateLoadedForUidRef.current !== user.uid) {
          stateLoadedForUidRef.current = user.uid;
          setActiveAccountUid(user.uid);
          setState(loadInitialState(user.uid));
        }
        setFirebaseUser(user);
        setHasAdminDoc(isAdmDoc);
        setAccountLicense(access.license);
        setLicenseAccessState('GRANTED');
        setFirebaseConnected(true);
        setFirebaseStatusText('Conectado a Supabase');
        notify(
          'Licencia Verificada',
          access.isAdmin
            ? `Bienvenido Administrador (${user.email}).`
            : `Acceso autorizado (${access.license?.planLabel || access.license?.planCode}).`,
          'success'
        );
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'No se pudo iniciar sesión en Supabase.';
        setAuthGateError(msg);
        setLicenseAccessState('DENIED');
        notify('Inicio de Sesión Fallido', msg, 'error');
        return false;
      } finally {
        setIsVerifyingLicense(false);
      }
    },
    [notify]
  );

  const signUpWithSupabaseLicenseGate = useCallback(
    async (email: string, password: string) => {
      setAuthGateError(null);
      authGateReasonRef.current = null;
      setIsVerifyingLicense(true);
      try {
        const res = await signUpWithSupabaseEmail(email, password);
        if (res.needsEmailConfirmation) {
          const msg =
            'Cuenta creada. Revisa tu correo para confirmar tu dirección antes de iniciar sesión (y solicita la activación de tu licencia).';
          setAuthGateError(msg);
          notify('Confirmación Requerida', msg, 'info');
          return { ok: true, needsConfirmation: true };
        }
        if (res.user) {
          const isAdmDoc = await checkIsAdminDoc(res.user.uid);
          const access = await verifyAccountLicenseAccess(res.user, isAdmDoc);
          if (!access.allowed) {
            const msg =
              access.message ||
              'Cuenta registrada en estado LIMITED. Solicita la activación de tu licencia al administrador.';
            authGateReasonRef.current = msg;
            setAuthGateError(msg);
            setLicenseAccessState('DENIED');
            await signOutGoogleAccount().catch(() => null);
            notify('Pendiente de Activación', msg, 'warning');
            return { ok: false, needsConfirmation: false };
          }
          setFirebaseUser(res.user);
          setHasAdminDoc(isAdmDoc);
          setAccountLicense(access.license);
          setLicenseAccessState('GRANTED');
          setFirebaseConnected(true);
          setFirebaseStatusText('Conectado a Supabase');
          return { ok: true, needsConfirmation: false };
        }
        return { ok: true, needsConfirmation: true };
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'No se pudo crear la cuenta en Supabase.';
        setAuthGateError(msg);
        notify('Error al Registrarse', msg, 'error');
        return { ok: false };
      } finally {
        setIsVerifyingLicense(false);
      }
    },
    [notify]
  );

  const signInWithGoogleLicenseGate = useCallback(async () => {
    notify('Inicio con Supabase', 'Usa tu correo y contraseña de Supabase para iniciar sesión.', 'info');
    return false;
  }, [notify]);

  const signOutGoogleLicenseGate = useCallback(async () => {
    authGateReasonRef.current = null;
    setAuthGateError(null);
    await signOutGoogleAccount().catch(() => null);
    clearCachedDriveAccessToken();
    stateLoadedForUidRef.current = null;
    setActiveAccountUid(null);
    setIsCompanyProfileLoaded(false);
    setFirebaseUser(null);
    setHasDriveToken(false);
    setAccountLicense(null);
    setHasAdminDoc(false);
    setLicenseAccessState('DENIED');
    setOrders([]);
    setOrderItems([]);
    setState(createBlankState());
    setActiveRouteState('home');
    setPosCart([]);
    setQuoteCart([]);
    setDeliveryCart([]);
    setLastCreatedSale(null);
    notify('Sesión Cerrada', 'Has cerrado sesión en Supabase correctamente.', 'info');
  }, [notify]);

  const loginWithGoogleAdmin = useCallback(async () => {
    if (firebaseUser) {
      const [summary, instances, latestEncDoc, encList] = await Promise.all([
        fetchWorkspaceSummaryFromFirebase(firebaseUser).catch(() => null),
        listWorkspaceBackupsFromFirebase(firebaseUser).catch(() => []),
        fetchLatestEncryptedBackupFromFirestore(firebaseUser, 'latest').catch(() => null),
        listEncryptedBackupsFromFirestore(firebaseUser).catch(() => []),
      ]);
      setCloudSummary(summary);
      setCloudInstances(instances);
      setLatestEncryptedBackupMeta(latestEncDoc);
      setEncryptedBackupList(encList);
      setFirebaseConnected(true);
      setFirebaseStatusText('Conectado a Supabase');
      return true;
    }
    notify('Sesión Supabase Requerida', 'Inicia sesión con tu cuenta de Supabase en la pantalla de acceso.', 'info');
    return false;
  }, [firebaseUser, notify]);

  const logoutGoogleAdmin = useCallback(async () => {
    if (currentUser?.role !== 'ADMIN') return;
    await signOutGoogleAccount();
    clearCachedDriveAccessToken();
    setFirebaseUser(null);
    setHasDriveToken(false);
    setDriveRealtimeEnabledState(false);
    setDriveFileMeta(null);
    setDriveSyncStatus('IDLE');
    setCloudSummary(null);
    setCloudInstances([]);
    setLatestEncryptedBackupMeta(null);
    setEncryptedBackupList([]);
    notify('Sesión Cerrada', 'Se cerró la sesión de Supabase correctamente.', 'info');
  }, [currentUser?.role, notify]);

  const refreshEncryptedBackups = useCallback(async () => {
    if (!firebaseUser) return;
    try {
      const [latestDoc, list] = await Promise.all([
        fetchLatestEncryptedBackupFromFirestore(firebaseUser, 'latest').catch(() => null),
        listEncryptedBackupsFromFirestore(firebaseUser).catch(() => []),
      ]);
      setLatestEncryptedBackupMeta(latestDoc);
      setEncryptedBackupList(list);
    } catch {
      // silent refresh
    }
  }, [firebaseUser]);

  const syncLatestEncryptedBackupToFirestore = useCallback(
    async (instanceId = 'latest') => {
      if (currentUser?.role !== 'ADMIN') {
        notify('Acceso Restringido', 'Solo el Administrador puede respaldar en Firestore.', 'warning');
        return false;
      }
      if (!firebaseUser) {
        notify('Inicia Sesión con Google', 'Conecta tu cuenta Google para respaldar en Firestore.', 'warning');
        return false;
      }
      setIsFirebaseSyncing(true);
      try {
        const pkg = buildEncryptedPosBackupPackage(state, 2);
        const meta = await syncEncryptedBackupToFirestore(
          firebaseUser,
          pkg,
          instanceId,
          {
            deviceId: 'web-caja-' + (state.settings.cashRegisterNumber || '1'),
            deviceModel: 'SmartPOS286 Web App',
          }
        );
        const latestDoc = await fetchLatestEncryptedBackupFromFirestore(firebaseUser, instanceId);
        setLatestEncryptedBackupMeta(latestDoc);
        const encList = await listEncryptedBackupsFromFirestore(firebaseUser).catch(() => []);
        setEncryptedBackupList(encList);
        notify(
          'Respaldo en Nube Guardado',
          `Respaldo cifrado "${meta.id}" guardado en Supabase (${meta.productsCount} productos, ${meta.salesCount} ventas).`,
          'success'
        );
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Error al guardar en Supabase.';
        notify('Error al Respaldar en Supabase', msg, 'error');
        return false;
      } finally {
        setIsFirebaseSyncing(false);
      }
    },
    [currentUser?.role, firebaseUser, notify, state]
  );

  const restoreLatestEncryptedBackupFromFirestore = useCallback(
    async (backupId = 'latest') => {
      if (currentUser?.role !== 'ADMIN') {
        notify('Acceso Restringido', 'Solo el Administrador puede restaurar desde Firestore.', 'warning');
        return false;
      }
      if (!firebaseUser) {
        notify('Inicia Sesión con Google', 'Conecta tu cuenta Google para acceder a tus respaldos.', 'warning');
        return false;
      }
      setIsFirebaseSyncing(true);
      try {
        const docSnap = await fetchLatestEncryptedBackupFromFirestore(firebaseUser, backupId);
        if (!docSnap || !docSnap.encryptedPayload) {
          notify(
            'Sin Respaldo en la Nube',
            `No se encontró el documento users/${firebaseUser.uid}/encrypted_backups/${backupId} para esta cuenta.`,
            'info'
          );
          return false;
        }

        const pkg = await decryptPayloadToPackage(
          docSnap.encryptedPayload,
          getAccountBackupPassphrase() || undefined
        );
        const restored = restoreEncryptedPosBackupPackage(pkg, state.settings);

        setState((prev) => {
          const usersToKeep = restored.users.length > 0 ? restored.users : prev.users;
          return {
            ...prev,
            ...restored,
            users: usersToKeep,
            currentUserId: prev.currentUserId,
          };
        });

        // Sincronizar en Supabase solo lo faltante sin pisar existencias vivas actuales
        await seedProductsIfMissingInSupabase(firebaseUser.uid, restored.products).catch(() => null);
        await refreshLiveInventoryFromSupabase();
        for (const u of restored.users) {
          await upsertPosUserToSupabase(firebaseUser, u).catch(() => null);
        }
        const existingProf = await fetchCompanyProfileFromSupabase(firebaseUser).catch(() => null);
        if (!existingProf && restored.settings.companyRegistered && restored.settings.storeName.trim()) {
          await upsertCompanyProfileToSupabase(firebaseUser, restored.settings).catch(() => null);
        }

        setLatestEncryptedBackupMeta(docSnap);
        notify(
          'Respaldo Restaurado desde Supabase',
          `Respaldo "${backupId}" sincronizado (${pkg.products.length} productos, ${pkg.sales.length} ventas). Tienda: ${pkg.storeName || state.settings.storeName}`,
          'success'
        );
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Error al descifrar o restaurar respaldo.';
        notify('Error de Restauración', msg, 'error');
        return false;
      } finally {
        setIsFirebaseSyncing(false);
      }
    },
    [currentUser?.role, firebaseUser, notify, refreshLiveInventoryFromSupabase, state.settings]
  );

  const backupToFirebase = useCallback(
    async (instanceId = 'latest', label = 'Instancia Principal') => {
      if (currentUser?.role !== 'ADMIN') {
        notify('Acceso Restringido', 'Solo el Administrador puede respaldar en Firebase.', 'warning');
        return false;
      }
      if (!firebaseUser) {
        notify('Inicia Sesión con Google', 'Conecta primero tu cuenta Google para acceder a Firestore.', 'warning');
        return false;
      }
      setIsFirebaseSyncing(true);
      try {
        // 1. Guardar en la ubicación fija de la cuenta: users/{userId}/encrypted_backups/{instanceId}
        const pkg = buildEncryptedPosBackupPackage(state, 2);
        await syncEncryptedBackupToFirestore(
          firebaseUser,
          pkg,
          instanceId,
          {
            deviceId: 'web-caja-' + (state.settings.cashRegisterNumber || '1'),
            deviceModel: 'SmartPOS286 Web Terminal',
          }
        );
        const latestDoc = await fetchLatestEncryptedBackupFromFirestore(firebaseUser, instanceId);
        setLatestEncryptedBackupMeta(latestDoc);
        const encList = await listEncryptedBackupsFromFirestore(firebaseUser).catch(() => []);
        setEncryptedBackupList(encList);

        // 2. Guardar en workspaces/{userId}/backups/{instanceId} para retrocompatibilidad
        const summary = await syncWorkspaceToFirebase(
          firebaseUser,
          {
            settings: state.settings,
            products: state.products,
            customers: state.customers,
            suppliers: state.suppliers,
            sales: state.sales,
            saleItems: state.saleItems,
            quotes: state.quotes,
            quoteItems: state.quoteItems,
            deliveryNotes: state.deliveryNotes,
            deliveryNoteItems: state.deliveryNoteItems,
            expenses: state.expenses,
            casheaSettlements: state.casheaSettlements,
            posTerminalRecords: state.posTerminalRecords,
            purchaseInvoices: state.purchaseInvoices,
          },
          instanceId,
          label
        ).catch(() => null);
        if (summary) setCloudSummary(summary);
        const list = await listWorkspaceBackupsFromFirebase(firebaseUser).catch(() => []);
        setCloudInstances(list);

        setFirebaseConnected(true);
        setFirebaseStatusText('Sincronizado con Supabase');
        notify(
          'Instancia Guardada en Supabase',
          `Respaldo "${instanceId}" actualizado con éxito en Supabase.`,
          'success'
        );
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Error al guardar en Supabase.';
        notify('Error al Respaldar en Supabase', msg, 'error');
        return false;
      } finally {
        setIsFirebaseSyncing(false);
      }
    },
    [currentUser?.role, firebaseUser, notify, state]
  );

  const restoreFromFirebase = useCallback(
    async (instanceId = 'latest') => {
      if (currentUser?.role !== 'ADMIN') {
        notify('Acceso Restringido', 'Solo el Administrador puede restaurar desde Firebase.', 'warning');
        return false;
      }
      if (!firebaseUser) {
        notify('Inicia Sesión con Google', 'Conecta primero tu cuenta Google para leer tus respaldos.', 'warning');
        return false;
      }
      setIsFirebaseSyncing(true);
      try {
        // Prioridad 1: users/{userId}/encrypted_backups/{instanceId}
        const docSnap = await fetchLatestEncryptedBackupFromFirestore(firebaseUser, instanceId);
        if (docSnap && docSnap.encryptedPayload) {
          const pkg = await decryptPayloadToPackage(
            docSnap.encryptedPayload,
            getAccountBackupPassphrase() || undefined
          );
          const restored = restoreEncryptedPosBackupPackage(pkg, state.settings);
          setState((prev) => {
            const usersToKeep = restored.users.length > 0 ? restored.users : prev.users;
            return {
              ...prev,
              ...restored,
              users: usersToKeep,
              currentUserId: prev.currentUserId,
            };
          });
          await seedProductsIfMissingInSupabase(firebaseUser.uid, restored.products).catch(() => null);
          await refreshLiveInventoryFromSupabase();
          for (const u of restored.users) {
            await upsertPosUserToSupabase(firebaseUser, u).catch(() => null);
          }
          const existingProf = await fetchCompanyProfileFromSupabase(firebaseUser).catch(() => null);
          if (!existingProf && restored.settings.companyRegistered && restored.settings.storeName.trim()) {
            await upsertCompanyProfileToSupabase(firebaseUser, restored.settings).catch(() => null);
          }
          setLatestEncryptedBackupMeta(docSnap);
          notify(
            'Respaldo Restaurado desde Supabase',
            `Respaldo "${docSnap.id}" restaurado (${pkg.products.length} productos, ${pkg.sales.length} ventas).`,
            'success'
          );
          return true;
        }

        // Prioridad 2: workspaces/{userId}/backups/{instanceId} (fallback)
        const restored = await restoreWorkspaceFromFirebase(firebaseUser, instanceId);
        if (!restored) {
          notify('Sin Respaldo en la Nube', 'No se encontró esa instancia guardada para esta cuenta.', 'info');
          return false;
        }
        setState((prev) => ({
          ...prev,
          settings: restored.settings
            ? { ...prev.settings, ...restored.settings, storeLogoDataUrl: prev.settings.storeLogoDataUrl }
            : prev.settings,
          products: restored.products ?? prev.products,
          customers: restored.customers ?? prev.customers,
          suppliers: restored.suppliers ?? prev.suppliers,
          sales: restored.sales ?? prev.sales,
          saleItems: restored.saleItems ?? prev.saleItems,
          quotes: restored.quotes ?? prev.quotes,
          quoteItems: restored.quoteItems ?? prev.quoteItems,
          deliveryNotes: restored.deliveryNotes ?? prev.deliveryNotes,
          deliveryNoteItems: restored.deliveryNoteItems ?? prev.deliveryNoteItems,
          expenses: restored.expenses ?? prev.expenses,
          casheaSettlements: restored.casheaSettlements ?? prev.casheaSettlements,
          posTerminalRecords: restored.posTerminalRecords ?? prev.posTerminalRecords,
          purchaseInvoices: restored.purchaseInvoices ?? prev.purchaseInvoices,
        }));
        if (restored.products && restored.products.length > 0) {
          await seedProductsIfMissingInSupabase(firebaseUser.uid, restored.products).catch(() => null);
          await refreshLiveInventoryFromSupabase();
        }
        const existingProf = await fetchCompanyProfileFromSupabase(firebaseUser).catch(() => null);
        if (!existingProf && restored.settings?.companyRegistered && restored.settings?.storeName?.trim()) {
          await upsertCompanyProfileToSupabase(firebaseUser, restored.settings).catch(() => null);
        }
        notify('Instancia Restaurada', 'Datos del comercio restaurados desde Supabase.', 'success');
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Error al leer respaldo de Supabase.';
        notify('Error al Restaurar desde Supabase', msg, 'error');
        return false;
      } finally {
        setIsFirebaseSyncing(false);
      }
    },
    [currentUser?.role, firebaseUser, notify, refreshLiveInventoryFromSupabase, state.settings]
  );

  const deleteFirebaseInstance = useCallback(
    async (instanceId: string) => {
      if (currentUser?.role !== 'ADMIN' || !firebaseUser) return false;
      setIsFirebaseSyncing(true);
      try {
        await Promise.all([
          deleteWorkspaceBackupFromFirebase(firebaseUser, instanceId).catch(() => null),
          deleteEncryptedBackupFromFirestore(firebaseUser, instanceId).catch(() => null),
        ]);
        const [list, encList] = await Promise.all([
          listWorkspaceBackupsFromFirebase(firebaseUser).catch(() => []),
          listEncryptedBackupsFromFirestore(firebaseUser).catch(() => []),
        ]);
        setCloudInstances(list);
        setEncryptedBackupList(encList);
        if (latestEncryptedBackupMeta?.id === instanceId) {
          setLatestEncryptedBackupMeta(null);
        }
        notify('Instancia Eliminada', `Se eliminó la instancia "${instanceId}" de Supabase.`, 'info');
        return true;
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Error al eliminar la instancia.';
        notify('Error al Eliminar Instancia', msg, 'error');
        return false;
      } finally {
        setIsFirebaseSyncing(false);
      }
    },
    [currentUser?.role, firebaseUser, latestEncryptedBackupMeta?.id, notify]
  );

  // Auto-check BCV rate on open and every 15 minutes (non-blocking offline)
  useEffect(() => {
    const checkBcvSilent = async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        const res = await fetch('/api/bcv-rate');
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; bcvRateUsd?: number };
        if (data.ok && data.bcvRateUsd && data.bcvRateUsd > 0) {
          setState((prev) => ({
            ...prev,
            settings: { ...prev.settings, bcvRate: round2(data.bcvRateUsd!) },
          }));
        }
      } catch {
        // silent offline tolerance
      }
    };
    const initTimer = window.setTimeout(() => void checkBcvSilent(), 2500);
    const interval = window.setInterval(() => void checkBcvSilent(), 15 * 60 * 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, []);

  // Auto-sync encrypted backup to Supabase: 15s initial delay + 20 min interval + 1.5s debounce
  useEffect(() => {
    if (
      !firebaseUser ||
      currentUser?.role !== 'ADMIN' ||
      !isCompanyProfileLoaded ||
      !state.settings.companyRegistered ||
      !state.settings.storeName.trim()
    ) {
      return;
    }
    if (state.products.length === 0 && state.sales.length === 0 && latestEncryptedBackupMeta !== null) {
      return;
    }

    const pushBackupSilent = async () => {
      try {
        if (typeof navigator !== 'undefined' && !navigator.onLine) return;
        const pkg = buildEncryptedPosBackupPackage(state, 2);
        await syncEncryptedBackupToFirestore(firebaseUser, pkg, 'latest', {
          deviceId: getOrCreateLocalDeviceId(),
          deviceModel: getDeviceModelLabel(),
        });
      } catch {
        // silent background sync
      }
    };

    const debounceTimer = window.setTimeout(() => void pushBackupSilent(), 1500);
    const initTimer = window.setTimeout(() => void pushBackupSilent(), 15_000);
    const periodicTimer = window.setInterval(() => void pushBackupSilent(), 20 * 60 * 1000);

    return () => {
      window.clearTimeout(debounceTimer);
      window.clearTimeout(initTimer);
      window.clearInterval(periodicTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    firebaseUser,
    currentUser?.role,
    isCompanyProfileLoaded,
    state.settings.companyRegistered,
    state.settings.storeName,
    state.products.length,
    state.sales.length,
    state.customers.length,
    state.settings.bcvRate,
  ]);

  const saveAccountLicenseAdmin = useCallback(
    async (payload: Omit<AccountLicense, 'id' | 'createdAtMs' | 'updatedAtMs'>) => {
      if (!firebaseUser || !isGlobalAdmin) {
        notify('Sin Permiso', 'Solo el administrador global puede editar licencias cloud.', 'warning');
        return false;
      }
      try {
        await upsertAccountLicenseAsAdmin(firebaseUser.email || '', payload);
        notify('Licencia Guardada', `Licencia para ${payload.email} actualizada en Firestore.`, 'success');
        return true;
      } catch (err) {
        notify('Error Licencia', err instanceof Error ? err.message : 'No se pudo guardar la licencia.', 'error');
        return false;
      }
    },
    [firebaseUser, isGlobalAdmin, notify]
  );

  const deleteAccountLicenseAdmin = useCallback(
    async (licId: string) => {
      if (!firebaseUser || !isGlobalAdmin) return false;
      try {
        await deleteAccountLicenseAsAdmin(licId);
        notify('Licencia Eliminada', 'Registro removido de account_licenses.', 'info');
        return true;
      } catch (err) {
        notify('Error Eliminando', err instanceof Error ? err.message : 'Error al eliminar licencia.', 'error');
        return false;
      }
    },
    [firebaseUser, isGlobalAdmin, notify]
  );

  const unlinkDevice = useCallback(
    async (deviceId: string) => {
      if (!firebaseUser) return false;
      try {
        await removeDeviceRecord(firebaseUser.uid, deviceId);
        notify('Dispositivo Desvinculado', `Terminal ${deviceId} removido.`, 'info');
        return true;
      } catch (err) {
        notify('Error', err instanceof Error ? err.message : 'No se pudo desvincular el dispositivo.', 'error');
        return false;
      }
    },
    [firebaseUser, notify]
  );

  const createOrder = useCallback(
    async (input: {
      origin: OrderOrigin;
      customerName: string;
      customerDocument: string;
      customerPhone: string;
      notes: string;
      items: Array<{
        productId: number;
        productName: string;
        quantity: number;
        priceUsd: number;
        isTaxExempt: boolean;
      }>;
    }) => {
      if (input.items.length === 0) return false;
      const now = Date.now();
      const rate = state.settings.bcvRate > 0 ? state.settings.bcvRate : 1;
      const orderNum = String(orders.length + 1).padStart(4, '0');
      const totalUsd = round2(input.items.reduce((s, it) => s + it.priceUsd * it.quantity, 0));
      const oCloudId = orderDocId(orderNum, now);

      const newOrder: Order = {
        id: nextId(orders),
        cloudId: oCloudId,
        orderNumber: orderNum,
        origin: input.origin,
        status: 'PENDIENTE',
        paymentStatus: 'POR_COBRAR',
        customerName: input.customerName,
        customerDocument: input.customerDocument,
        customerPhone: input.customerPhone,
        notes: input.notes,
        rateBcv: rate,
        totalUsd,
        totalBs: round2(totalUsd * rate),
        cashierName: currentUser?.username || 'Sistema',
        deviceId: getOrCreateLocalDeviceId(),
        createdAtMs: now,
        syncStatus: 'PENDIENTE_DE_NUBE',
      };
      const newItems: OrderItem[] = input.items.map((it, idx) => ({
        id: Date.now() + idx,
        cloudId: `${oCloudId}_${idx}`,
        orderId: newOrder.id,
        orderCloudId: oCloudId,
        productId: it.productId,
        productName: it.productName,
        quantity: it.quantity,
        priceUsd: it.priceUsd,
        isTaxExempt: it.isTaxExempt,
      }));

      setOrders((prev) => [newOrder, ...prev]);
      setOrderItems((prev) => [...prev, ...newItems]);

      if (firebaseUser) {
        try {
          await recordOrderAtomically(firebaseUser.uid, newOrder, newItems, state.products);
          setOrders((prev) =>
            prev.map((o) => (o.id === newOrder.id ? { ...o, syncStatus: 'SINCRONIZADO' } : o))
          );
        } catch (err) {
          // El pedido no se pierde: queda en la cola de este equipo y se reintenta solo.
          const queue = loadPendingCloudOrders(firebaseUser.uid);
          if (!queue.some((q) => q.cloudId === oCloudId)) {
            savePendingCloudOrders(firebaseUser.uid, [
              ...queue,
              { cloudId: oCloudId, order: newOrder, items: newItems },
            ]);
          }
          if (err instanceof MissingCatalogStoreError) {
            notify(
              'Pedido sin tienda',
              'Esta cuenta no tiene tienda creada, así que el pedido no llegó a la nube. Queda guardado en este equipo y se reintenta solo; crea la tienda en SmartList286 para que suba.',
              'warning'
            );
          } else {
            notify(
              'Pedido en cola',
              `No se pudo subir ahora (${
                err instanceof Error ? err.message : 'sin conexión'
              }). Queda en este equipo y se reintenta solo.`,
              'warning'
            );
          }
          return true;
        }
      }
      notify('Pedido Emitido', `Pedido #${newOrder.orderNumber} creado sin descontar stock.`, 'success');
      return true;
    },
    [currentUser?.username, firebaseUser, notify, orders, state.products, state.settings.bcvRate]
  );

  const transitionOrderStatus = useCallback(
    async (
      order: Order,
      patch: { status?: OrderStatus; paymentStatus?: OrderPaymentStatus; notes?: string }
    ) => {
      if (firebaseUser && order.cloudId) {
        try {
          const res = await updateOrderStatusAtomically(firebaseUser.uid, order.cloudId, patch);
          if (!res.ok) {
            notify('Transición Inválida', res.error || 'No se pudo actualizar el pedido.', 'warning');
            return false;
          }
        } catch (err) {
          notify('Error Firestore', err instanceof Error ? err.message : 'No se pudo actualizar el pedido.', 'error');
          return false;
        }
      }
      setOrders((prev) =>
        prev.map((o) =>
          (order.cloudId && o.cloudId === order.cloudId) || o.id === order.id
            ? {
                ...o,
                status: patch.status ?? o.status,
                paymentStatus: patch.paymentStatus ?? o.paymentStatus,
                notes: patch.notes ?? o.notes,
                updatedAtMs: Date.now(),
              }
            : o
        )
      );
      if (patch.status === 'ENTREGADO') {
        playOrderReadyChime();
      }
      notify('Pedido Actualizado', `Pedido #${order.orderNumber} actualizado.`, 'success');
      return true;
    },
    [firebaseUser, notify, playOrderReadyChime]
  );

  const collectOrderIntoPos = useCallback(
    async (order: Order) => {
      // Un pedido ya cobrado no se vuelve a cargar: asi no se cobra dos veces.
      if (order.saleCloudId) {
        notify(
          'Pedido ya cobrado',
          `El pedido #${order.orderNumber} ya tiene factura. Anula esa venta si necesitas corregirlo.`,
          'info'
        );
        return;
      }
      if (order.paymentStatus === 'COBRADO') {
        notify(
          'Pedido ya cobrado',
          `El pedido #${order.orderNumber} figura cobrado en este equipo. Revisa Facturas antes de cobrarlo otra vez.`,
          'warning'
        );
        return;
      }
      if (posCartSourceRef.current && posCartSourceRef.current.kind === 'order' && posCartSourceRef.current.id === order.id) {
        setActiveRouteState('pos');
        notify('Pedido ya en la caja', `El pedido #${order.orderNumber} ya está en el carrito.`, 'info');
        return;
      }
      const items = orderItems.filter(
        (i) => (order.cloudId && i.orderCloudId === order.cloudId) || (order.id > 0 && i.orderId === order.id)
      );
      const cart: CartItem[] = [];
      for (const it of items) {
        const prod =
          state.products.find((p) => p.id === it.productId) ||
          state.products.find((p) => p.name.toLowerCase() === it.productName.toLowerCase());
        if (prod) {
          cart.push({
            product: prod,
            quantity: it.quantity,
            customPriceUsd: Math.abs(it.priceUsd - prod.priceUsd) > 0.009 ? it.priceUsd : undefined,
          });
        }
      }
      if (cart.length === 0) {
        notify('Sin Productos', 'No se encontraron los artículos del pedido en el inventario local.', 'warning');
        return;
      }
      // Se marca como cobrado solo cuando la factura existe (processSale).
      posCartSourceRef.current = { kind: 'order', id: order.id, cloudId: order.cloudId };
      setPosCart(cart);
      setActiveRouteState('pos');
      notify(
        'Pedido Cargado en Caja',
        `Pedido #${order.orderNumber} listo para cobrar. Se marcará cobrado al emitir la factura.`,
        'success'
      );
    },
    [notify, orderItems, state.products]
  );

  const sendAssistantMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      const gate = evaluateAssistantGate({ user: currentUser, license: accountLicense });
      if (!gate.allowed && !gate.useLocalFallback) {
        setAssistantMessages((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: 'user', text, timestamp: Date.now() },
          {
            id: `a-${Date.now() + 1}`,
            role: 'assistant',
            text: gate.reason || 'El asistente Oli no está disponible para tu plan o perfil actual.',
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      const userMsg: AssistantMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text,
        timestamp: Date.now(),
      };
      setAssistantMessages((prev) => [...prev, userMsg]);
      recordAssistantTurnUsage(0);

      const lower = text.toLowerCase();

      // Local fast intents mirroring ConversationalAssistantEngine.kt
      const rateMatch = lower.match(/(?:tasa|bcv|dolar|dólar)\s*(?:a|=|en)?\s*(\d+(?:[.,]\d+)?)/i);
      if (rateMatch && (lower.includes('cambia') || lower.includes('pon') || lower.includes('actualiza'))) {
        const newRate = Number(rateMatch[1].replace(',', '.'));
        if (newRate > 0) {
          setAssistantMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: `Detecté que deseas actualizar la tasa BCV a **Bs. ${newRate.toFixed(2)}**. Confirma para aplicarla en todo el sistema.`,
              timestamp: Date.now(),
              pendingAction: {
                type: 'UPDATE_RATE',
                label: `Aplicar Tasa Bs. ${newRate.toFixed(2)}`,
                payload: { rate: newRate },
              },
            },
          ]);
          return;
        }
      }

      if (lower.includes('stock bajo') || lower.includes('agotad') || lower.includes('faltan')) {
        const summary =
          lowStockProducts.length === 0
            ? '¡Excelente! No tienes productos por debajo de su stock mínimo configurado.'
            : `Tienes **${lowStockProducts.length} producto(s)** con stock crítico:\n` +
              lowStockProducts
                .slice(0, 8)
                .map((p) => `• ${p.name} (Stock actual: ${p.stock} / Mín: ${p.minStockAlertQuantity})`)
                .join('\n');
        setAssistantMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: summary,
            timestamp: Date.now(),
            pendingAction:
              lowStockProducts.length > 0
                ? { type: 'NAVIGATE', label: 'Ir a Inventario', payload: { route: 'inventory' } }
                : undefined,
          },
        ]);
        return;
      }

      // Build rich live business snapshot for server-side Gemini
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const todaySales = state.sales.filter((s) => s.timestamp >= startOfDay.getTime() && s.status !== 'DEVUELTA');
      const todayTotalUsd = round2(todaySales.reduce((acc, s) => acc + s.totalUsd, 0));
      const pendingCreditUsd = round2(
        state.sales
          .filter((s) => s.status !== 'DEVUELTA' && s.paymentCreditUsd > 0 && !s.isCreditPaid)
          .reduce((acc, s) => acc + (s.paymentCreditUsd - s.creditPaidAmountUsd), 0)
      );

      const businessContext = `Comercio: ${state.settings.storeName} (${state.settings.storeRif})
Tasa BCV actual: Bs. ${state.settings.bcvRate.toFixed(2)}
Productos en catálogo: ${state.products.length} (En alerta stock bajo: ${lowStockProducts.length})
Ventas hoy: ${todaySales.length} facturas por $${todayTotalUsd.toFixed(2)} USD (Bs. ${(todayTotalUsd * state.settings.bcvRate).toFixed(2)})
Cuentas por cobrar pendientes: $${pendingCreditUsd.toFixed(2)} USD
Gastos registrados: ${state.expenses.length}
Clientes registrados: ${state.customers.length}
Top productos con menor stock: ${lowStockProducts
        .slice(0, 5)
        .map((p) => `${p.name} (${p.stock})`)
        .join(', ') || 'Ninguno'}`;

      if (gate.useLocalFallback || gate.effectiveMode === 'LOCAL') {
        setAssistantMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: `${gate.reason ? `${gate.reason}\n\n` : ''}**Modo Local Oli:**\n${businessContext}`,
            timestamp: Date.now(),
          },
        ]);
        return;
      }

      setIsAssistantLoading(true);
      try {
        const res = await fetch('/api/gemini/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            history: assistantMessages.slice(-8).map((m) => ({ role: m.role, text: m.text })),
            businessContext,
            allowWebSearch: gate.webSearchAllowed,
          }),
        });

        let data: {
          reply?: string;
          pendingAction?: AssistantAction;
          webSources?: Array<{ title: string; url: string }>;
          error?: string;
        } | null = null;

        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          try {
            data = await res.json();
          } catch {
            data = null;
          }
        }

        if (data?.reply) {
          setAssistantMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: data.reply || '',
              timestamp: Date.now(),
              pendingAction: data.pendingAction,
              webSources: data.webSources,
            },
          ]);
          return;
        }

        // If no structured reply was received from server, generate local analysis
        throw new Error('Sin respuesta estructurada');
      } catch {
        // Resilient fallback logic engine
        let fallbackReply = `He analizado tu solicitud sobre **"${text}"** considerando los datos activos del comercio:\n\n${businessContext}\n\nHoy se registran ${todaySales.length} ventas por $${todayTotalUsd.toFixed(2)} USD y la tasa BCV está en Bs. ${state.settings.bcvRate.toFixed(2)}.`;
        let fallbackAction: AssistantAction | undefined = undefined;

        if (lower.includes('stock') || lower.includes('agotad') || lower.includes('inventario') || lower.includes('faltan')) {
          fallbackReply = `**Análisis de Inventario:**\nTienes ${state.products.length} productos registrados (${lowStockProducts.length} con stock bajo).\n${
            lowStockProducts.slice(0, 5).map((p) => `• ${p.name} (Stock: ${p.stock} / Mín: ${p.minStockAlertQuantity})`).join('\n') || 'Todo el catálogo se encuentra en niveles adecuados.'
          }`;
          fallbackAction = { type: 'NAVIGATE', label: 'Ir a Inventario', payload: { route: 'inventory' } };
        } else if (lower.includes('venta') || lower.includes('factura') || lower.includes('hoy') || lower.includes('cuanto') || lower.includes('cuánto')) {
          fallbackReply = `**Ventas y Facturación de Hoy:**\n• Total facturado: $${todayTotalUsd.toFixed(2)} USD (Bs. ${(todayTotalUsd * state.settings.bcvRate).toFixed(2)})\n• Facturas emitidas: ${todaySales.length}\n• Cuentas por cobrar pendientes: $${pendingCreditUsd.toFixed(2)} USD`;
          fallbackAction = { type: 'NAVIGATE', label: 'Ver Facturas', payload: { route: 'invoices' } };
        } else if (lower.includes('deuda') || lower.includes('cobrar') || lower.includes('credito') || lower.includes('crédito')) {
          fallbackReply = `**Cuentas por Cobrar Pendientes:**\nTotal por cobrar: $${pendingCreditUsd.toFixed(2)} USD (Bs. ${(pendingCreditUsd * state.settings.bcvRate).toFixed(2)}).\nPuedes registrar abonos o revisar vencimientos en el módulo de facturación.`;
          fallbackAction = { type: 'NAVIGATE', label: 'Ver Cuentas por Cobrar', payload: { route: 'invoices' } };
        }

        setAssistantMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: fallbackReply,
            timestamp: Date.now(),
            pendingAction: fallbackAction,
          },
        ]);
      } finally {
        setIsAssistantLoading(false);
      }
    },
    [
      accountLicense,
      assistantMessages,
      currentUser,
      lowStockProducts,
      state.customers.length,
      state.expenses.length,
      state.products.length,
      state.sales,
      state.settings,
    ]
  );

  const executeAssistantAction = useCallback(
    (messageId: string, action: AssistantAction) => {
      if (action.type === 'UPDATE_RATE' && action.payload.rate) {
        updateSettings({ bcvRate: Number(action.payload.rate) });
        notify('Tasa Actualizada', `Tasa BCV establecida en Bs. ${Number(action.payload.rate).toFixed(2)}`, 'success');
      } else if (action.type === 'NAVIGATE' && action.payload.route) {
        setActiveRoute(action.payload.route as AppRoute);
        setIsAssistantOpen(false);
      } else if (action.type === 'ADD_CUSTOMER') {
        const payload = action.payload;
        saveCustomer({
          name: payload.name || 'Nuevo Cliente',
          documentId: payload.documentId || 'V-00000000',
          phone: payload.phone || '',
          address: payload.address || '',
          clientType: (payload.clientType as any) || 'PERSONA_NATURAL',
          isWithholdingAgent: false,
          ivaRetentionPercentage: 75,
          islrRetentionPercentage: 2,
        });
        notify('Cliente Agregado por IA', `Cliente ${payload.name} registrado correctamente.`, 'success');
      } else if (action.type === 'ADD_PRODUCT') {
        const payload = action.payload;
        saveProduct({
          code: payload.code || `P-${Date.now().toString().slice(-4)}`,
          name: payload.name || 'Nuevo Producto',
          category: payload.category || 'General',
          priceUsd: Number(payload.priceUsd) || 1,
          stock: Number(payload.stock) || 0,
          costPriceUsd: Number(payload.costPriceUsd) || 0,
          invoiceNumber: '',
          isTaxExempt: false,
          hasCommission: false,
          commissionPercentage: 0,
          commissionAmountUsd: 0,
          isRecipe: false,
          isCombo: false,
          comboItemsJson: '',
          allowDecimalQuantity: false,
          isPriceModifiable: false,
          wholesalePriceUsd: Number(payload.priceUsd) || 1,
          aisleNumber: '',
          aisleQuantity: 0,
          depotQuantity: 0,
          counterQuantity: 0,
          minStockAlertQuantity: 5,
          isLowStockAlertEnabled: true,
        });
        notify('Producto Agregado por IA', `Producto ${payload.name} añadido al inventario.`, 'success');
      } else if (action.type === 'UPDATE_INVENTORY') {
        const payload = action.payload;
        const q = String(payload.productQuery || '').toLowerCase();
        const found = state.products.find(
          (p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q)
        );
        if (found) {
          saveProduct({
            ...found,
            stock: payload.newStock !== undefined ? Number(payload.newStock) : found.stock,
            priceUsd: payload.newPriceUsd !== undefined ? Number(payload.newPriceUsd) : found.priceUsd,
          });
          notify('Inventario Actualizado por IA', `Se actualizó el producto ${found.name}.`, 'success');
        } else {
          notify('No encontrado', `No se encontró ningún producto que coincida con "${payload.productQuery}".`, 'warning');
        }
      }
      setAssistantMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, pendingAction: undefined } : m))
      );
    },
    [notify, saveCustomer, saveProduct, setActiveRoute, state.products, updateSettings]
  );

  const clearAssistantMessages = useCallback(() => {
    setAssistantMessages([
      {
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        text: 'Conversación reiniciada. ¿En qué te ayudo hoy en tu comercio?',
        timestamp: Date.now(),
      },
    ]);
  }, []);

  const value: PosContextValue = {
    state,
    currentUser,
    allowedRoutes,
    activeRoute,
    setActiveRoute,
    toggleTheme,
    updateSettings,
    isCompanyProfileLoaded,
    registerCompanyProfile,
    refreshLiveInventoryFromSupabase,
    activateLicense,
    syncBcvRateFromApi,
    isSyncingRate,
    login,
    registerFirstAdminUser,
    logout,
    changeCurrentUserPin,
    posCart,
    quoteCart,
    deliveryCart,
    addToCart,
    updateCartQty,
    updateCartCustomPrice,
    removeFromCart,
    clearCart,
    isLicensed,
    todaySalesCount,
    isProductLimitReached,
    isDailyInvoiceLimitReached,
    lowStockProducts,
    outOfStockProducts,
    lastCreatedSale,
    clearLastCreatedSale: () => setLastCreatedSale(null),
    processSale,
    returnSale,
    paySaleCredit,
    updateSaleWithholdingVoucher,
    holdPosCart,
    restoreHeldSale,
    createQuote,
    updateQuoteStatus,
    loadQuoteIntoPosCart,
    processDeliveryNote,
    cancelDeliveryNote,
    loadDeliveryNoteIntoPosCart,
    saveProduct,
    deleteProduct,
    importCsvProducts,
    applyInventoryCategoryUpdates,
    saveCustomer,
    saveSupplier,
    createPurchaseInvoice,
    payPurchaseInvoice,
    updatePurchaseWithholdingVoucher,
    addExpense,
    addCasheaSettlement,
    addPosTerminalRecord,
    saveUser,
    deleteUser,
    exportBackupJson,
    importBackupJson,
    exportEncryptedBackup,
    exportEncryptedBackupBinary,
    importEncryptedBackup,
    exportSqlBackup,
    importSqlBackup,
    wipeAppData,
    firebaseUser,
    isFirebaseAuthReady,
    isFirebaseSyncing,
    firebaseConnected,
    firebaseStatusText,
    cloudSummary,
    cloudInstances,
    hasDriveToken,
    driveRealtimeEnabled,
    setDriveRealtimeEnabled,
    driveSyncStatus,
    driveLastSyncedAt,
    driveFileMeta,
    loginWithGoogleAdmin,
    logoutGoogleAdmin,
    checkFirebaseConnection,
    refreshCloudInstances,
    backupToFirebase,
    restoreFromFirebase,
    deleteFirebaseInstance,
    latestEncryptedBackupMeta,
    encryptedBackupList,
    refreshEncryptedBackups,
    syncLatestEncryptedBackupToFirestore,
    restoreLatestEncryptedBackupFromFirestore,
    syncCajaPosToDriveNow,
    restoreCajaPosFromDrive,
    refreshDriveFileMeta,
    licenseAccessState,
    isVerifyingLicense,
    authGateError,
    signInWithSupabaseLicenseGate,
    signUpWithSupabaseLicenseGate,
    signInWithGoogleLicenseGate,
    signOutGoogleLicenseGate,
    accountLicense,
    isGlobalAdmin,
    adminLicensesList,
    saveAccountLicenseAdmin,
    deleteAccountLicenseAdmin,
    devices,
    unlinkDevice,
    catalogStateIndex,
    orders,
    orderItems,
    createOrder,
    transitionOrderStatus,
    collectOrderIntoPos,
    todayMovementsCount,
    assistantMessages,
    isAssistantLoading,
    sendAssistantMessage,
    executeAssistantAction,
    clearAssistantMessages,
    isAssistantOpen,
    setIsAssistantOpen,
    isLicenseOpen,
    setIsLicenseOpen,
    isAboutOpen,
    setIsAboutOpen,
    isDebtsOpen,
    setIsDebtsOpen,
    isAlertsOpen,
    setIsAlertsOpen,
    isOcrModalOpen,
    setIsOcrModalOpen,
    toasts,
    notify,
    dismissToast,
  };

  return <PosContext.Provider value={value}>{children}</PosContext.Provider>;
};

export function usePos() {
  const ctx = useContext(PosContext);
  if (!ctx) throw new Error('usePos must be used within PosProvider');
  return ctx;
}
