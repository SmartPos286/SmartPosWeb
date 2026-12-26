import type { Sale } from '../types/models';

/**
 * Una venta anulada desde la app sigue en el historial (para auditoría), pero
 * no cuenta dinero: no entra en totales, cierre de caja ni cuentas por cobrar.
 * La web no anula ventas; solo respeta la marca que pone la app en pos_sales.anulada.
 */
export function esVentaAnulada(sale: Pick<Sale, 'anulada'>): boolean {
  return sale.anulada === true;
}

/** Venta que sí cuenta: ni devuelta ni anulada. */
export function esVentaActiva(sale: Pick<Sale, 'status' | 'anulada'>): boolean {
  return sale.status !== 'DEVUELTA' && !esVentaAnulada(sale);
}

export function estadoVenta(sale: Pick<Sale, 'status' | 'anulada'>): 'ACTIVA' | 'DEVUELTA' | 'ANULADA' {
  if (esVentaAnulada(sale)) return 'ANULADA';
  return sale.status === 'DEVUELTA' ? 'DEVUELTA' : 'ACTIVA';
}
