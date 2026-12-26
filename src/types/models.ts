export type MainModuleGroupId = 'VENTAS' | 'ADMINISTRATIVO' | 'INFO_GENERAL' | 'CONFIG';

export type AppRoute =
  | 'home'
  | 'pos'
  | 'orders'
  | 'quotes'
  | 'delivery_notes'
  | 'invoices'
  | 'inventory'
  | 'smartlist'
  | 'withholdings'
  | 'suppliers'
  | 'customers'
  | 'pos_terminals'
  | 'expenses'
  | 'cashea'
  | 'dashboard'
  | 'summary'
  | 'users'
  | 'settings';

export type UserRole = 'ADMIN' | 'ADMINISTRADOR' | 'SUPERVISOR' | 'CASHIER' | 'CAJERO' | 'ORDERS';

export type AssistantLevel = 'NONE' | 'LOCAL' | 'TEXT' | 'LIVE';

export type AssistantMode = 'OFF' | 'LOCAL' | 'TEXT' | 'LIVE';

export type AssistantExhaustedPolicy = 'LOCAL' | 'BLOCK';

export type LicenseStatus = 'ACTIVE' | 'EXPIRED' | 'DISABLED' | 'LIMITED';

export type LicensePlanCode =
  | 'NONE'
  | '1_MONTH'
  | '3_MONTHS'
  | '6_MONTHS'
  | '1_YEAR'
  | '5_YEARS'
  | 'LIFETIME'
  | 'CUSTOM';

export interface ComboComponent {
  productId: number;
  productName: string;
  quantity: number;
}

export interface Product {
  id: number;
  code: string;
  name: string;
  category: string;
  priceUsd: number;
  stock: number;
  costPriceUsd: number;
  invoiceNumber: string;
  isTaxExempt: boolean;
  hasCommission: boolean;
  commissionPercentage: number;
  commissionAmountUsd: number;
  isRecipe: boolean;
  isCombo: boolean;
  comboItemsJson: string;
  allowDecimalQuantity: boolean;
  isPriceModifiable: boolean;
  wholesalePriceUsd: number;
  aisleNumber: string;
  aisleQuantity: number;
  depotQuantity: number;
  counterQuantity: number;
  minStockAlertQuantity: number;
  isLowStockAlertEnabled: boolean;
  cloudId?: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  customPriceUsd?: number;
}

export interface Sale {
  id: number;
  customerName: string;
  customerDocument: string;
  timestamp: number;
  rateBcv: number;
  totalUsd: number;
  totalBs: number;
  paymentCashUsd: number;
  paymentMobileBs: number;
  paymentCardBs: number;
  paymentCreditUsd: number;
  paymentCasheaUsd: number;
  isCreditPaid: boolean;
  creditPaidAmountUsd: number;
  creditDueDate: number;
  creditNotes: string;
  igtfUsd: number;
  igtfBs: number;
  /** Descuento por pagar en divisas (se resta). Distinto del IGTF, que es un impuesto y se suma. */
  divisasDiscountUsd?: number;
  divisasDiscountPct?: number;
  baseTaxableUsd: number;
  baseExemptUsd: number;
  ivaUsd: number;
  discountUsd: number;
  cashierName: string;
  cashRegisterNumber: string;
  totalCommissionUsd: number;
  retencionIvaUsd: number;
  retencionIvaPercentage: number;
  retencionIslrUsd: number;
  retencionIslrPercentage: number;
  withholdingVoucherNumber: string;
  withholdingStatus: 'SIN_RETENCION' | 'PENDIENTE_COMPROBANTE' | 'COMPROBANTE_RECIBIDO';
  status?: 'ACTIVA' | 'DEVUELTA';
  /** Anulada desde la app (pos_sales.anulada). No cuenta dinero. */
  anulada?: boolean;
  returnedAt?: number;
  returnedBy?: string;
  returnReason?: string;
  cloudId?: string;
  deviceId?: string;
  syncStatus?: 'SINCRONIZADO' | 'PENDIENTE_DE_NUBE';
  /** Número de documento fiscal asignado por el contador de la cuenta. */
  fiscalDocNumber?: string;
  fiscalControlNumber?: string;
  fiscalConsultUrl?: string;
  fiscalStatus?: 'PENDIENTE' | 'EMITIDA' | 'FALLIDA';
  fiscalError?: string;
  fiscalPrinterName?: string;
  fiscalAuthorization?: string;
  fiscalSerie?: string;
  fiscalTipoDocumento?: string;
  fiscalIssueDate?: string;
  fiscalIssueTime?: string;
  fiscalControlDate?: string;
  fiscalControlTime?: string;
  fiscalControlRange?: string;
}

