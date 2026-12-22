/**
 * IDs canonicos de las tablas pos_* de Supabase.
 *
 * Son los mismos que calcula la app Android en SupabasePosMappers.kt
 * (formato `prefijo:clave`). Usarlos igual en la web es lo que hace que un
 * cliente, un proveedor o un presupuesto creado en cualquiera de los dos lados
 * caiga en la MISMA fila de Supabase, en vez de duplicarse.
 *
 * Ojo: no son los mismos que canonicalIds.ts (formato Firestore `prefijo_clave`),
 * que se siguen usando para productos, ventas, notas de entrega, pedidos y usuarios.
 */

function cents(amount: number): number {
  return Math.abs(Math.round((Number.isFinite(amount) ? amount : 0) * 100));
}

/** `p:codigo` o `p:name:nombre` (igual que SupabasePosMappers.productCloudId). */
export function productSupabaseId(code: string, name: string): string {
  const cleanCode = (code || '').trim().toLowerCase();
  if (cleanCode) return `p:${cleanCode}`;
  return `p:name:${(name || '').trim().toLowerCase()}`;
}

/** `c:V-12345678` o `c:name:nombre apellido` si el cliente no tiene documento. */
export function customerSupabaseId(documentId: string, name: string): string {
  const doc = (documentId || '').trim().toUpperCase();
  if (doc) return `c:${doc}`;
  return `c:name:${(name || '').trim().toLowerCase()}`;
}

/** `sup:J-12345678-9` o `sup:name:proveedor` si no tiene documento. */
export function supplierSupabaseId(documentId: string, name: string): string {
  const doc = (documentId || '').trim().toUpperCase();
  if (doc) return `sup:${doc}`;
  return `sup:name:${(name || '').trim().toLowerCase()}`;
}

/** `pi:FC-0001:1766000000000` */
export function purchaseInvoiceSupabaseId(invoiceNumber: string, timestamp: number): string {
  return `pi:${(invoiceNumber || '').trim()}:${Math.floor(Number(timestamp) || 0)}`;
}

/** `q:PRE-00001:1766000000000` */
export function quoteSupabaseId(quoteNumber: string, timestamp: number): string {
  return `q:${(quoteNumber || '').trim()}:${Math.floor(Number(timestamp) || 0)}`;
}

/** `qi:q:PRE-00001:1766000000000:0` */
export function quoteItemSupabaseId(quoteCloudId: string, index: number): string {
  return `qi:${quoteCloudId}:${Math.max(0, Math.floor(Number(index) || 0))}`;
}

/** `e:1766000000000:1550` (centavos del monto en USD) */
export function expenseSupabaseId(timestamp: number, amountUsd: number): string {
  return `e:${Math.floor(Number(timestamp) || 0)}:${cents(amountUsd)}`;
}

/** `cs:1766000000000:12000` (centavos del monto bruto en USD) */
export function casheaSettlementSupabaseId(settlementDate: number, grossAmountUsd: number): string {
  return `cs:${Math.floor(Number(settlementDate) || 0)}:${cents(grossAmountUsd)}`;
}

/** `ptr:1766000000000:123456` */
export function terminalRecordSupabaseId(transactionTimestamp: number, receiptNumber: string): string {
  return `ptr:${Math.floor(Number(transactionTimestamp) || 0)}:${(receiptNumber || '').trim()}`;
}
