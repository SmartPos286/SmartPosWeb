import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import type { Order, OrderOrigin, OrderStatus } from '../types/models';
import { formatBs, formatDateTimeWithSeconds, formatQty, formatUsd, round2 } from '../utils/currencyMath';

const STATUS_BADGE: Record<OrderStatus, string> = {
  PENDIENTE: 'bg-amber-500/15 text-amber-700 border-amber-500/40 dark:text-amber-300',
  EN_REVISION: 'bg-sky-500/15 text-sky-700 border-sky-500/40 dark:text-sky-300',
  ENTREGADO: 'bg-emerald-500/15 text-emerald-700 border-emerald-500/40 dark:text-emerald-300',
  CANCELADO: 'bg-rose-500/15 text-rose-700 border-rose-500/40 dark:text-rose-300',
};

const STATUS_LABEL: Record<OrderStatus, string> = {
  PENDIENTE: 'Pendiente',
  EN_REVISION: 'En revisión',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
};

// Un pedido solo se cobra cuando ya se entregó. En revisión (y pendiente) no se
// ofrece cobrar: primero se entrega y después se pasa por caja.
function sePuedeCobrar(order: Pick<Order, 'status' | 'paymentStatus'>): boolean {
  return order.status === 'ENTREGADO' && order.paymentStatus === 'POR_COBRAR';
}

const ORIGIN_LABEL: Record<OrderOrigin, string> = {
  CAJA: 'Caja',
  CATALOGO: 'Catálogo',
  MANUAL: 'Manual',
};

