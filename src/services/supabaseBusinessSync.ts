/**
 * Sincronizacion de las entidades de negocio que hasta ahora vivian solo en el
 * navegador: clientes, proveedores, facturas de compra, gastos, presupuestos,
 * liquidaciones Cashea y registros de terminal.
 *
 * El telefono ya escribe y lee todas estas tablas (pos_customers, pos_suppliers,
 * pos_purchase_invoices, pos_expenses, pos_quotes, pos_quote_items,
 * pos_cashea_settlements, pos_terminal_records). Este modulo hace lo mismo del
 * lado web, con los mismos ids canonicos (supabaseEntityIds.ts) para que las dos
 * aplicaciones apunten a la misma fila.
 *
 * RLS: todas las tablas exigen que ownerEmail sea el correo de la sesion, asi
 * que cada consulta filtra por el correo del usuario conectado.
 */
import type {
  CasheaSettlement,
  Customer,
  Expense,
  PosTerminalRecord,
  Product,
  PurchaseInvoice,
  Quote,
  QuoteItem,
  Supplier,
} from '../types/models';
import {
  casheaSettlementSupabaseId,
  customerSupabaseId,
  expenseSupabaseId,
  productSupabaseId,
  purchaseInvoiceSupabaseId,
  quoteItemSupabaseId,
  quoteSupabaseId,
  supplierSupabaseId,
  terminalRecordSupabaseId,
} from '../utils/supabaseEntityIds';
import { getSupabaseClient, requireSupabaseClient, type CloudUser } from './supabaseClient';

export interface CloudQuoteItemDoc {
  id: string;
  quoteCloudId: string;
  productCloudId: string;
  productName: string;
  quantity: number;
  priceUsd: number;
  isTaxExempt: boolean;
}

/** Correo y uid del dueno de la sesion. Sin correo no hay RLS que valga. */
async function resolveOwner(user: CloudUser): Promise<{ uid: string; email: string }> {
  let email = (user.email || '').trim().toLowerCase();
  let uid = user.uid;
  if (!email) {
    try {
      const { data } = await requireSupabaseClient().auth.getSession();
      const sessionUser = data.session?.user;
      email = (sessionUser?.email || '').trim().toLowerCase();
      uid = sessionUser?.id || uid;
    } catch {
      // sin sesion no se puede escribir
    }
  }
  if (!email) throw new Error('Sesion sin correo electronico valido.');
  return { uid, email };
}

function num(value: any, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value: any): string {
  return value === null || value === undefined ? '' : String(value);
}

function isoNow(): string {
  return new Date().toISOString();
}

// =========================================================================
// MAPEO FILA -> ENTIDAD LOCAL
// =========================================================================

export function mapRowToCustomer(row: Record<string, any>): Customer {
  return {
    id: 0,
    cloudId: str(row.id),
    name: str(row.name),
    documentId: str(row.documentId),
    address: str(row.address),
    phone: str(row.phone),
    email: str(row.email),
    clientType: (str(row.clientType) || 'PERSONA_NATURAL') as Customer['clientType'],
    isWithholdingAgent: Boolean(row.isWithholdingAgent),
    ivaRetentionPercentage: num(row.ivaRetentionPercentage),
    islrRetentionPercentage: num(row.islrRetentionPercentage),
  };
}

export function mapRowToSupplier(row: Record<string, any>): Supplier {
  return {
    id: 0,
    cloudId: str(row.id),
    name: str(row.name),
    documentId: str(row.documentId),
    phone: str(row.phone),
    address: str(row.address),
  };
}

export function mapRowToPurchaseInvoice(row: Record<string, any>): PurchaseInvoice {
  return {
    id: 0,
    cloudId: str(row.id),
    supplierId: 0,
    supplierCloudId: str(row.supplierId),
    invoiceNumber: str(row.invoiceNumber),
    timestamp: num(row.timestamp),
    totalAmount: num(row.totalAmount),
    description: str(row.description),
    isPaid: Boolean(row.isPaid),
    paidTimestamp: num(row.paidTimestamp),
    dueDate: num(row.dueDate),
    paymentNotes: str(row.paymentNotes),
    subtotalUsd: num(row.subtotalUsd),
    taxAmountUsd: num(row.taxAmountUsd),
    retencionIvaUsd: num(row.retencionIvaUsd),
    retencionIvaPercentage: num(row.retencionIvaPercentage),
    retencionIslrUsd: num(row.retencionIslrUsd),
    retencionIslrPercentage: num(row.retencionIslrPercentage),
    withholdingVoucherNumber: str(row.withholdingVoucherNumber),
    withholdingStatus: (str(row.withholdingStatus) || 'NO_APLICA') as PurchaseInvoice['withholdingStatus'],
  };
}