export interface SaleItem {
  id: number;
  saleId: number;
  productId: number;
  productName: string;
  quantity: number;
  priceUsd: number;
  costPriceUsd: number;
  isTaxExempt: boolean;
  commissionUsd: number;
}

export interface Customer {
  id: number;
  name: string;
  documentId: string;
  address: string;
  phone: string;
  /** Correo del cliente: la imprenta le manda copia del documento. */
  email?: string;
  clientType: 'PERSONA_NATURAL' | 'PERSONA_JURIDICA' | 'GOBIERNO';
  isWithholdingAgent: boolean;
  ivaRetentionPercentage: number;
  islrRetentionPercentage: number;
  /** ID de la fila en Supabase (pos_customers.id). */
  cloudId?: string;
}

export interface Quote {
  id: number;
  cloudId?: string;
  quoteNumber: string;
  customerName: string;
  customerDocument: string;
  customerPhone: string;
  timestamp: number;
  validityDays: number;
  validUntil: number;
  rateBcv: number;
  baseTaxableUsd: number;
  baseExemptUsd: number;
  ivaUsd: number;
  discountUsd: number;
  totalUsd: number;
  totalBs: number;
  notesOrConditions: string;
  status: 'VIGENTE' | 'ACEPTADO' | 'FACTURADO' | 'ANULADO';
  cashierName: string;
  cashRegisterNumber: string;
}

export interface QuoteItem {
  id: number;
  quoteId: number;
  productId: number;
  productName: string;
  quantity: number;
  priceUsd: number;
  isTaxExempt: boolean;
}

export interface DeliveryNote {
  id: number;
  noteNumber: string;
  customerName: string;
  customerDocument: string;
  recipientName: string;
  reasonOrObservation: string;
  timestamp: number;
  totalEstimatedUsd: number;
  totalEstimatedBs: number;
  rateBcv: number;
  status: 'ENTREGADO' | 'FACTURADO' | 'ANULADO';
  cashierName: string;
  cashRegisterNumber: string;
  displayCurrency: 'USD' | 'BS';
  cloudId?: string;
  syncStatus?: 'SINCRONIZADO' | 'PENDIENTE_DE_NUBE';
}

export interface DeliveryNoteItem {
  id: number;
  deliveryNoteId: number;
  productId: number;
  productName: string;
  quantity: number;
  priceUsd: number;
  costPriceUsd: number;
  isTaxExempt: boolean;
}

export interface HeldSale {
  id: number;
  customerName: string;
  customerDocument: string;
  timestamp: number;
  totalUsd: number;
  note: string;
}

export interface HeldSaleItem {
  id: number;
  heldSaleId: number;
  productId: number;
  productName: string;
  quantity: number;
  priceUsd: number;
}

export interface Supplier {
  id: number;
  cloudId?: string;
  name: string;
  documentId: string;
  phone: string;
  address: string;
}

export interface PurchaseInvoice {
  id: number;
  cloudId?: string;
  /** ID del proveedor en Supabase (pos_suppliers.id), cuando viene de la nube. */
  supplierCloudId?: string;
  supplierId: number;
  invoiceNumber: string;
  timestamp: number;
  totalAmount: number;
  description: string;
  isPaid: boolean;
  paidTimestamp: number;
  dueDate: number;
  paymentNotes: string;
  subtotalUsd: number;
  taxAmountUsd: number;
  retencionIvaUsd: number;
  retencionIvaPercentage: number;
  retencionIslrUsd: number;
  retencionIslrPercentage: number;
  withholdingVoucherNumber: string;
  withholdingStatus: 'NO_APLICA' | 'PENDIENTE_ENTERA' | 'ENTERADO_SENIAT';
}

