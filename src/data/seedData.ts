import type {
  Customer,
  Expense,
  Product,
  StoreSettings,
  Supplier,
  User,
} from '../types/models';

export const DEFAULT_SETTINGS: StoreSettings = {
  themeMode: 'DARK',
  storeName: '',
  storeRif: '',
  storeAddress: '',
  storePhone: '',
  storeLogoDataUrl: '',
  bcvRate: 54.85,
  cashRegisterNumber: '01',
  commissionRegisters: '01',
  isMinProfitMarginEnabled: true,
  minProfitMarginPercent: 30,
  isFiscalMode: false,
  fiscalPrinterBrand: 'Bixolon',
  printerPaperWidth: '80mm',
  companyRegistered: false,
  companyCode: '',
  licenseType: 'FREE_TRIAL',
  licenseKey: '',
  maxProductsLimit: 10,
  maxDailyInvoicesLimit: 5,
  maxTrialDays: 15,
  licenseExpiresAt: '',
  licensedClientEmail: '',
};

export const SEED_USERS: User[] = [];

export const SEED_PRODUCTS: Product[] = [];

export const SEED_CUSTOMERS: Customer[] = [];

export const SEED_SUPPLIERS: Supplier[] = [];

export const SEED_EXPENSES: Expense[] = [];