export function mapRowToExpense(row: Record<string, any>): Expense {
  return {
    id: 0,
    cloudId: str(row.id),
    category: str(row.category),
    invoiceNumber: str(row.invoiceNumber),
    amountUsd: num(row.amountUsd),
    amountBs: num(row.amountBs),
    bcvRateUsed: num(row.bcvRateUsed),
    paymentMethod: str(row.paymentMethod),
    description: str(row.description),
    timestamp: num(row.timestamp),
    registeredBy: str(row.registeredBy),
  };
}

export function mapRowToQuote(row: Record<string, any>): Quote {
  return {
    id: 0,
    cloudId: str(row.id),
    quoteNumber: str(row.quoteNumber),
    customerName: str(row.customerName),
    customerDocument: str(row.customerDocument),
    customerPhone: str(row.customerPhone),
    timestamp: num(row.timestamp),
    validityDays: num(row.validityDays, 7),
    validUntil: num(row.validUntil),
    rateBcv: num(row.rateBcv, 1),
    baseTaxableUsd: num(row.baseTaxableUsd),
    baseExemptUsd: num(row.baseExemptUsd),
    ivaUsd: num(row.ivaUsd),
    discountUsd: num(row.discountUsd),
    totalUsd: num(row.totalUsd),
    totalBs: num(row.totalBs),
    notesOrConditions: str(row.notesOrConditions),
    status: (str(row.status) || 'VIGENTE') as Quote['status'],
    cashierName: str(row.cashierName),
    cashRegisterNumber: str(row.cashRegisterNumber),
  };
}

export function mapRowToQuoteItem(row: Record<string, any>): CloudQuoteItemDoc {
  return {
    id: str(row.id),
    quoteCloudId: str(row.quoteId),
    productCloudId: str(row.productId),
    productName: str(row.productName),
    quantity: num(row.quantity),
    priceUsd: num(row.priceUsd),
    isTaxExempt: Boolean(row.isTaxExempt),
  };
}

export function mapRowToCasheaSettlement(row: Record<string, any>): CasheaSettlement {
  return {
    id: 0,
    cloudId: str(row.id),
    settlementDate: num(row.settlementDate),
    grossAmountUsd: num(row.grossAmountUsd),
    commissionPercentage: num(row.commissionPercentage),
    commissionAmountUsd: num(row.commissionAmountUsd),
    netReceivedUsd: num(row.netReceivedUsd),
    rateBcv: num(row.rateBcv, 1),
    notes: str(row.notes),
    registeredBy: str(row.registeredBy),
    createdAt: num(row.createdAt, Date.now()),
  };
}

export function mapRowToTerminalRecord(row: Record<string, any>): PosTerminalRecord {
  return {
    id: 0,
    cloudId: str(row.id),
    transactionDateTime: str(row.transactionDateTime),
    transactionTimestamp: num(row.transactionTimestamp),
    receiptNumber: str(row.receiptNumber),
    referenceNumber: str(row.referenceNumber),
    approvalNumber: str(row.approvalNumber),
    maskedCardNumber: str(row.maskedCardNumber),
    operationType: str(row.operationType) || 'COMPRA',
    totalAmount: num(row.totalAmount),
    currency: (str(row.currency) || 'VES') as PosTerminalRecord['currency'],
    transactionStatus: (str(row.transactionStatus) || 'APROBADA') as PosTerminalRecord['transactionStatus'],
    bankOrTerminal: str(row.bankOrTerminal),
    notes: str(row.notes),
    rawOcrText: str(row.rawOcrText),
    registeredBy: str(row.registeredBy),
    createdAt: num(row.createdAt, Date.now()),
  };
}

// =========================================================================
// LECTURA
// =========================================================================