export interface Expense {
  id: number;
  cloudId?: string;
  category: string;
  invoiceNumber: string;
  amountUsd: number;
  amountBs: number;
  bcvRateUsed: number;
  paymentMethod: string;
  description: string;
  timestamp: number;
  registeredBy: string;
}

export interface CasheaSettlement {
  id: number;
  cloudId?: string;
  settlementDate: number;
  grossAmountUsd: number;
  commissionPercentage: number;
  commissionAmountUsd: number;
  netReceivedUsd: number;
  rateBcv: number;
  notes: string;
  registeredBy: string;
  createdAt: number;
}

export interface PosTerminalRecord {
  id: number;
  cloudId?: string;
  transactionDateTime: string;
  transactionTimestamp: number;
  receiptNumber: string;
  referenceNumber: string;
  approvalNumber: string;
  maskedCardNumber: string;
  operationType: string;
  totalAmount: number;
  currency: 'VES' | 'USD';
  transactionStatus: 'APROBADA' | 'RECHAZADA' | 'ANULADA' | 'PENDIENTE';
  bankOrTerminal: string;
  notes: string;
  rawOcrText: string;
  registeredBy: string;
  createdAt: number;
}

export interface User {
  id: number;
  username: string;
  pin: string;
  role: UserRole;
  avatarUrl: string;
  canEarnCommission: boolean;
  allowedModules: string;
  assistantLevel?: AssistantLevel;
  cloudId?: string;
}

export interface ImprentaDigitalConfig {
  enabled: boolean;
  baseUrl: string;
  usuario: string;
  clave: string;
  serie: string;
  ambiente: 'DEMO' | 'PROD';
  ultimoNumeroEmitido?: string;
  /** Correo del negocio que se usa cuando el cliente no tiene correo. */
  correoRespaldo?: string;
}

export interface StoreSettings {
  themeMode: 'DARK' | 'LIGHT';
  storeName: string;
  storeRif: string;
  storeAddress: string;
  storePhone: string;
  storeLogoDataUrl: string;
  /** Marca de tiempo del logo, para no pisar el de otro dispositivo. */
  storeLogoUpdatedAtMs?: number;
  bcvRate: number;
  cashRegisterNumber: string;
  commissionRegisters: string;
  isMinProfitMarginEnabled: boolean;
  minProfitMarginPercent: number;
  /** Descuento (0-100) que se resta cuando el cliente paga en divisas. El IGTF del 3% va aparte y se suma. */
  divisasDiscountPct?: number;
  isFiscalMode: boolean;
  fiscalPrinterBrand: string;
  printerPaperWidth: '58mm' | '80mm';
  companyRegistered: boolean;
  companyCode: string;
  licenseType: 'FREE_TRIAL' | 'STANDARD' | 'PRO_LIFETIME';
  licenseKey: string;
  maxProductsLimit: number;
  maxDailyInvoicesLimit: number;
  maxTrialDays: number;
  licenseExpiresAt: string;
  licensedClientEmail: string;
  // Android parity license/module fields
  isUnlimitedInventory?: boolean;
  isUnlimitedDailyInvoices?: boolean;
  isFullTimeLicense?: boolean;
  hasUsedTrialCode12345678?: boolean;
  licenseStatus?: LicenseStatus;
  licenseExpiryTimestamp?: number;
  licenseActivatedAt?: number;
  licenseAdminUser?: string;
  licenseGoogleAccount?: string;
  maxDevices?: number;
  ordersEnabled?: boolean;
  ordersLabel?: string;
  ordersRoles?: string;
  catalogEnabled?: boolean;
  catalogLabel?: string;
  catalogRoles?: string;
  assistantMode?: AssistantMode;
  assistantWebSearch?: boolean;
  assistantDailyTurns?: number;
  assistantDailyLiveMinutes?: number;
  assistantTurnsPerMinute?: number;
  assistantRoles?: string;
  assistantWhenExhausted?: AssistantExhaustedPolicy;
  imprentaDigital?: ImprentaDigitalConfig;
}

