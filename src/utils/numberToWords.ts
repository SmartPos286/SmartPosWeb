/**
 * Monto en letras para la factura fiscal (la imprenta espera el texto, no un
 * marcador): "veintinueve mil setecientos sesenta bolívares con noventa y seis céntimos".
 */

const UNIDADES = [
  'cero', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete',
  'dieciocho', 'diecinueve', 'veinte', 'veintiún', 'veintidós', 'veintitrés',
  'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve',
];
const DECENAS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const CENTENAS = [
  '', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos',
  'setecientos', 'ochocientos', 'novecientos',
];

function tramo(n: number): string {
  if (n === 0) return '';
  if (n < 30) return UNIDADES[n];
  if (n < 100) {
    const d = Math.floor(n / 10);
    const u = n % 10;
    return u === 0 ? DECENAS[d] : `${DECENAS[d]} y ${UNIDADES[u]}`;
  }
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100);
  const resto = n % 100;
  return resto === 0 ? CENTENAS[c] : `${CENTENAS[c]} ${tramo(resto)}`;
}

function enteroEnLetras(n: number): string {
  if (n === 0) return 'cero';
  const millones = Math.floor(n / 1000000);
  const miles = Math.floor((n % 1000000) / 1000);
  const resto = n % 1000;
  const partes: string[] = [];
  if (millones > 0) partes.push(millones === 1 ? 'un millón' : `${tramo(millones)} millones`);
  if (miles > 0) partes.push(miles === 1 ? 'mil' : `${tramo(miles)} mil`);
  if (resto > 0) partes.push(tramo(resto));
  return partes.join(' ').replace(/\s+/g, ' ').trim();
}

/** Monto en letras en bolívares, con los céntimos escritos. */
export function montoEnLetras(montoBs: number): string {
  const total = Number.isFinite(montoBs) ? Math.max(0, montoBs) : 0;
  const entero = Math.floor(total + 1e-9);
  const centimos = Math.round((total - entero) * 100);
  const letras = enteroEnLetras(entero);
  const moneda =
    entero === 1 ? 'bolívar' : /(^|\s)millón$/.test(letras) ? 'de bolívares' : 'bolívares';
  const centimosTexto = centimos === 1 ? 'un céntimo' : `${enteroEnLetras(centimos)} céntimos`;
  return `${letras} ${moneda} con ${centimosTexto}`;
}
