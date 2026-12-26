import React, { useEffect, useMemo, useState } from 'react';
import { FileDown, FileText, Loader2, MessageCircle, Paperclip, Printer, Receipt, Share2, X } from 'lucide-react';
import { usePos } from '../context/PosContext';
import type { DeliveryNote, DeliveryNoteItem, Quote, QuoteItem, Sale, SaleItem } from '../types/models';
import { formatBs, formatDateOnly, formatDateTimeWithSeconds, formatQty, formatUsd } from '../utils/currencyMath';
import {
  buildWhatsAppUrlForDeliveryNote,
  buildWhatsAppUrlForQuote,
  buildWhatsAppUrlForSale,
} from '../utils/exports';
import {
  buildTicketFiles,
  canShareFiles,
  downloadTicketFile,
  saleFiscalControlNumber,
  saleFiscalDocNumber,
  shareTicketFiles,
  type TicketFiles,
} from '../utils/ticketImage';
import { esVentaAnulada } from '../utils/salesState';

export type PrintableDocument =
  | { type: 'sale'; sale: Sale; items: SaleItem[] }
  | { type: 'quote'; quote: Quote; items: QuoteItem[] }
  | { type: 'delivery'; note: DeliveryNote; items: DeliveryNoteItem[] };

interface PrintTicketModalProps {
  doc: PrintableDocument | null;
  onClose: () => void;
}