export type OrderOrigin = 'CAJA' | 'CATALOGO' | 'MANUAL';
export type OrderStatus = 'PENDIENTE' | 'EN_REVISION' | 'ENTREGADO' | 'CANCELADO';
export type OrderPaymentStatus = 'POR_COBRAR' | 'COBRADO';

export interface Order {
  id: number;
  cloudId?: string;
  orderNumber: string;
  origin: OrderOrigin;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  customerName: string;
  customerDocument: string;
  customerPhone: string;
  /** Correo del cliente que llega del formulario de la tienda. */
  customerEmail?: string;
  notes: string;
  /** Descuento aplicado por pagar en divisas, en USD y en porcentaje. */
  discountUsd?: number;
  discountPct?: number;
  rateBcv: number;
  totalUsd: number;
  totalBs: number;
  cashierName: string;
  deviceId?: string;
  createdAtMs: number;
  updatedAtMs?: number;
  readyNotifiedAtMs?: number;
  linkedSaleId?: number;
  /** Factura (venta) que cobro este pedido, guardada en pedidos.factura_id. */
  saleCloudId?: string;
  invoicedAtMs?: number;
  syncStatus?: 'SINCRONIZADO' | 'PENDIENTE_DE_NUBE';
}

export interface OrderItem {
  id: number;
  cloudId?: string;
  orderId: number;
  orderCloudId?: string;
  productId: number;
  productCloudId?: string;
  productName: string;
  quantity: number;
  priceUsd: number;
  isTaxExempt: boolean;
}

export interface AccountLicense {
  id: string;
  email: string;
  ownerUid: string;
  active: boolean;
  status: LicenseStatus;
  planCode: LicensePlanCode;
  planLabel: string;
  durationMonths: number;
  activatedAtMs: number;
  expiryTimestampMs: number;
  unlimitedInventory: boolean;
  customProductLimit: number;
  unlimitedDailyInvoices: boolean;
  customDailyInvoiceLimit: number;
  maxDevices?: number;
  fullTime: boolean;
  notes: string;
  updatedByEmail: string;
  assistantMode: AssistantMode;
  assistantWebSearch: boolean;
  assistantDailyTurns: number;
  assistantDailyLiveMinutes: number;
  assistantTurnsPerMinute: number;
  assistantRoles: string;
  assistantWhenExhausted: AssistantExhaustedPolicy;
  ordersEnabled: boolean;
  ordersLabel: string;
  ordersRoles: string;
  // Optional SmartList286 fields (null/absent = disabled)
  catalogEnabled?: boolean | null;
  catalogLabel?: string | null;
  catalogRoles?: string | null;
  createdAtMs?: number;
  updatedAtMs?: number;
}

export interface CatalogStateEntry {
  /** Publicado */
  p: boolean;
  /** Epoch segundos última actualización */
  f: number;
  /** Orden / secuencia */
  s: number;
}

/**
 * Índice compacto en /users/{uid}/catalog/state — SIN fotos, SIN URLs, SIN base64, SIN precios Bs, SIN stock.
 */
export interface CatalogStateIndex {
  v: number;
  slug: string;
  negocioId: string;
  pub: Record<string, CatalogStateEntry>;
}

export interface DeviceRecord {
  id: string;
  userId: string;
  deviceModel: string;
  googleEmail: string;
  lastActiveAtMs: number;
}

export interface AssistantAction {
  type:
    | 'NAVIGATE'
    | 'UPDATE_RATE'
    | 'ADD_CUSTOMER'
    | 'ADD_PRODUCT'
    | 'UPDATE_INVENTORY'
    | 'CREATE_PRODUCT'
    | 'UPDATE_STOCK'
    | 'CREATE_EXPENSE'
    | 'SHOW_REPORT';
  label: string;
  payload: Record<string, any>;
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  pendingAction?: AssistantAction;
  webSources?: Array<{ title: string; url: string }>;
}

export interface ToastNotification {
  id: string;
  title: string;
  message: string;
  type: 'success' | 'error' | 'info' | 'warning';
}
