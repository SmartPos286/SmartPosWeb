import { jsPDF } from 'jspdf';
import type { DeliveryNote, DeliveryNoteItem, Quote, QuoteItem, Sale, SaleItem, StoreSettings } from '../types/models';

export type TicketDoc =
  | { type: 'sale'; sale: Sale; items: SaleItem[] }
  | { type: 'quote'; quote: Quote; items: QuoteItem[] }
  | { type: 'delivery'; note: DeliveryNote; items: DeliveryNoteItem[] };

export interface TicketRenderOptions {
  settings: StoreSettings;
  doc: TicketDoc;
  customerPhone?: string;
  customerAddress?: string;
  customerEmail?: string;
}

const BLUE = '#2F7AC1';
const INK = '#111827';
const INK_SOFT = '#1F2937';
const MUTED = '#334155';
const FAINT = '#475569';
const RULE = '#E2E8F0';
const ZEBRA = '#F8FAFC';
const SANS = 'Helvetica, Arial, sans-serif';
const MONO = 'Courier New, monospace';

const WIDTH = 1200;
const PAD = 44;
const RIGHT = WIDTH - PAD;

function money(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function qty(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return n.toFixed(2);
}

/** Número de documento fiscal de la venta. La web no lo asigna hoy: solo existe si la venta lo trae. */
/** Número de control que devolvió la imprenta para esa venta. */
export function saleFiscalControlNumber(sale: Sale): string {
  const raw = (sale as unknown as { fiscalControlNumber?: string }).fiscalControlNumber;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function saleFiscalDocNumber(sale: Sale): string {
  const raw = (sale as unknown as { fiscalDocNumber?: string }).fiscalDocNumber;
  return typeof raw === 'string' ? raw.trim() : '';
}

function pad8(n: number): string {
  return String(Math.trunc(Math.abs(n))).padStart(8, '0');
}

function dateOnly(ts: number): string {
  if (!ts || ts <= 0) return '—';
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

function timeOnly(ts: number): string {
  if (!ts || ts <= 0) return '—';
  const d = new Date(ts);
  const hours = d.getHours();
  const suffix = hours >= 12 ? 'pm' : 'am';
  const h12 = hours % 12 || 12;
  return `${String(h12).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')} ${suffix}`;
}

function setFont(ctx: CanvasRenderingContext2D, size: number, bold = false, family = SANS) {
  ctx.font = `${bold ? 'bold ' : ''}${size}px ${family}`;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) break;
    }
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length === maxLines) {
    let last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth) {
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines.length ? lines : [''];
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  let out = text || '';
  if (ctx.measureText(out).width <= maxWidth) return out;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
  return `${out}…`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

interface HeaderMeta {
  title: string;
  docNumber: string;
  controlNumber: string;
  controlIsFiscal: boolean;
  issueTimestamp: number;
  dueTimestamp: number;
  operationCode: string;
  cashierName: string;
}

async function drawHeader(
  ctx: CanvasRenderingContext2D,
  settings: StoreSettings,
  meta: HeaderMeta,
  logo: HTMLImageElement | null
): Promise<number> {
  const top = 38;
  const logoW = 240;
  const logoH = 128;

  if (logo) {
    const scale = Math.min(logoW / logo.width, logoH / logo.height);
    const dw = Math.max(1, logo.width * scale);
    const dh = Math.max(1, logo.height * scale);
    ctx.drawImage(logo, PAD + (logoW - dw) / 2, top + (logoH - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#EBF3FB';
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(PAD, top, logoW, logoH, 12);
    ctx.fill();
    ctx.stroke();

    const label = (settings.storeName || 'MI COMERCIO').trim();
    const initials = label
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || 'MC';

    setFont(ctx, 42, true);
    ctx.fillStyle = '#1D5B99';
    ctx.textAlign = 'center';
    ctx.fillText(initials, PAD + logoW / 2, top + logoH / 2 + 12);
    setFont(ctx, 13, false);
    ctx.fillStyle = FAINT;
    ctx.fillText(truncate(ctx, label, logoW - 20), PAD + logoW / 2, top + logoH / 2 + 38);
  }

  const centerX = PAD + logoW + 28;
  const centerMaxW = 468;
  let cy = top + 24;

  ctx.textAlign = 'left';
  setFont(ctx, 23, true);
  ctx.fillStyle = INK;
  for (const line of wrapLines(ctx, settings.storeName || 'MI COMERCIO', centerMaxW, 2)) {
    ctx.fillText(line, centerX, cy);
    cy += 27;
  }

  setFont(ctx, 18, true);
  ctx.fillText(settings.storeRif || 'J-00000000-0', centerX, cy);
  cy += 24;

  setFont(ctx, 15.5, false);
  ctx.fillStyle = INK_SOFT;
  const address = `Domicilio Fiscal: ${settings.storeAddress || 'No registrado'}`;
  for (const line of wrapLines(ctx, address, centerMaxW, 2)) {
    ctx.fillText(line, centerX, cy);
    cy += 21;
  }
  if (settings.storePhone) {
    ctx.fillText(`Telf: ${settings.storePhone}`, centerX, cy);
    cy += 21;
  }
  const opLine = `Cod. Operación: ${meta.operationCode || '01'}${meta.cashierName ? ` • Cajero: ${meta.cashierName}` : ''}`;
  ctx.fillText(truncate(ctx, opLine, centerMaxW), centerX, cy);
  cy += 10;

  const metaX = 824;
  let ry = top + 24;

  ctx.textAlign = 'left';
  setFont(ctx, 22, true);
  ctx.fillStyle = INK;
  ctx.fillText(meta.title, metaX, ry);
  ry += 26;

  const pair = (label: string, value: string, opts?: { bold?: boolean; color?: string; size?: number }) => {
    setFont(ctx, opts?.size ?? 15.5, true);
    ctx.fillStyle = INK;
    const labelText = `${label} `;
    ctx.fillText(labelText, metaX, ry);
    const labelW = ctx.measureText(labelText).width;
    setFont(ctx, opts?.size ?? 15.5, Boolean(opts?.bold));
    ctx.fillStyle = opts?.color ?? INK;
    ctx.fillText(truncate(ctx, value, RIGHT - metaX - labelW), metaX + labelW, ry);
    ry += 21;
  };

  pair('N° de Documento:', meta.docNumber, { bold: true });
  pair('Fecha de Emisión:', dateOnly(meta.issueTimestamp));
  pair('Hora de Emisión:', timeOnly(meta.issueTimestamp));
  pair('Fecha de Vencimiento:', dateOnly(meta.dueTimestamp));
  pair('N° de Control:', meta.controlNumber, {
    bold: true,
    color: '#DC2626',
    size: meta.controlIsFiscal ? 17 : 15,
  });
  pair('Fecha de Asignación:', dateOnly(meta.issueTimestamp));

  return Math.max(top + logoH, cy, ry) + 20;
}

function drawReceptor(
  ctx: CanvasRenderingContext2D,
  top: number,
  fields: { name: string; document: string; address: string; phone: string; email: string; condition: string }
): number {
  const leftX = PAD + 14;
  const rightX = 635;
  const leftMaxW = rightX - 24 - leftX;
  const rightMaxW = RIGHT - 14 - rightX;

  setFont(ctx, 15, false);
  const addrPrefix = 'Dirección: ';
  setFont(ctx, 15, true);
  const addrPrefixW = ctx.measureText(addrPrefix).width;
  setFont(ctx, 15, false);
  const addrLines = wrapLines(ctx, fields.address || 'No especificada', leftMaxW - addrPrefixW, 2);
  const boxHeight = 112 + (addrLines.length - 1) * 20;

  ctx.strokeStyle = MUTED;
  ctx.lineWidth = 1.8;
  ctx.strokeRect(PAD, top, RIGHT - PAD, boxHeight);

  setFont(ctx, 15.5, true);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  const titleText = 'Datos de Receptor:';
  ctx.fillText(titleText, leftX, top + 24);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftX, top + 28);
  ctx.lineTo(leftX + ctx.measureText(titleText).width, top + 28);
  ctx.stroke();

  const field = (x: number, y: number, maxW: number, label: string, value: string) => {
    setFont(ctx, 15, true);
    ctx.fillStyle = INK;
    const lbl = `${label} `;
    ctx.fillText(lbl, x, y);
    const lw = ctx.measureText(lbl).width;
    setFont(ctx, 15, false);
    ctx.fillStyle = INK_SOFT;
    ctx.fillText(truncate(ctx, value || '—', Math.max(40, maxW - lw)), x + lw, y);
  };

  let ly = top + 50;
  field(leftX, ly, leftMaxW, 'Razón Social:', fields.name || 'Consumidor Final');
  ly += 22;

  setFont(ctx, 15, true);
  ctx.fillStyle = INK;
  ctx.fillText(addrPrefix, leftX, ly);
  setFont(ctx, 15, false);
  ctx.fillStyle = INK_SOFT;
  addrLines.forEach((line, idx) => ctx.fillText(line, leftX + addrPrefixW, ly + idx * 20));
  ly += 22 + (addrLines.length - 1) * 20;
  field(leftX, ly, leftMaxW, 'Condición de Pago:', fields.condition);

  let ry = top + 50;
  field(rightX, ry, rightMaxW, 'RIF:', fields.document || 'V-00000000');
  ry += 22;
  field(rightX, ry, rightMaxW, 'Correo:', fields.email);
  ry += 22;
  field(rightX, ry, rightMaxW, 'Teléfono:', fields.phone);

  return top + boxHeight + 18;
}

function drawTableHeader(
  ctx: CanvasRenderingContext2D,
  top: number,
  columns: Array<{ label: string; sub?: string; x: number; align: CanvasTextAlign }>
): number {
  const headerH = 54;
  ctx.fillStyle = BLUE;
  ctx.fillRect(PAD, top, RIGHT - PAD, headerH);
  setFont(ctx, 14.5, true);
  ctx.fillStyle = '#FFFFFF';
  for (const col of columns) {
    ctx.textAlign = col.align;
    if (col.sub) {
      ctx.fillText(col.label, col.x, top + 24);
      ctx.fillText(col.sub, col.x, top + 43);
    } else {
      ctx.fillText(col.label, col.x, top + 33);
    }
  }
  ctx.textAlign = 'left';
  return top + headerH + 4;
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  settings: StoreSettings,
  top: number,
  rate: number,
  issueTimestamp: number,
  headline: string,
  legalText: string
): number {
  let y = top + 22;

  setFont(ctx, 14.5, false);
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.fillText(`Tasa de Cambio B.C.V. a la fecha de Emisión Bs. ${(Number.isFinite(rate) ? rate : 0).toFixed(4)}`, PAD, y);
  y += 24;

  setFont(ctx, 12.8, false);
  ctx.fillStyle = MUTED;
  const maxW = RIGHT - PAD;
  for (const line of wrapLines(ctx, legalText, maxW, 4)) {
    ctx.fillText(line, PAD, y);
    y += 18;
  }

  y += 8;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(PAD, y);
  ctx.lineTo(RIGHT, y);
  ctx.stroke();
  y += 22;

  setFont(ctx, 12.5, true);
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.fillText(headline, (PAD + RIGHT) / 2, y);
  y += 19;

  setFont(ctx, 11.8, false);
  ctx.fillStyle = FAINT;
  const companyLine = [
    settings.storeName || 'MI COMERCIO',
    `RIF: ${settings.storeRif || 'J-00000000-0'}`,
    settings.storeAddress,
    settings.storePhone ? `Telf: ${settings.storePhone}` : '',
    `Generado el ${dateOnly(issueTimestamp)} ${timeOnly(issueTimestamp)}`,
  ]
    .filter(Boolean)
    .join(' • ');
  for (const line of wrapLines(ctx, companyLine, maxW, 2)) {
    ctx.fillText(line, (PAD + RIGHT) / 2, y);
    y += 16;
  }

  return y + 18;
}

const LEGAL_TEXT =
  'Este documento se expresa en Bolívares con su equivalente en Dólares Americanos al tipo de cambio corriente del mercado a la fecha de su emisión, según lo establecido en el artículo 13 numeral 14 de la Providencia Administrativa SNAT/2024/000071 en concordancia con el artículo 128 de la Ley del Banco Central de Venezuela (BCV), artículo 25 de la Ley que establece el Impuesto al Valor Agregado (IVA) y 38 del Reglamento General de la Ley que establece el Impuesto al Valor Agregado (RLIVA).';

async function renderSale(
  ctx: CanvasRenderingContext2D,
  settings: StoreSettings,
  sale: Sale,
  items: SaleItem[],
  logo: HTMLImageElement | null,
  contact: { phone?: string; address?: string; email?: string }
): Promise<number> {
  const rate = sale.rateBcv > 0.001 ? sale.rateBcv : 1;
  const fiscalControl = saleFiscalControlNumber(sale);
  const fiscalDoc = saleFiscalDocNumber(sale);
  // Solo es factura fiscal cuando la imprenta devolvio el numero de control:
  // un numero de documento asignado sin emision confirmada sigue siendo interno.
  const fiscal = fiscalControl.length > 0;

  let y = await drawHeader(
    ctx,
    settings,
    {
      title: 'FACTURA',
      docNumber: pad8(sale.id),
      controlNumber: fiscalControl || 'No Fiscal',
      controlIsFiscal: fiscal,
      issueTimestamp: sale.timestamp,
      dueTimestamp: sale.creditDueDate > 0 ? sale.creditDueDate : sale.timestamp,
      operationCode: sale.cashRegisterNumber || settings.cashRegisterNumber || '01',
      cashierName: sale.cashierName || '',
    },
    logo
  );

  y = drawReceptor(ctx, y, {
    name: sale.customerName || 'Consumidor Final',
    document: sale.customerDocument || 'V-00000000',
    address: contact.address || '',
    phone: contact.phone || '',
    email: contact.email || '',
    condition: sale.paymentCreditUsd > 0.001 ? (sale.isCreditPaid ? 'Crédito (Pagado)' : 'Crédito') : 'Inmediato',
  });

  const colCodeX = PAD + 10;
  const colDescX = 128;
  const colQtyCenter = 420;
  const colUnitRight = 574;
  const colRecargoRight = 670;
  const colSubRight = 798;
  const colDiscRight = 910;
  const colIvaCenter = 955;
  const colTotalRight = RIGHT - 10;

  y = drawTableHeader(ctx, y, [
    { label: 'Código', x: colCodeX, align: 'left' },
    { label: 'Descripción', x: colDescX, align: 'left' },
    { label: 'Cant.', x: colQtyCenter, align: 'center' },
    { label: 'Precio', sub: 'Unitario', x: colUnitRight, align: 'right' },
    { label: 'Recargo', x: colRecargoRight, align: 'right' },
    { label: 'SubTotal', sub: 'Item', x: colSubRight, align: 'right' },
    { label: 'Descuento', x: colDiscRight, align: 'right' },
    { label: 'Alícuota', sub: 'IVA', x: colIvaCenter, align: 'center' },
    { label: 'Total', sub: 'Item', x: colTotalRight, align: 'right' },
  ]);

  const subtotalsNoTaxUsd = items.map((it) => (it.isTaxExempt ? it.priceUsd : it.priceUsd / 1.16) * it.quantity);
  const grossNoTaxUsd = subtotalsNoTaxUsd.reduce((acc, v) => acc + v, 0);
  const discountUsd = Math.max(0, sale.discountUsd || 0);

  setFont(ctx, 13.8, false);
  items.forEach((item, idx) => {
    const unitNoTaxUsd = item.isTaxExempt ? item.priceUsd : item.priceUsd / 1.16;
    const unitNoTaxBs = unitNoTaxUsd * rate;
    const subtotalItemBs = subtotalsNoTaxUsd[idx] * rate;
    const itemDiscBs =
      grossNoTaxUsd > 0.0001 && discountUsd > 0.0001 ? discountUsd * (subtotalsNoTaxUsd[idx] / grossNoTaxUsd) * rate : 0;
    const totalItemBs = Math.max(0, subtotalItemBs - itemDiscBs);

    setFont(ctx, 13.8, false);
    const descLines = wrapLines(ctx, item.productName, 250, 2);
    const rowH = Math.max(48, descLines.length * 19 + 26);

    if (idx % 2 === 1) {
      ctx.fillStyle = ZEBRA;
      ctx.fillRect(PAD, y, RIGHT - PAD, rowH);
    }

    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(item.productId > 0 ? String(item.productId) : String(idx + 1), colCodeX, y + 25);
    descLines.forEach((line, li) => ctx.fillText(line, colDescX, y + 25 + li * 19));

    ctx.textAlign = 'center';
    ctx.fillText(qty(item.quantity), colQtyCenter, y + 25);

    ctx.textAlign = 'right';
    ctx.fillText(`Bs. ${money(unitNoTaxBs)}`, colUnitRight, y + 25);
    ctx.fillText('Bs. 0.00', colRecargoRight, y + 25);
    ctx.fillText(`Bs. ${money(subtotalItemBs)}`, colSubRight, y + 25);
    ctx.fillText(`Bs. ${money(itemDiscBs)}`, colDiscRight, y + 25);

    ctx.textAlign = 'center';
    ctx.fillText(item.isTaxExempt ? '(E)' : '(G)', colIvaCenter, y + 25);

    ctx.textAlign = 'right';
    ctx.fillText(`Bs. ${money(totalItemBs)}`, colTotalRight, y + 25);

    y += rowH;
    ctx.strokeStyle = RULE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(RIGHT, y);
    ctx.stroke();
  });

  const bottomStart = y + 34;

  // Left: payment methods
  let ly = bottomStart + 8;
  const leftBlockEnd = 436;
  const payments: Array<{ label: string; amount: number; currency: string }> = [];
  if (sale.paymentCashUsd > 0.001) payments.push({ label: 'Efectivo Divisa', amount: sale.paymentCashUsd, currency: 'USD' });
  if (sale.paymentMobileBs > 0.001) payments.push({ label: 'Pago Movil', amount: sale.paymentMobileBs, currency: 'VES' });
  if (sale.paymentCardBs > 0.001)
    payments.push({ label: 'Tarjeta de Credito / Debito', amount: sale.paymentCardBs, currency: 'VES' });
  if (sale.paymentCasheaUsd > 0.001) payments.push({ label: 'Cashea', amount: sale.paymentCasheaUsd, currency: 'USD' });
  if (sale.paymentCreditUsd > 0.001)
    payments.push({
      label: sale.isCreditPaid ? 'Crédito (Pagado)' : 'Crédito',
      amount: sale.paymentCreditUsd,
      currency: 'USD',
    });
  const totalBs = sale.totalBs > 0.001 ? sale.totalBs : sale.totalUsd * rate;
  if (payments.length === 0) payments.push({ label: 'Contado', amount: totalBs, currency: 'VES' });

  ctx.textAlign = 'left';
  setFont(ctx, 15.5, true);
  ctx.fillStyle = INK;
  ctx.fillText('Formas de Pago:', PAD, ly);
  ctx.strokeStyle = BLUE;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(PAD, ly + 8);
  ctx.lineTo(leftBlockEnd, ly + 8);
  ctx.stroke();
  ly += 30;

  payments.forEach((p, idx) => {
    const drawPair = (label: string, value: string) => {
      setFont(ctx, 14, true);
      ctx.fillStyle = INK;
      ctx.fillText(label, PAD, ly);
      const lw = ctx.measureText(label).width;
      setFont(ctx, 14, false);
      ctx.fillText(truncate(ctx, value, leftBlockEnd - PAD - lw), PAD + lw, ly);
      ly += 19;
    };
    drawPair('Descripción: ', p.label);
    drawPair('Monto: ', money(p.amount));
    drawPair('Moneda: ', p.currency);
    ly += 5;
    if (idx < payments.length - 1) {
      ctx.strokeStyle = RULE;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD, ly - 10);
      ctx.lineTo(leftBlockEnd, ly - 10);
      ctx.stroke();
    }
  });

  if (sale.igtfUsd > 0.001 || sale.igtfBs > 0.001) {
    setFont(ctx, 13, true);
    ctx.fillStyle = MUTED;
    ctx.fillText(`IGTF (3% Divisas): USD ${money(sale.igtfUsd)} (Bs. ${money(sale.igtfBs || sale.igtfUsd * rate)})`, PAD, ly);
    ly += 19;
  }
  if (sale.retencionIvaUsd > 0.001) {
    setFont(ctx, 13, false);
    ctx.fillStyle = MUTED;
    ctx.fillText(`Ret. IVA (${money(sale.retencionIvaPercentage)}%): USD ${money(sale.retencionIvaUsd)}`, PAD, ly);
    ly += 18;
  }
  if (sale.retencionIslrUsd > 0.001) {
    setFont(ctx, 13, false);
    ctx.fillStyle = MUTED;
    ctx.fillText(`Ret. ISLR (${money(sale.retencionIslrPercentage)}%): USD ${money(sale.retencionIslrUsd)}`, PAD, ly);
    ly += 18;
  }

  // Right: dual currency totals
  const itemsTaxableUsd = items.filter((it) => !it.isTaxExempt).reduce((acc, it) => acc + (it.priceUsd / 1.16) * it.quantity, 0);
  const itemsExemptUsd = items.filter((it) => it.isTaxExempt).reduce((acc, it) => acc + it.priceUsd * it.quantity, 0);
  const baseTaxableUsd =
    items.length > 0 ? itemsTaxableUsd : sale.baseTaxableUsd > 0.0001 || sale.baseExemptUsd > 0.0001 ? sale.baseTaxableUsd : itemsTaxableUsd;
  const baseExemptUsd =
    items.length > 0 ? itemsExemptUsd : sale.baseTaxableUsd > 0.0001 || sale.baseExemptUsd > 0.0001 ? sale.baseExemptUsd : itemsExemptUsd;
  const subtotalPreDiscountUsd = baseTaxableUsd + baseExemptUsd + discountUsd;
  const ivaUsd = items.length > 0 ? baseTaxableUsd * 0.16 : sale.ivaUsd > 0.0001 ? sale.ivaUsd : baseTaxableUsd * 0.16;

  const rows: Array<{ label: string; usd: string; bs: string }> = [
    { label: 'Subtotal:', usd: money(subtotalPreDiscountUsd), bs: money(subtotalPreDiscountUsd * rate) },
    { label: 'Descuento:', usd: money(discountUsd), bs: money(discountUsd * rate) },
    {
      label: 'Subtotal - Descuento:',
      usd: money(Math.max(0, subtotalPreDiscountUsd - discountUsd)),
      bs: money(Math.max(0, (subtotalPreDiscountUsd - discountUsd) * rate)),
    },
    { label: 'Exento:', usd: money(baseExemptUsd), bs: money(baseExemptUsd * rate) },
    { label: 'Base Imponible (G):', usd: money(baseTaxableUsd), bs: money(baseTaxableUsd * rate) },
    { label: 'Alícuota I.V.A. (16.00%):', usd: money(ivaUsd), bs: money(ivaUsd * rate) },
  ];
  if (sale.igtfUsd > 0.001 || sale.igtfBs > 0.001) {
    rows.push({ label: 'IGTF (3.00%):', usd: money(sale.igtfUsd), bs: money(sale.igtfBs || sale.igtfUsd * rate) });
  }
  rows.push({ label: 'Total:', usd: money(sale.totalUsd), bs: money(totalBs) });

  const startX = 460;
  const gap = 18;
  const halfW = (RIGHT - startX - gap) / 2;
  const usdX = startX;
  const bsX = startX + halfW + gap;
  const rowH = 26;
  const bodyH = rows.length * rowH + 10;

  ctx.fillStyle = ZEBRA;
  ctx.fillRect(usdX, bottomStart, halfW, bodyH);
  ctx.fillRect(bsX, bottomStart, halfW, bodyH);

  let ty = bottomStart + 21;
  setFont(ctx, 14.5, false);
  for (const row of rows) {
    setFont(ctx, 14.5, true);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, usdX + 10, ty);
    ctx.fillText(row.label, bsX + 10, ty);

    setFont(ctx, 14.5, false);
    ctx.textAlign = 'right';
    ctx.fillText('USD', usdX + halfW - 96, ty);
    ctx.fillText(row.usd, usdX + halfW - 10, ty);
    ctx.fillText('Bs.', bsX + halfW - 108, ty);
    ctx.fillText(row.bs, bsX + halfW - 10, ty);
    ty += rowH;
  }

  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(usdX, bottomStart + bodyH);
  ctx.lineTo(usdX + halfW, bottomStart + bodyH);
  ctx.moveTo(bsX, bottomStart + bodyH);
  ctx.lineTo(bsX + halfW, bottomStart + bodyH);
  ctx.stroke();

  const barTop = bottomStart + bodyH + 6;
  const barH = 38;
  ctx.fillStyle = BLUE;
  ctx.fillRect(usdX, barTop, halfW, barH);
  ctx.fillRect(bsX, barTop, halfW, barH);

  setFont(ctx, 15.5, true);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.fillText('Total a Pagar:', usdX + 10, barTop + 25);
  ctx.fillText('Total a Pagar:', bsX + 10, barTop + 25);
  ctx.textAlign = 'right';
  ctx.fillText('USD', usdX + halfW - 96, barTop + 25);
  ctx.fillText(money(sale.totalUsd), usdX + halfW - 10, barTop + 25);
  ctx.fillText('Bs.', bsX + halfW - 108, barTop + 25);
  ctx.fillText(money(totalBs), bsX + halfW - 10, barTop + 25);

  const footerTop = Math.max(ly + 10, barTop + barH + 14);
  const headline = fiscal
    ? 'DOCUMENTO EMITIDO SEGÚN INFORMACIÓN FISCAL REGISTRADA'
    : 'COMPROBANTE DE VENTA • DOCUMENTO NO VÁLIDO COMO FACTURA FISCAL';

  return drawFooter(ctx, settings, footerTop, rate, sale.timestamp, headline, LEGAL_TEXT);
}

async function renderQuote(
  ctx: CanvasRenderingContext2D,
  settings: StoreSettings,
  quote: Quote,
  items: QuoteItem[],
  logo: HTMLImageElement | null,
  contact: { phone?: string; address?: string; email?: string }
): Promise<number> {
  const rate = quote.rateBcv > 0.001 ? quote.rateBcv : 1;

  let y = await drawHeader(
    ctx,
    settings,
    {
      title: 'PRESUPUESTO',
      docNumber: quote.quoteNumber || `PRE-${pad8(quote.id)}`,
      controlNumber: 'No Fiscal',
      controlIsFiscal: false,
      issueTimestamp: quote.timestamp,
      dueTimestamp: quote.validUntil > 0 ? quote.validUntil : quote.timestamp,
      operationCode: quote.cashRegisterNumber || settings.cashRegisterNumber || '01',
      cashierName: quote.cashierName || '',
    },
    logo
  );

  y = drawReceptor(ctx, y, {
    name: quote.customerName || 'Consumidor Final',
    document: quote.customerDocument || 'V-00000000',
    address: contact.address || '',
    phone: contact.phone || quote.customerPhone || '',
    email: contact.email || '',
    condition: quote.validUntil > 0 ? `Válido hasta ${dateOnly(quote.validUntil)}` : 'Vigente',
  });

  y = drawTableHeader(ctx, y, [
    { label: 'Código', x: PAD + 10, align: 'left' },
    { label: 'Descripción', x: 128, align: 'left' },
    { label: 'Cant.', x: 640, align: 'center' },
    { label: 'Precio', sub: 'Unitario (Bs.)', x: 900, align: 'right' },
    { label: 'Total', sub: 'Item (Bs.)', x: RIGHT - 10, align: 'right' },
  ]);

  items.forEach((item, idx) => {
    const descLines = wrapLines(ctx, item.productName, 480, 2);
    const rowH = Math.max(48, descLines.length * 19 + 26);
    if (idx % 2 === 1) {
      ctx.fillStyle = ZEBRA;
      ctx.fillRect(PAD, y, RIGHT - PAD, rowH);
    }
    setFont(ctx, 13.8, false);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(item.productId > 0 ? String(item.productId) : String(idx + 1), PAD + 10, y + 25);
    descLines.forEach((line, li) => ctx.fillText(line, 128, y + 25 + li * 19));
    ctx.textAlign = 'center';
    ctx.fillText(qty(item.quantity), 640, y + 25);
    ctx.textAlign = 'right';
    ctx.fillText(`Bs. ${money(item.priceUsd * rate)}`, 900, y + 25);
    ctx.fillText(`Bs. ${money(item.priceUsd * rate * item.quantity)}`, RIGHT - 10, y + 25);
    y += rowH;
    ctx.strokeStyle = RULE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(RIGHT, y);
    ctx.stroke();
  });

  const bottomStart = y + 30;
  const rows: Array<{ label: string; bs: string; usd: string }> = [
    { label: 'Subtotal:', bs: money((quote.baseTaxableUsd + quote.baseExemptUsd + quote.discountUsd) * rate), usd: money(quote.baseTaxableUsd + quote.baseExemptUsd + quote.discountUsd) },
    { label: 'Descuento:', bs: money(quote.discountUsd * rate), usd: money(quote.discountUsd) },
    { label: 'Exento:', bs: money(quote.baseExemptUsd * rate), usd: money(quote.baseExemptUsd) },
    { label: 'Base Imponible (G):', bs: money(quote.baseTaxableUsd * rate), usd: money(quote.baseTaxableUsd) },
    { label: 'Alícuota I.V.A. (16.00%):', bs: money(quote.ivaUsd * rate), usd: money(quote.ivaUsd) },
    { label: 'Total:', bs: money(quote.totalBs > 0 ? quote.totalBs : quote.totalUsd * rate), usd: money(quote.totalUsd) },
  ];

  const boxX = 460;
  const boxW = RIGHT - boxX;
  const rowH = 28;
  const bodyH = rows.length * rowH + 10;
  ctx.fillStyle = ZEBRA;
  ctx.fillRect(boxX, bottomStart, boxW, bodyH);

  let ty = bottomStart + 23;
  for (const row of rows) {
    setFont(ctx, 14.5, true);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, boxX + 12, ty);
    setFont(ctx, 14.5, false);
    ctx.textAlign = 'right';
    ctx.fillText(`Bs. ${row.bs}`, boxX + boxW - 160, ty);
    ctx.fillText(`USD ${row.usd}`, boxX + boxW - 12, ty);
    ty += rowH;
  }

  const barTop = bottomStart + bodyH + 6;
  ctx.fillStyle = BLUE;
  ctx.fillRect(boxX, barTop, boxW, 38);
  setFont(ctx, 15.5, true);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.fillText('Total Presupuesto:', boxX + 12, barTop + 25);
  ctx.textAlign = 'right';
  ctx.fillText(
    `Bs. ${money(quote.totalBs > 0 ? quote.totalBs : quote.totalUsd * rate)}  •  USD ${money(quote.totalUsd)}`,
    boxX + boxW - 12,
    barTop + 25
  );

  let footerTop = barTop + 38 + 18;
  if (quote.notesOrConditions) {
    setFont(ctx, 13.5, false);
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'left';
    const noteLines = wrapLines(ctx, `Observaciones: ${quote.notesOrConditions}`, RIGHT - PAD, 3);
    footerTop += 8;
    noteLines.forEach((line, idx) => ctx.fillText(line, PAD, footerTop + idx * 19));
    footerTop += noteLines.length * 19 + 10;
  }

  return drawFooter(
    ctx,
    settings,
    footerTop,
    rate,
    quote.timestamp,
    'PRESUPUESTO / COTIZACIÓN • NO VÁLIDO COMO FACTURA FISCAL',
    'Precios referenciales sujetos a disponibilidad y a la variación del tipo de cambio B.C.V. al momento de la compra. ' + LEGAL_TEXT
  );
}