export const PrintTicketModal: React.FC<PrintTicketModalProps> = ({ doc: docSnapshot, onClose }) => {
  const { state, notify } = usePos();

  // La emisión fiscal termina después de abrir el ticket: tomamos la venta viva
  // del estado para que el número de control aparezca sin reabrir el modal.
  const doc = useMemo<PrintableDocument | null>(() => {
    if (!docSnapshot || docSnapshot.type !== 'sale') return docSnapshot;
    const live = state.sales.find((s) => s.id === docSnapshot.sale.id);
    if (!live) return docSnapshot;
    return { type: 'sale', sale: live, items: docSnapshot.items };
  }, [docSnapshot, state.sales]);
  const [paperMode, setPaperMode] = useState<'80mm' | '58mm'>(state.settings.printerPaperWidth);
  const [files, setFiles] = useState<TicketFiles | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState(false);
  const [downloadedName, setDownloadedName] = useState<string | null>(null);

  const customerContact = useMemo(() => {
    if (!doc) return { phone: '', address: '' };
    const name =
      doc.type === 'sale' ? doc.sale.customerName : doc.type === 'quote' ? doc.quote.customerName : doc.note.customerName;
    const found = state.customers.find(
      (c) => c.name.trim().toLowerCase() === (name || '').trim().toLowerCase()
    );
    const phone = doc.type === 'quote' ? doc.quote.customerPhone || found?.phone || '' : found?.phone || '';
    return { phone, address: found?.address || '' };
  }, [doc, state.customers]);

  useEffect(() => {
    if (!doc) {
      setFiles(null);
      return;
    }
    let cancelled = false;
    setFiles(null);
    setBuildError(false);
    setDownloadedName(null);
    setBuilding(true);
    buildTicketFiles({
      settings: state.settings,
      doc,
      customerPhone: customerContact.phone,
      customerAddress: customerContact.address,
    })
      .then((built) => {
        if (!cancelled) setFiles(built);
      })
      .catch(() => {
        if (!cancelled) setBuildError(true);
      })
      .finally(() => {
        if (!cancelled) setBuilding(false);
      });
    return () => {
      cancelled = true;
    };
  }, [doc, state.settings, customerContact.phone, customerContact.address]);

  if (!doc) return null;

  const shareSupported = files ? canShareFiles(files.png) : false;

  const caption = (() => {
    if (doc.type === 'sale') {
      return `Comprobante de venta N° ${doc.sale.id} · ${state.settings.storeName || 'SmartPOS286'}`;
    }
    if (doc.type === 'quote') {
      return `Presupuesto ${doc.quote.quoteNumber} · ${state.settings.storeName || 'SmartPOS286'}`;
    }
    return `Nota de entrega ${doc.note.noteNumber} · ${state.settings.storeName || 'SmartPOS286'}`;
  })();

  const handleSendToWhatsApp = async () => {
    if (!files) return;
    if (shareSupported) {
      const outcome = await shareTicketFiles([files.png], caption);
      if (outcome === 'shared') {
        notify('Ticket enviado', 'El comprobante salió como imagen, no como texto.', 'success');
      } else if (outcome === 'unsupported' || outcome === 'error') {
        downloadTicketFile(files.png);
        setDownloadedName(files.png.name);
        notify('Ticket descargado', 'Tu navegador no adjunta el archivo solo. Adjúntalo en WhatsApp con el clip.', 'warning');
      }
      return;
    }
    downloadTicketFile(files.png);
    setDownloadedName(files.png.name);
    notify('Ticket descargado', 'Adjunta la imagen en WhatsApp con el clip. Va como imagen, no como texto.', 'success');
  };

  const handleDownloadPng = () => {
    if (!files) return;
    downloadTicketFile(files.png);
    setDownloadedName(files.png.name);
    notify('Ticket descargado', `Imagen PNG lista: ${files.png.name}`, 'success');
  };

  const handleDownloadPdf = () => {
    if (!files) return;
    downloadTicketFile(files.pdf);
    setDownloadedName(files.pdf.name);
    notify('PDF descargado', `Ticket en PDF listo: ${files.pdf.name}`, 'success');
  };

  const saleBaseUsd =
    doc.type === 'sale'
      ? doc.items.length > 0
        ? doc.items.filter((it) => !it.isTaxExempt).reduce((acc, it) => acc + (it.priceUsd / 1.16) * it.quantity, 0)
        : doc.sale.baseTaxableUsd
      : 0;
  const saleIvaUsd =
    doc.type === 'sale' ? (doc.items.length > 0 ? saleBaseUsd * 0.16 : doc.sale.ivaUsd) : 0;

  const whatsappUrl =
    doc.type === 'sale'
      ? buildWhatsAppUrlForSale(state.settings, doc.sale, doc.items)
      : doc.type === 'quote'
        ? buildWhatsAppUrlForQuote(state.settings, doc.quote, doc.items)
        : buildWhatsAppUrlForDeliveryNote(state.settings, doc.note, doc.items);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-white text-slate-900 shadow-2xl dark:bg-[#1E2D48] dark:text-slate-100">
        {/* Header */}
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-700">
          <div className="flex items-center gap-2.5">
            <Receipt className="h-5 w-5 text-indigo-600 dark:text-sky-400" />
            <div>
              <h3 className="text-base font-bold">
                {doc.type === 'sale'
                  ? `Comprobante de Venta #${doc.sale.id}`
                  : doc.type === 'quote'
                    ? `Presupuesto ${doc.quote.quoteNumber}`
                    : `Nota de Entrega ${doc.note.noteNumber}`}
              </h3>
              <p className="hidden text-xs text-slate-500 sm:block dark:text-slate-400">Vista previa de impresión térmica y digital</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-slate-300 p-0.5 text-xs dark:border-slate-600">
              {(['58mm', '80mm'] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setPaperMode(w)}
                  className={`rounded-md px-2.5 py-1 font-bold ${
                    paperMode === w
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Receipt Body */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-5 dark:bg-slate-900/60">
          <div
            className={`print-only-container mx-auto rounded-xl border border-slate-300 bg-white p-5 font-mono-num text-xs text-slate-900 shadow-sm ${
              paperMode === '58mm' ? 'max-w-[300px]' : 'max-w-[400px]'
            }`}
          >
            <div className="border-b border-dashed border-slate-300 pb-3 text-center">
              {doc.type === 'sale' && (
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-rose-700">
                  {saleFiscalControlNumber(doc.sale)
                    ? `SENIAT - FACTURA FISCAL (${state.settings.fiscalPrinterBrand || 'FISCAL'})`
                    : 'SOLO USO INTERNO - NO VÁLIDO COMO FACTURA FISCAL'}
                </p>
              )}
              {doc.type === 'delivery' && (
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-sky-800">
                  NOTA DE ENTREGA • NO VÁLIDO PARA CRÉDITO FISCAL
                </p>
              )}
              {doc.type === 'quote' && (
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                  PRESUPUESTO / COTIZACIÓN COMERCIAL
                </p>
              )}
              <p className="text-base font-extrabold">{state.settings.storeName || 'SMARTPOS286'}</p>
              <p>RIF: {state.settings.storeRif || 'J-00000000-0'}</p>
              {state.settings.storeAddress && <p>{state.settings.storeAddress}</p>}
              {state.settings.storePhone && <p>Telf: {state.settings.storePhone}</p>}
            </div>

            {doc.type === 'sale' && (
              <>
                {esVentaAnulada(doc.sale) && (
                  <div className="my-2 rounded-lg border border-rose-400 bg-rose-50 p-2 text-center text-[11px] font-extrabold text-rose-700">
                    <p>ANULADA</p>
                    <p className="font-normal">Anulada desde la caja. No válida para cobro.</p>
                  </div>
                )}
                {doc.sale.status === 'DEVUELTA' && (
                  <div className="my-2 rounded-lg border border-rose-400 bg-rose-50 p-2 text-center text-[11px] font-extrabold text-rose-700">
                    <p>DEVOLUCIÓN EMITIDA</p>
                    {doc.sale.returnReason && <p className="font-normal">Motivo: {doc.sale.returnReason}</p>}
                    {(doc.sale.returnedBy || doc.sale.returnedAt) && (
                      <p className="text-[10px] font-normal">
                        {doc.sale.returnedBy ? `Por: ${doc.sale.returnedBy}` : ''}
                        {doc.sale.returnedAt ? ` • ${formatDateTimeWithSeconds(doc.sale.returnedAt)}` : ''}
                      </p>
                    )}
                  </div>
                )}
                <div className="space-y-0.5 border-b border-dashed border-slate-300 py-2.5">
                  <p>Emisión: {formatDateTimeWithSeconds(doc.sale.timestamp)}</p>
                  {doc.sale.creditDueDate > 0 && <p>Vencimiento: {formatDateOnly(doc.sale.creditDueDate)}</p>}
                  <p className="font-bold">Factura N°: #{doc.sale.id}</p>
                  <p>
                    Caja: {doc.sale.cashRegisterNumber} • Cajero: {doc.sale.cashierName}
                  </p>
                  <p>Cliente: {doc.sale.customerName}</p>
                  <p>CI/RIF: {doc.sale.customerDocument}</p>
                </div>

                <div className="border-b border-dashed border-slate-300 py-2.5">
                  <div className="mb-1 flex justify-between font-bold">
                    <span>Cant / Descripción</span>
                    <span>Total Bs.</span>
                  </div>
                  {doc.items.map((item) => (
                    <div key={item.id} className="flex justify-between gap-2 py-0.5">
                      <span className="truncate">
                        {formatQty(item.quantity)}x {item.productName}
                        {item.isTaxExempt ? ' (E)' : ''}
                      </span>
                      <span className="shrink-0 font-semibold">
                        Bs. {(item.priceUsd * doc.sale.rateBcv * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1 py-2.5 text-right">
                  <p>Tasa BCV: Bs. {doc.sale.rateBcv.toFixed(2)}</p>
                  <p>Base Imponible G (16%): {formatBs(saleBaseUsd * doc.sale.rateBcv)}</p>
                  {doc.sale.discountUsd > 0.001 && (
                    <p className="text-emerald-700">
                      Descuento pre-IVA: -{formatBs(doc.sale.discountUsd * doc.sale.rateBcv)}
                    </p>
                  )}
                  {doc.sale.baseExemptUsd > 0.001 && (
                    <p>Monto Exento (0%): {formatBs(doc.sale.baseExemptUsd * doc.sale.rateBcv)}</p>
                  )}
                  <p>IVA (16%): {formatBs(saleIvaUsd * doc.sale.rateBcv)}</p>
                  {(doc.sale.divisasDiscountUsd ?? 0) > 0.001 && (
                    <p className="text-emerald-700">
                      Descuento pago divisas ({doc.sale.divisasDiscountPct ?? 0}%): -
                      {formatBs((doc.sale.divisasDiscountUsd ?? 0) * doc.sale.rateBcv)}
                    </p>
                  )}
                  {doc.sale.igtfUsd > 0.001 && (
                    <p>IGTF (3% Divisas, impuesto): {formatBs(doc.sale.igtfBs || doc.sale.igtfUsd * doc.sale.rateBcv)}</p>
                  )}
                  <p className="pt-1 text-sm font-extrabold">
                    TOTAL: {formatBs(doc.sale.totalBs || doc.sale.totalUsd * doc.sale.rateBcv)}
                  </p>
                  <p className="text-[11px] text-slate-600">Ref. USD: {formatUsd(doc.sale.totalUsd)}</p>
                  <div className="mt-2 border-t border-dashed border-slate-300 pt-1.5 text-left text-[10px] text-slate-600">
                    <p className="font-bold text-slate-800">Formas de Pago:</p>
                    {doc.sale.paymentCashUsd > 0.001 && <p>• Efectivo USD: {formatUsd(doc.sale.paymentCashUsd)}</p>}
                    {doc.sale.paymentMobileBs > 0.001 && <p>• Pago Móvil: {formatBs(doc.sale.paymentMobileBs)}</p>}
                    {doc.sale.paymentCardBs > 0.001 && <p>• Punto / Tarjeta: {formatBs(doc.sale.paymentCardBs)}</p>}
                    {doc.sale.paymentCasheaUsd > 0.001 && <p>• Cashea: {formatUsd(doc.sale.paymentCasheaUsd)}</p>}
                    {doc.sale.paymentCreditUsd > 0.001 && <p>• Crédito: {formatUsd(doc.sale.paymentCreditUsd)}</p>}
                  </div>
                </div>
              </>
            )}

            {doc.type === 'quote' && (
              <>
                <div className="space-y-0.5 border-b border-dashed border-slate-300 py-2.5">
                  <p className="font-bold">Presupuesto: {doc.quote.quoteNumber}</p>
                  <p>Fecha: {formatDateTimeWithSeconds(doc.quote.timestamp)}</p>
                  <p>Válido hasta: {formatDateOnly(doc.quote.validUntil)}</p>
                  <p>Cliente: {doc.quote.customerName}</p>
                  <p>CI/RIF: {doc.quote.customerDocument}</p>
                </div>
                <div className="border-b border-dashed border-slate-300 py-2.5">
                  {doc.items.map((item) => (
                    <div key={item.id} className="flex justify-between gap-2 py-0.5">
                      <span>
                        {formatQty(item.quantity)}x {item.productName}
                      </span>
                      <span className="font-semibold">{formatUsd(item.priceUsd * item.quantity)}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1 py-2.5 text-right">
                  <p>IVA (16%): {formatUsd(doc.quote.ivaUsd)}</p>
                  <p className="text-sm font-extrabold">TOTAL: {formatUsd(doc.quote.totalUsd)}</p>
                  <p className="text-[11px] text-slate-600">Equiv. Bs.: {formatBs(doc.quote.totalBs)}</p>
                  {doc.quote.notesOrConditions && (
                    <p className="pt-1 text-left text-[11px] text-slate-600">Notas: {doc.quote.notesOrConditions}</p>
                  )}
                </div>
              </>
            )}

            {doc.type === 'delivery' && (
              <>
                <div className="space-y-0.5 border-b border-dashed border-slate-300 py-2.5">
                  <p className="font-bold">Nota N°: {doc.note.noteNumber}</p>
                  <p>Fecha: {formatDateTimeWithSeconds(doc.note.timestamp)}</p>
                  <p>Cliente: {doc.note.customerName}</p>
                  <p>CI/RIF: {doc.note.customerDocument}</p>
                  {doc.note.recipientName && <p>Recibe: {doc.note.recipientName}</p>}
                </div>
                <div className="border-b border-dashed border-slate-300 py-2.5">
                  {doc.items.map((item) => {
                    const useBs = doc.note.displayCurrency === 'BS';
                    const lineVal = item.priceUsd * item.quantity * (useBs ? doc.note.rateBcv : 1);
                    return (
                      <div key={item.id} className="flex justify-between gap-2 py-0.5">
                        <span>
                          {formatQty(item.quantity)}x {item.productName}
                        </span>
                        <span className="font-semibold">{useBs ? formatBs(lineVal) : formatUsd(lineVal)}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="space-y-1 py-2.5 text-right">
                  <p className="text-sm font-extrabold">
                    TOTAL:{' '}
                    {doc.note.displayCurrency === 'BS'
                      ? formatBs(doc.note.totalEstimatedBs)
                      : formatUsd(doc.note.totalEstimatedUsd)}
                  </p>
                  <div className="mt-6 grid grid-cols-2 gap-4 pt-4 text-center text-[10px]">
                    <div className="border-t border-slate-400 pt-1">Entregado Por</div>
                    <div className="border-t border-slate-400 pt-1">Recibido Conforme</div>
                  </div>
                </div>
              </>
            )}

            <p className="mt-2 border-t border-dashed border-slate-300 pt-2 text-center text-[11px] text-slate-500">
              ¡Gracias por su preferencia! • SmartPOS286
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="no-print border-t border-slate-200 px-5 py-3 dark:border-slate-700">
          <p className="mb-2 flex items-center gap-1.5 text-[11px] leading-tight text-slate-500 dark:text-slate-400">
            {building ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Generando la imagen del ticket…
              </>
            ) : buildError ? (
              <>No se pudo generar la imagen en este navegador. Usa Imprimir.</>
            ) : shareSupported ? (
              <>
                <Share2 className="h-3.5 w-3.5 text-emerald-600" />
                Este navegador envía el ticket como imagen directo a WhatsApp.
              </>
            ) : (
              <>
                <Paperclip className="h-3.5 w-3.5 text-amber-600" />
                Este navegador no adjunta archivos solo: el ticket se descarga y lo adjuntas con el clip.
              </>
            )}
          </p>

          {downloadedName && (
            <div className="mb-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
              <p className="font-bold">Ticket descargado: {downloadedName}</p>
              <p className="mt-0.5">
                En WhatsApp toca el clip 📎 y elige ese archivo. Así llega como imagen o PDF, no como texto escrito.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleSendToWhatsApp}
              disabled={!files}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <MessageCircle className="h-4 w-4" />
              WhatsApp con imagen
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={!files}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <FileDown className="h-4 w-4" />
              PNG
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={!files}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <FileText className="h-4 w-4" />
              PDF
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              title="Imprimir"
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-700"
            >
              <Printer className="h-4 w-4" />
            </button>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-semibold text-slate-500 underline hover:text-slate-700 dark:text-slate-400"
            >
              o solo el texto
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