async function selectAll<T>(
  user: CloudUser,
  table: string,
  mapper: (row: Record<string, any>) => T,
  orderColumn?: string
): Promise<T[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const email = (user.email || '').trim().toLowerCase();
  if (!email) return [];
  let query = client.from(table).select('*').eq('ownerEmail', email);
  if (orderColumn) query = query.order(orderColumn, { ascending: false });
  const { data, error } = await query;
  if (error || !data) return [];
  return (data as Record<string, any>[]).map(mapper);
}

export function fetchCustomersFromSupabase(user: CloudUser): Promise<Customer[]> {
  return selectAll(user, 'pos_customers', mapRowToCustomer, 'name');
}

export function fetchSuppliersFromSupabase(user: CloudUser): Promise<Supplier[]> {
  return selectAll(user, 'pos_suppliers', mapRowToSupplier, 'name');
}

export function fetchPurchaseInvoicesFromSupabase(user: CloudUser): Promise<PurchaseInvoice[]> {
  return selectAll(user, 'pos_purchase_invoices', mapRowToPurchaseInvoice, 'timestamp');
}

export function fetchExpensesFromSupabase(user: CloudUser): Promise<Expense[]> {
  return selectAll(user, 'pos_expenses', mapRowToExpense, 'timestamp');
}

export function fetchCasheaSettlementsFromSupabase(user: CloudUser): Promise<CasheaSettlement[]> {
  return selectAll(user, 'pos_cashea_settlements', mapRowToCasheaSettlement, 'settlementDate');
}

export function fetchTerminalRecordsFromSupabase(user: CloudUser): Promise<PosTerminalRecord[]> {
  return selectAll(user, 'pos_terminal_records', mapRowToTerminalRecord, 'transactionTimestamp');
}

export async function fetchQuotesFromSupabase(
  user: CloudUser
): Promise<{ quotes: Quote[]; items: CloudQuoteItemDoc[] }> {
  const client = getSupabaseClient();
  if (!client) return { quotes: [], items: [] };
  const email = (user.email || '').trim().toLowerCase();
  if (!email) return { quotes: [], items: [] };
  const [quotesRes, itemsRes] = await Promise.all([
    client.from('pos_quotes').select('*').eq('ownerEmail', email).order('timestamp', { ascending: false }),
    client.from('pos_quote_items').select('*').eq('ownerEmail', email),
  ]);
  return {
    quotes: ((quotesRes.data || []) as Record<string, any>[]).map(mapRowToQuote),
    items: ((itemsRes.data || []) as Record<string, any>[]).map(mapRowToQuoteItem),
  };
}

// =========================================================================
// ESCRITURA
// =========================================================================

export async function upsertCustomerToSupabase(user: CloudUser, customer: Customer): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = customer.cloudId || customerSupabaseId(customer.documentId, customer.name);
  const { error } = await client.from('pos_customers').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      name: customer.name.trim(),
      documentId: customer.documentId.trim(),
      address: customer.address || '',
      phone: customer.phone || '',
      email: customer.email || '',
      clientType: customer.clientType,
      isWithholdingAgent: Boolean(customer.isWithholdingAgent),
      ivaRetentionPercentage: num(customer.ivaRetentionPercentage),
      islrRetentionPercentage: num(customer.islrRetentionPercentage),
      updatedAt: isoNow(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  return id;
}

export async function deleteCustomerFromSupabase(user: CloudUser, cloudId: string): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const { error } = await client
    .from('pos_customers')
    .delete()
    .eq('id', cloudId)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function upsertSupplierToSupabase(user: CloudUser, supplier: Supplier): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = supplier.cloudId || supplierSupabaseId(supplier.documentId, supplier.name);
  const { error } = await client.from('pos_suppliers').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      name: supplier.name.trim(),
      documentId: supplier.documentId.trim(),
      phone: supplier.phone || '',
      address: supplier.address || '',
      updatedAt: isoNow(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  return id;
}