async function renderDeliveryNote(
  ctx: CanvasRenderingContext2D,
  settings: StoreSettings,
  note: DeliveryNote,
  items: DeliveryNoteItem[],
  logo: HTMLImageElement | null,
  contact: { phone?: string; address?: string; email?: string }
): Promise<number> {
  const rate = note.rateBcv > 0.001 ? note.rateBcv : 1;
  const useBs = note.displayCurrency === 'BS';

  let y = await drawHeader(
    ctx,
    settings,
    {
      title: 'NOTA DE ENTREGA',
      docNumber: note.noteNumber || `NE-${pad8(note.id)}`,
      controlNumber: 'No Fiscal',
      controlIsFiscal: false,
      issueTimestamp: note.timestamp,
      dueTimestamp: note.timestamp,
      operationCode: note.cashRegisterNumber || settings.cashRegisterNumber || '01',
      cashierName: note.cashierName || '',
    },
    logo
  );

  y = drawReceptor(ctx, y, {
    name: note.customerName || 'Cliente General',
    document: note.customerDocument || 'V-00000000',
    address: contact.address || '',
    phone: contact.phone || '',
    email: contact.email || '',
    condition: note.recipientName ? `Recibe: ${note.recipientName}` : 'Entrega inmediata',
  });

  y = drawTableHeader(ctx, y, [
    { label: 'Código', x: PAD + 10, align: 'left' },
    { label: 'Descripción', x: 128, align: 'left' },
    { label: 'Cant.', x: 640, align: 'center' },
    { label: useBs ? 'Precio Unit. (Bs.)' : 'Precio Unit. (USD)', x: 900, align: 'right' },
    { label: useBs ? 'Total (Bs.)' : 'Total (USD)', x: RIGHT - 10, align: 'right' },
  ]);

  items.forEach((item, idx) => {
    const descLines = wrapLines(ctx, item.productName, 480, 2);
    const rowH = Math.max(48, descLines.length * 19 + 26);
    if (idx % 2 === 1) {
      ctx.fillStyle = ZEBRA;
      ctx.fillRect(PAD, y, RIGHT - PAD, rowH);
    }
    setFont(ctx, 13.8, false);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(item.productId > 0 ? String(item.productId) : String(idx + 1), PAD + 10, y + 25);
    descLines.forEach((line, li) => ctx.fillText(line, 128, y + 25 + li * 19));
    ctx.textAlign = 'center';
    ctx.fillText(qty(item.quantity), 640, y + 25);
    ctx.textAlign = 'right';
    const unit = useBs ? `Bs. ${money(item.priceUsd * rate)}` : `USD ${money(item.priceUsd)}`;
    const lineTotal = useBs ? `Bs. ${money(item.priceUsd * rate * item.quantity)}` : `USD ${money(item.priceUsd * item.quantity)}`;
    ctx.fillText(unit, 900, y + 25);
    ctx.fillText(lineTotal, RIGHT - 10, y + 25);
    y += rowH;
    ctx.strokeStyle = RULE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(RIGHT, y);
    ctx.stroke();
  });

  const bottomStart = y + 30;
  const boxX = 460;
  const boxW = RIGHT - boxX;
  const totalBs = note.totalEstimatedBs > 0.001 ? note.totalEstimatedBs : note.totalEstimatedUsd * rate;
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Total Nota:', value: useBs ? `Bs. ${money(totalBs)}` : `USD ${money(note.totalEstimatedUsd)}` },
    { label: 'Equivalente:', value: useBs ? `USD ${money(note.totalEstimatedUsd)}` : `Bs. ${money(totalBs)}` },
    { label: 'Tasa B.C.V.:', value: `Bs. ${rate.toFixed(2)}` },
  ];

  const rowH = 28;
  const bodyH = rows.length * rowH + 10;
  ctx.fillStyle = ZEBRA;
  ctx.fillRect(boxX, bottomStart, boxW, bodyH);
  let ty = bottomStart + 23;
  for (const row of rows) {
    setFont(ctx, 14.5, true);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, boxX + 12, ty);
    setFont(ctx, 14.5, false);
    ctx.textAlign = 'right';
    ctx.fillText(row.value, boxX + boxW - 12, ty);
    ty += rowH;
  }

  const barTop = bottomStart + bodyH + 6;
  ctx.fillStyle = BLUE;
  ctx.fillRect(boxX, barTop, boxW, 38);
  setFont(ctx, 15.5, true);
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'left';
  ctx.fillText('Total a Entregar:', boxX + 12, barTop + 25);
  ctx.textAlign = 'right';
  ctx.fillText(useBs ? `Bs. ${money(totalBs)}` : `USD ${money(note.totalEstimatedUsd)}`, boxX + boxW - 12, barTop + 25);

  // Signatures
  const sy = barTop + 38 + 60;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(PAD + 15, sy);
  ctx.lineTo(560, sy);
  ctx.moveTo(620, sy);
  ctx.lineTo(RIGHT - 15, sy);
  ctx.stroke();
  setFont(ctx, 13.5, false);
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.fillText('Entregado Por', (PAD + 15 + 560) / 2, sy + 20);
  ctx.fillText('Recibido Conforme', (620 + RIGHT - 15) / 2, sy + 20);

  let footerTop = sy + 40;
  if (note.reasonOrObservation) {
    setFont(ctx, 13.5, false);
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'left';
    const obsLines = wrapLines(ctx, `Observaciones: ${note.reasonOrObservation}`, RIGHT - PAD, 2);
    obsLines.forEach((line, idx) => ctx.fillText(line, PAD, footerTop + idx * 19));
    footerTop += obsLines.length * 19 + 10;
  }

  return drawFooter(
    ctx,
    settings,
    footerTop,
    rate,
    note.timestamp,
    'NOTA DE ENTREGA • NO VÁLIDO PARA CRÉDITO FISCAL',
    'Documento de control interno de mercancía entregada. No constituye factura ni crédito fiscal.'
  );
}