export const OrdersScreen: React.FC = () => {
  const {
    state,
    orders,
    orderItems,
    createOrder,
    transitionOrderStatus,
    collectOrderIntoPos,
    notify,
  } = usePos();

  const [statusFilter, setStatusFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [search, setSearch] = useState('');
  const [newModalOpen, setNewModalOpen] = useState(false);

  // New order form
  const [origin, setOrigin] = useState<OrderOrigin>('MANUAL');
  const [customerName, setCustomerName] = useState('');
  const [customerDocument, setCustomerDocument] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [draftItems, setDraftItems] = useState<Array<{ productId: number; quantity: number }>>([]);
  const [prodPickerId, setProdPickerId] = useState<string>('');
  const [prodPickerQty, setProdPickerQty] = useState('1');

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerDocument.toLowerCase().includes(q) ||
        o.notes.toLowerCase().includes(q)
      );
    });
  }, [orders, search, statusFilter]);

  const counts = useMemo(() => {
    return {
      total: orders.length,
      pendiente: orders.filter((o) => o.status === 'PENDIENTE').length,
      revision: orders.filter((o) => o.status === 'EN_REVISION').length,
      entregado: orders.filter((o) => o.status === 'ENTREGADO').length,
      porCobrar: orders.filter((o) => sePuedeCobrar(o)).length,
    };
  }, [orders]);

  const draftTotalUsd = useMemo(() => {
    return round2(
      draftItems.reduce((sum, it) => {
        const p = state.products.find((x) => x.id === it.productId);
        return sum + (p ? p.priceUsd * it.quantity : 0);
      }, 0)
    );
  }, [draftItems, state.products]);

  const handleAddDraftItem = () => {
    const pid = Number(prodPickerId);
    const qty = Number(prodPickerQty);
    if (!pid || !Number.isFinite(qty) || qty <= 0) return;
    setDraftItems((prev) => {
      const idx = prev.findIndex((x) => x.productId === pid);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: round2(next[idx].quantity + qty) };
        return next;
      }
      return [...prev, { productId: pid, quantity: qty }];
    });
    setProdPickerId('');
    setProdPickerQty('1');
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (draftItems.length === 0) {
      notify('Pedido Vacío', 'Agrega al menos un producto al pedido.', 'warning');
      return;
    }
    const items = draftItems
      .map((di) => {
        const p = state.products.find((x) => x.id === di.productId);
        if (!p) return null;
        return {
          productId: p.id,
          productName: p.name,
          quantity: di.quantity,
          priceUsd: p.priceUsd,
          isTaxExempt: p.isTaxExempt,
        };
      })
      .filter(Boolean) as Array<{
      productId: number;
      productName: string;
      quantity: number;
      priceUsd: number;
      isTaxExempt: boolean;
    }>;

    const ok = await createOrder({
      origin,
      customerName: customerName.trim() || 'Consumidor Final',
      customerDocument: customerDocument.trim() || 'V-00000000',
      customerPhone: customerPhone.trim(),
      notes: notes.trim(),
      items,
    });
    if (ok) {
      setNewModalOpen(false);
      setCustomerName('');
      setCustomerDocument('');
      setCustomerPhone('');
      setNotes('');
      setDraftItems([]);
    }
  };

  const getOrderItems = (order: Order) =>
    orderItems.filter(
      (i) => (order.cloudId && i.orderCloudId === order.cloudId) || (order.id > 0 && i.orderId === order.id)
    );

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header & KPIs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold">
            <ClipboardList className="h-5 w-5 text-indigo-600 dark:text-sky-400" />
            <span>Pedidos en Tiempo Real</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sincronización instantánea con Android y catálogo sin descontar stock hasta el cobro en caja
          </p>
        </div>
        <button
          type="button"
          onClick={() => setNewModalOpen(true)}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          Nuevo Pedido
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-300/60 bg-white/90 p-4 dark:border-slate-700 dark:bg-[#1E2D48]">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Pendientes</p>
          <p className="font-mono-num mt-1 text-2xl font-extrabold text-amber-600 dark:text-amber-400">
            {counts.pendiente}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-300/60 bg-white/90 p-4 dark:border-slate-700 dark:bg-[#1E2D48]">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">En Revisión</p>
          <p className="font-mono-num mt-1 text-2xl font-extrabold text-sky-600 dark:text-sky-400">
            {counts.revision}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-300/60 bg-white/90 p-4 dark:border-slate-700 dark:bg-[#1E2D48]">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Listos / Entregados</p>
          <p className="font-mono-num mt-1 text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
            {counts.entregado}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-300/60 bg-white/90 p-4 dark:border-slate-700 dark:bg-[#1E2D48]">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Por Cobrar</p>
          <p className="font-mono-num mt-1 text-2xl font-extrabold text-rose-600 dark:text-rose-400">
            {counts.porCobrar}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-300/60 bg-white/90 p-3 dark:border-slate-700 dark:bg-[#1E2D48]">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar pedido, cliente o CI/RIF..."
            className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2 pl-9 pr-3 text-xs dark:border-slate-600 dark:bg-slate-900"
          />
        </div>
        {(['ALL', 'PENDIENTE', 'EN_REVISION', 'ENTREGADO', 'CANCELADO'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-xl px-3 py-2 text-xs font-bold transition ${
              statusFilter === st
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-300/70 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'
            }`}
          >
            {st === 'ALL' ? `Todos (${counts.total})` : STATUS_LABEL[st]}
          </button>
        ))}
      </div>

      {/* Order Cards */}
      {filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-[#1E2D48]/60 dark:text-slate-400">
          <ShoppingBag className="mx-auto mb-2 h-8 w-8 opacity-40" />
          <p className="font-bold">No hay pedidos que coincidan con el filtro.</p>
          <p className="mt-1">Crea un pedido manual o recíbelos desde SmartList286 / terminales Android.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredOrders.map((order) => {
            const items = getOrderItems(order);
            return (
              <div
                key={order.cloudId || order.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-300/60 bg-white/95 p-4 shadow-sm dark:border-slate-700 dark:bg-[#1E2D48]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num text-sm font-extrabold">#{order.orderNumber}</span>
                        <span className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold ${STATUS_BADGE[order.status]}`}>
                          {STATUS_LABEL[order.status]}
                        </span>
                        <span className="rounded-lg bg-slate-200/80 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                          {ORIGIN_LABEL[order.origin]}
                        </span>
                        <span
                          className={`rounded-lg px-2 py-0.5 text-[10px] font-bold ${
                            order.paymentStatus === 'COBRADO'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {order.paymentStatus === 'COBRADO' ? 'COBRADO' : 'POR COBRAR'}
                        </span>
                        {order.syncStatus === 'PENDIENTE_DE_NUBE' && (
                          <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                            EN COLA
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs font-bold">{order.customerName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {order.customerDocument || 'S/D'} {order.customerPhone ? `• ${order.customerPhone}` : ''} •{' '}
                        {formatDateTimeWithSeconds(order.createdAtMs)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono-num text-base font-extrabold text-indigo-600 dark:text-sky-400">
                        {formatUsd(order.totalUsd)}
                      </p>
                      <p className="font-mono-num text-[11px] text-slate-500 dark:text-slate-300">
                        {formatBs(order.totalBs || order.totalUsd * (order.rateBcv || state.settings.bcvRate))}
                      </p>
                    </div>
                  </div>

                  {items.length > 0 && (
                    <div className="rounded-xl bg-slate-50 p-2.5 text-xs dark:bg-slate-900/50">
                      {items.map((it, idx) => (
                        <div key={it.cloudId || idx} className="flex justify-between py-0.5">
                          <span className="truncate pr-2">
                            {formatQty(it.quantity)}x {it.productName}
                          </span>
                          <span className="font-mono-num shrink-0 font-semibold">
                            {formatUsd(it.priceUsd * it.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {order.notes && (
                    <p className="text-[11px] italic text-slate-500 dark:text-slate-400">Nota: {order.notes}</p>
                  )}
                </div>

                {/* Actions honoring strict Firestore state transitions */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
                  {order.status === 'PENDIENTE' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void transitionOrderStatus(order, { status: 'EN_REVISION' })}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700"
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Pasar a Revisión
                      </button>
                      <button
                        type="button"
                        onClick={() => void transitionOrderStatus(order, { status: 'CANCELADO' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancelar
                      </button>
                    </>
                  )}
                  {order.status === 'EN_REVISION' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void transitionOrderStatus(order, { status: 'ENTREGADO' })}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Marcar Entregado
                      </button>
                      <button
                        type="button"
                        onClick={() => void transitionOrderStatus(order, { status: 'CANCELADO' })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancelar
                      </button>
                    </>
                  )}
                  {sePuedeCobrar(order) && (
                    <button
                      type="button"
                      onClick={() => void collectOrderIntoPos(order)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Cobrar en Caja
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Order Modal */}
      {newModalOpen && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateOrder}
            className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-white text-slate-900 shadow-2xl dark:bg-[#1E2D48] dark:text-slate-100"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-700">
              <h3 className="text-base font-extrabold">Nuevo Pedido (sin descontar stock)</h3>
              <button type="button" onClick={() => setNewModalOpen(false)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-bold">Origen</label>
                  <select
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value as OrderOrigin)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  >
                    <option value="MANUAL">Manual</option>
                    <option value="CAJA">Caja</option>
                    <option value="CATALOGO">Catálogo</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-bold">Teléfono (WhatsApp)</label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="0412-0000000"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold">Cliente *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Nombre del cliente"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold">CI / RIF</label>
                  <input
                    type="text"
                    value={customerDocument}
                    onChange={(e) => setCustomerDocument(e.target.value)}
                    placeholder="V-12345678"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-bold">Agregar Producto</label>
                <div className="flex gap-2">
                  <select
                    value={prodPickerId}
                    onChange={(e) => setProdPickerId(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  >
                    <option value="">Selecciona un producto...</option>
                    {state.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {formatUsd(p.priceUsd)} (Disp: {p.isRecipe ? 'Receta' : p.stock})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={prodPickerQty}
                    onChange={(e) => setProdPickerQty(e.target.value)}
                    className="w-20 rounded-xl border border-slate-300 bg-slate-50 px-2 py-2 font-mono-num dark:border-slate-600 dark:bg-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleAddDraftItem}
                    className="rounded-xl bg-indigo-600 px-3 py-2 font-bold text-white"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {draftItems.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                  {draftItems.map((di) => {
                    const p = state.products.find((x) => x.id === di.productId);
                    if (!p) return null;
                    return (
                      <div key={di.productId} className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold">
                          {formatQty(di.quantity)}x {p.name}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-num font-bold">{formatUsd(p.priceUsd * di.quantity)}</span>
                          <button
                            type="button"
                            onClick={() => setDraftItems((prev) => prev.filter((x) => x.productId !== di.productId))}
                            className="text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  <div className="flex justify-between border-t border-slate-200 pt-2 font-extrabold dark:border-slate-700">
                    <span>Total Pedido</span>
                    <span className="font-mono-num text-indigo-600 dark:text-sky-400">
                      {formatUsd(draftTotalUsd)} ({formatBs(draftTotalUsd * state.settings.bcvRate)})
                    </span>
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block font-bold">Notas / Instrucciones</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder="Ej: Retira por mostrador a las 4pm"
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="rounded-xl px-4 py-2 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                Emitir Pedido
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