export async function deleteSupplierFromSupabase(user: CloudUser, cloudId: string): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const { error } = await client
    .from('pos_suppliers')
    .delete()
    .eq('id', cloudId)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function upsertPurchaseInvoiceToSupabase(
  user: CloudUser,
  invoice: PurchaseInvoice,
  supplierCloudId: string
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = invoice.cloudId || purchaseInvoiceSupabaseId(invoice.invoiceNumber, invoice.timestamp);
  const { error } = await client.from('pos_purchase_invoices').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      supplierId: supplierCloudId || '',
      invoiceNumber: invoice.invoiceNumber.trim(),
      timestamp: Math.floor(num(invoice.timestamp)),
      totalAmount: num(invoice.totalAmount),
      description: invoice.description || '',
      isPaid: Boolean(invoice.isPaid),
      paidTimestamp: Math.floor(num(invoice.paidTimestamp)),
      dueDate: Math.floor(num(invoice.dueDate)),
      paymentNotes: invoice.paymentNotes || '',
      subtotalUsd: num(invoice.subtotalUsd),
      taxAmountUsd: num(invoice.taxAmountUsd),
      retencionIvaUsd: num(invoice.retencionIvaUsd),
      retencionIvaPercentage: num(invoice.retencionIvaPercentage),
      retencionIslrUsd: num(invoice.retencionIslrUsd),
      retencionIslrPercentage: num(invoice.retencionIslrPercentage),
      withholdingVoucherNumber: invoice.withholdingVoucherNumber || '',
      withholdingStatus: invoice.withholdingStatus,
      updatedAt: isoNow(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  return id;
}

export async function deletePurchaseInvoiceFromSupabase(user: CloudUser, cloudId: string): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const { error } = await client
    .from('pos_purchase_invoices')
    .delete()
    .eq('id', cloudId)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function upsertExpenseToSupabase(user: CloudUser, expense: Expense): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = expense.cloudId || expenseSupabaseId(expense.timestamp, expense.amountUsd);
  const { error } = await client.from('pos_expenses').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      category: expense.category || 'General',
      invoiceNumber: expense.invoiceNumber || '',
      amountUsd: num(expense.amountUsd),
      amountBs: num(expense.amountBs),
      bcvRateUsed: num(expense.bcvRateUsed, 1),
      paymentMethod: expense.paymentMethod || '',
      description: expense.description || '',
      timestamp: Math.floor(num(expense.timestamp)),
      registeredBy: expense.registeredBy || '',
      updatedAt: isoNow(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  return id;
}

export async function deleteExpenseFromSupabase(user: CloudUser, cloudId: string): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const { error } = await client
    .from('pos_expenses')
    .delete()
    .eq('id', cloudId)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function upsertQuoteToSupabase(
  user: CloudUser,
  quote: Quote,
  items: QuoteItem[],
  productCloudIdByLocalId: Map<number, string>
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = quote.cloudId || quoteSupabaseId(quote.quoteNumber, quote.timestamp);
  const { error } = await client.from('pos_quotes').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      quoteNumber: quote.quoteNumber.trim(),
      customerName: quote.customerName || 'Consumidor Final',
      customerDocument: quote.customerDocument || '',
      customerPhone: quote.customerPhone || '',
      timestamp: Math.floor(num(quote.timestamp)),
      validityDays: Math.floor(num(quote.validityDays, 7)),
      validUntil: Math.floor(num(quote.validUntil)),
      rateBcv: num(quote.rateBcv, 1),
      baseTaxableUsd: num(quote.baseTaxableUsd),
      baseExemptUsd: num(quote.baseExemptUsd),
      ivaUsd: num(quote.ivaUsd),
      discountUsd: num(quote.discountUsd),
      totalUsd: num(quote.totalUsd),
      totalBs: num(quote.totalBs),
      notesOrConditions: quote.notesOrConditions || '',
      status: quote.status,
      cashierName: quote.cashierName || '',
      cashRegisterNumber: quote.cashRegisterNumber || '',
      updatedAt: isoNow(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);

  if (items.length > 0) {
    const rows = items.map((item, index) => ({
      id: quoteItemSupabaseId(id, index),
      ownerEmail: owner.email,
      quoteId: id,
      productId: productCloudIdByLocalId.get(item.productId) || '',
      productName: item.productName,
      quantity: Math.max(0, num(item.quantity)),
      priceUsd: Math.max(0, num(item.priceUsd)),
      isTaxExempt: Boolean(item.isTaxExempt),
    }));
    const { error: itemsError } = await client
      .from('pos_quote_items')
      .upsert(rows, { onConflict: 'id' });
    if (itemsError) throw new Error(itemsError.message);
  }

  return id;
}

export async function updateQuoteStatusInSupabase(
  user: CloudUser,
  quote: Quote,
  status: Quote['status']
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = quote.cloudId || quoteSupabaseId(quote.quoteNumber, quote.timestamp);
  const { error } = await client
    .from('pos_quotes')
    .update({ status, updatedAt: isoNow() })
    .eq('id', id)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function deleteQuoteFromSupabase(user: CloudUser, quote: Quote): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id = quote.cloudId || quoteSupabaseId(quote.quoteNumber, quote.timestamp);
  const itemsDelete = await client
    .from('pos_quote_items')
    .delete()
    .eq('quoteId', id)
    .eq('ownerEmail', owner.email);
  if (itemsDelete.error) throw new Error(itemsDelete.error.message);
  const { error } = await client
    .from('pos_quotes')
    .delete()
    .eq('id', id)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function upsertCasheaSettlementToSupabase(
  user: CloudUser,
  settlement: CasheaSettlement
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id =
    settlement.cloudId ||
    casheaSettlementSupabaseId(settlement.settlementDate, settlement.grossAmountUsd);
  const { error } = await client.from('pos_cashea_settlements').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      settlementDate: Math.floor(num(settlement.settlementDate)),
      grossAmountUsd: num(settlement.grossAmountUsd),
      commissionPercentage: num(settlement.commissionPercentage),
      commissionAmountUsd: num(settlement.commissionAmountUsd),
      netReceivedUsd: num(settlement.netReceivedUsd),
      rateBcv: num(settlement.rateBcv, 1),
      notes: settlement.notes || '',
      registeredBy: settlement.registeredBy || '',
      createdAt: new Date(num(settlement.createdAt, Date.now())).toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  return id;
}

export async function deleteCasheaSettlementFromSupabase(
  user: CloudUser,
  settlement: CasheaSettlement
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id =
    settlement.cloudId ||
    casheaSettlementSupabaseId(settlement.settlementDate, settlement.grossAmountUsd);
  const { error } = await client
    .from('pos_cashea_settlements')
    .delete()
    .eq('id', id)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

export async function upsertTerminalRecordToSupabase(
  user: CloudUser,
  record: PosTerminalRecord
): Promise<string> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id =
    record.cloudId ||
    terminalRecordSupabaseId(record.transactionTimestamp, record.receiptNumber);
  const { error } = await client.from('pos_terminal_records').upsert(
    {
      id,
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      transactionDateTime: record.transactionDateTime || '',
      transactionTimestamp: Math.floor(num(record.transactionTimestamp)),
      receiptNumber: record.receiptNumber || '',
      referenceNumber: record.referenceNumber || '',
      approvalNumber: record.approvalNumber || '',
      maskedCardNumber: record.maskedCardNumber || '',
      operationType: record.operationType || 'COMPRA',
      totalAmount: num(record.totalAmount),
      currency: record.currency || 'VES',
      transactionStatus: record.transactionStatus || 'APROBADA',
      bankOrTerminal: record.bankOrTerminal || '',
      notes: record.notes || '',
      rawOcrText: record.rawOcrText || '',
      registeredBy: record.registeredBy || '',
      createdAt: new Date(num(record.createdAt, Date.now())).toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  return id;
}

export async function deleteTerminalRecordFromSupabase(
  user: CloudUser,
  record: PosTerminalRecord
): Promise<void> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  const id =
    record.cloudId || terminalRecordSupabaseId(record.transactionTimestamp, record.receiptNumber);
  const { error } = await client
    .from('pos_terminal_records')
    .delete()
    .eq('id', id)
    .eq('ownerEmail', owner.email);
  if (error) throw new Error(error.message);
}

// =========================================================================
// PRIMERA SUBIDA: lo que la web tenia solo en el navegador
// =========================================================================

/**
 * Sube a Supabase lo que existe en el navegador y todavia no tiene cloudId.
 * Nunca pisa una fila que ya esta en la nube: usa ignoreDuplicates, asi que si
 * el telefono ya subio ese cliente/proveedor/documento, gana el de la nube.
 */
export async function pushLocalBusinessEntitiesToSupabase(
  user: CloudUser,
  data: {
    products: Product[];
    customers: Customer[];
    suppliers: Supplier[];
    purchaseInvoices: PurchaseInvoice[];
    expenses: Expense[];
    quotes: Quote[];
    quoteItems: QuoteItem[];
    casheaSettlements: CasheaSettlement[];
    posTerminalRecords: PosTerminalRecord[];
  }
): Promise<{ pushed: number; failed: number }> {
  const client = requireSupabaseClient();
  const owner = await resolveOwner(user);
  let pushed = 0;
  let failed = 0;

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      pushed += 1;
    } catch {
      failed += 1;
    }
  };

  const pendingCustomers = data.customers.filter((c) => !c.cloudId);
  if (pendingCustomers.length > 0) {
    const rows = pendingCustomers.map((c) => ({
      id: customerSupabaseId(c.documentId, c.name),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      name: c.name.trim(),
      documentId: c.documentId.trim(),
      address: c.address || '',
      phone: c.phone || '',
      email: c.email || '',
      clientType: c.clientType,
      isWithholdingAgent: Boolean(c.isWithholdingAgent),
      ivaRetentionPercentage: num(c.ivaRetentionPercentage),
      islrRetentionPercentage: num(c.islrRetentionPercentage),
      updatedAt: isoNow(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_customers')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });
  }

  const pendingSuppliers = data.suppliers.filter((s) => !s.cloudId);
  if (pendingSuppliers.length > 0) {
    const rows = pendingSuppliers.map((s) => ({
      id: supplierSupabaseId(s.documentId, s.name),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      name: s.name.trim(),
      documentId: s.documentId.trim(),
      phone: s.phone || '',
      address: s.address || '',
      updatedAt: isoNow(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_suppliers')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });
  }

  const supplierCloudIdByLocalId = new Map<number, string>();
  for (const s of data.suppliers) {
    supplierCloudIdByLocalId.set(s.id, s.cloudId || supplierSupabaseId(s.documentId, s.name));
  }
  const pendingInvoices = data.purchaseInvoices.filter((i) => !i.cloudId);
  if (pendingInvoices.length > 0) {
    const rows = pendingInvoices.map((i) => ({
      id: purchaseInvoiceSupabaseId(i.invoiceNumber, i.timestamp),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      supplierId: supplierCloudIdByLocalId.get(i.supplierId) || '',
      invoiceNumber: i.invoiceNumber.trim(),
      timestamp: Math.floor(num(i.timestamp)),
      totalAmount: num(i.totalAmount),
      description: i.description || '',
      isPaid: Boolean(i.isPaid),
      paidTimestamp: Math.floor(num(i.paidTimestamp)),
      dueDate: Math.floor(num(i.dueDate)),
      paymentNotes: i.paymentNotes || '',
      subtotalUsd: num(i.subtotalUsd),
      taxAmountUsd: num(i.taxAmountUsd),
      retencionIvaUsd: num(i.retencionIvaUsd),
      retencionIvaPercentage: num(i.retencionIvaPercentage),
      retencionIslrUsd: num(i.retencionIslrUsd),
      retencionIslrPercentage: num(i.retencionIslrPercentage),
      withholdingVoucherNumber: i.withholdingVoucherNumber || '',
      withholdingStatus: i.withholdingStatus,
      updatedAt: isoNow(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_purchase_invoices')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });
  }

  const pendingExpenses = data.expenses.filter((e) => !e.cloudId);
  if (pendingExpenses.length > 0) {
    const rows = pendingExpenses.map((e) => ({
      id: expenseSupabaseId(e.timestamp, e.amountUsd),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      category: e.category || 'General',
      invoiceNumber: e.invoiceNumber || '',
      amountUsd: num(e.amountUsd),
      amountBs: num(e.amountBs),
      bcvRateUsed: num(e.bcvRateUsed, 1),
      paymentMethod: e.paymentMethod || '',
      description: e.description || '',
      timestamp: Math.floor(num(e.timestamp)),
      registeredBy: e.registeredBy || '',
      updatedAt: isoNow(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_expenses')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });
  }

  const pendingQuotes = data.quotes.filter((q) => !q.cloudId);
  if (pendingQuotes.length > 0) {
    const quoteRows = pendingQuotes.map((q) => ({
      id: quoteSupabaseId(q.quoteNumber, q.timestamp),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      quoteNumber: q.quoteNumber.trim(),
      customerName: q.customerName || 'Consumidor Final',
      customerDocument: q.customerDocument || '',
      customerPhone: q.customerPhone || '',
      timestamp: Math.floor(num(q.timestamp)),
      validityDays: Math.floor(num(q.validityDays, 7)),
      validUntil: Math.floor(num(q.validUntil)),
      rateBcv: num(q.rateBcv, 1),
      baseTaxableUsd: num(q.baseTaxableUsd),
      baseExemptUsd: num(q.baseExemptUsd),
      ivaUsd: num(q.ivaUsd),
      discountUsd: num(q.discountUsd),
      totalUsd: num(q.totalUsd),
      totalBs: num(q.totalBs),
      notesOrConditions: q.notesOrConditions || '',
      status: q.status,
      cashierName: q.cashierName || '',
      cashRegisterNumber: q.cashRegisterNumber || '',
      updatedAt: isoNow(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_quotes')
        .upsert(quoteRows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });

    const productCloudIdByLocalId = new Map<number, string>();
    for (const p of data.products) {
      productCloudIdByLocalId.set(p.id, p.cloudId || productSupabaseId(p.code, p.name));
    }
    const itemRows: Array<Record<string, unknown>> = [];
    for (const q of pendingQuotes) {
      const quoteCloudId = quoteSupabaseId(q.quoteNumber, q.timestamp);
      const items = data.quoteItems.filter((it) => it.quoteId === q.id);
      items.forEach((item, index) => {
        itemRows.push({
          id: quoteItemSupabaseId(quoteCloudId, index),
          ownerEmail: owner.email,
          quoteId: quoteCloudId,
          productId: productCloudIdByLocalId.get(item.productId) || '',
          productName: item.productName,
          quantity: Math.max(0, num(item.quantity)),
          priceUsd: Math.max(0, num(item.priceUsd)),
          isTaxExempt: Boolean(item.isTaxExempt),
        });
      });
    }
    if (itemRows.length > 0) {
      await run(async () => {
        const { error } = await client
          .from('pos_quote_items')
          .upsert(itemRows, { onConflict: 'id', ignoreDuplicates: true });
        if (error) throw new Error(error.message);
      });
    }
  }

  const pendingCashea = data.casheaSettlements.filter((c) => !c.cloudId);
  if (pendingCashea.length > 0) {
    const rows = pendingCashea.map((c) => ({
      id: casheaSettlementSupabaseId(c.settlementDate, c.grossAmountUsd),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      settlementDate: Math.floor(num(c.settlementDate)),
      grossAmountUsd: num(c.grossAmountUsd),
      commissionPercentage: num(c.commissionPercentage),
      commissionAmountUsd: num(c.commissionAmountUsd),
      netReceivedUsd: num(c.netReceivedUsd),
      rateBcv: num(c.rateBcv, 1),
      notes: c.notes || '',
      registeredBy: c.registeredBy || '',
      createdAt: new Date(num(c.createdAt, Date.now())).toISOString(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_cashea_settlements')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });
  }

  const pendingTerminal = data.posTerminalRecords.filter((r) => !r.cloudId);
  if (pendingTerminal.length > 0) {
    const rows = pendingTerminal.map((r) => ({
      id: terminalRecordSupabaseId(r.transactionTimestamp, r.receiptNumber),
      ownerEmail: owner.email,
      ownerUid: owner.uid,
      transactionDateTime: r.transactionDateTime || '',
      transactionTimestamp: Math.floor(num(r.transactionTimestamp)),
      receiptNumber: r.receiptNumber || '',
      referenceNumber: r.referenceNumber || '',
      approvalNumber: r.approvalNumber || '',
      maskedCardNumber: r.maskedCardNumber || '',
      operationType: r.operationType || 'COMPRA',
      totalAmount: num(r.totalAmount),
      currency: r.currency || 'VES',
      transactionStatus: r.transactionStatus || 'APROBADA',
      bankOrTerminal: r.bankOrTerminal || '',
      notes: r.notes || '',
      rawOcrText: r.rawOcrText || '',
      registeredBy: r.registeredBy || '',
      createdAt: new Date(num(r.createdAt, Date.now())).toISOString(),
    }));
    await run(async () => {
      const { error } = await client
        .from('pos_terminal_records')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    });
  }

  return { pushed, failed };
}