export async function renderTicketCanvas(opts: TicketRenderOptions): Promise<HTMLCanvasElement> {
  const { settings, doc, customerPhone, customerAddress, customerEmail } = opts;
  const itemCount = doc.type === 'sale' ? doc.items.length : doc.type === 'quote' ? doc.items.length : doc.items.length;

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = 1500 + itemCount * 70;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas context');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = 'alphabetic';

  const logo = await loadImage(settings.storeLogoDataUrl || '');
  const contact = { phone: customerPhone, address: customerAddress, email: customerEmail };

  let bottom = 0;
  if (doc.type === 'sale') bottom = await renderSale(ctx, settings, doc.sale, doc.items, logo, contact);
  else if (doc.type === 'quote') bottom = await renderQuote(ctx, settings, doc.quote, doc.items, logo, contact);
  else bottom = await renderDeliveryNote(ctx, settings, doc.note, doc.items, logo, contact);

  const finalHeight = Math.max(600, Math.ceil(bottom + 24));
  const out = document.createElement('canvas');
  out.width = WIDTH;
  out.height = finalHeight;
  const outCtx = out.getContext('2d');
  if (!outCtx) throw new Error('No canvas context');
  outCtx.drawImage(canvas, 0, 0);
  return out;
}

function documentBaseName(doc: TicketDoc): string {
  if (doc.type === 'sale') return `comprobante_${doc.sale.id}`;
  if (doc.type === 'quote') return `presupuesto_${(doc.quote.quoteNumber || doc.quote.id).toString().replace(/[^\w-]+/g, '_')}`;
  return `nota_entrega_${(doc.note.noteNumber || doc.note.id).toString().replace(/[^\w-]+/g, '_')}`;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('No se pudo generar la imagen'));
    }, 'image/png');
  });
}

export interface TicketFiles {
  png: File;
  pdf: File;
  baseName: string;
  canvas: HTMLCanvasElement;
}

export async function buildTicketFiles(opts: TicketRenderOptions): Promise<TicketFiles> {
  const canvas = await renderTicketCanvas(opts);
  const baseName = documentBaseName(opts.doc);
  const pngBlob = await canvasToPngBlob(canvas);
  const png = new File([pngBlob], `${baseName}.png`, { type: 'image/png' });

  const ptW = canvas.width * 0.75;
  const ptH = canvas.height * 0.75;
  const pdf = new jsPDF({ orientation: ptW > ptH ? 'landscape' : 'portrait', unit: 'pt', format: [ptW, ptH] });
  pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, ptW, ptH, undefined, 'FAST');
  const pdfBlob = pdf.output('blob');
  const pdfFile = new File([pdfBlob], `${baseName}.pdf`, { type: 'application/pdf' });

  return { png, pdf: pdfFile, baseName, canvas };
}

export function canShareFiles(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported' | 'error';

export async function shareTicketFiles(files: File[], text: string): Promise<ShareOutcome> {
  if (!files.length) return 'unsupported';
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return 'unsupported';
  try {
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files })) return 'unsupported';
  } catch {
    return 'unsupported';
  }
  try {
    await navigator.share({ files, text });
    return 'shared';
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    if (name === 'AbortError') return 'cancelled';
    return 'error';
  }
}

export function downloadTicketFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
