import type { AccountLicense, AppRoute, MainModuleGroupId, User } from '../types/models';

export const GLOBAL_LICENSE_ADMIN_EMAIL = 'leornardcano@gmail.com';
export const GLOBAL_LICENSE_ADMIN_EMAILS = ['leornardcano@gmail.com', 'ryd858501@gmail.com'];

export interface ModuleGroupMeta {
  id: MainModuleGroupId;
  title: string;
  description: string;
  accentColor: string;
}

export interface SubModuleMeta {
  route: Exclude<AppRoute, 'home'>;
  title: string;
  description: string;
  group: MainModuleGroupId;
}

export const MODULE_GROUPS: ModuleGroupMeta[] = [
  {
    id: 'VENTAS',
    title: 'VENTAS',
    description: 'Facturación, pedidos, presupuestos, notas de entrega y facturas',
    accentColor: '#4F46E5',
  },
  {
    id: 'ADMINISTRATIVO',
    title: 'ADMINISTRATIVO',
    description: 'Inventario, catálogo SmartList286, retenciones, proveedores, clientes, POS y gastos',
    accentColor: '#0284C7',
  },
  {
    id: 'INFO_GENERAL',
    title: 'INFO GENERAL',
    description: 'Cashea, dashboard y resumen operativo',
    accentColor: '#059669',
  },
  {
    id: 'CONFIG',
    title: 'CONFIG',
    description: 'Usuarios, ajustes del sistema y cierre de sesión',
    accentColor: '#7C3AED',
  },
];

export const ALL_SUBMODULES: SubModuleMeta[] = [
  // VENTAS
  { route: 'pos', title: 'Facturación', description: 'Punto de venta multimoneda y cobro rápido', group: 'VENTAS' },
  { route: 'orders', title: 'Pedidos', description: 'Gestión en tiempo real de pedidos de caja, catálogo y manuales', group: 'VENTAS' },
  { route: 'quotes', title: 'Presupuestos', description: 'Cotizaciones formales sin descontar stock', group: 'VENTAS' },
  { route: 'delivery_notes', title: 'Notas de Entrega', description: 'Despacho de mercancía sin crédito fiscal', group: 'VENTAS' },
  { route: 'invoices', title: 'Facturas', description: 'Histórico, notas de entrega, espera y deudas', group: 'VENTAS' },

  // ADMINISTRATIVO
  { route: 'inventory', title: 'Inventario', description: 'Catálogo, combos, recetas, CSV e IA', group: 'ADMINISTRATIVO' },
  { route: 'smartlist', title: 'SmartList286', description: 'Catálogo web público sincronizado con Supabase', group: 'ADMINISTRATIVO' },
  { route: 'withholdings', title: 'Retenciones', description: 'Control SENIAT IVA e ISLR de ventas y compras', group: 'ADMINISTRATIVO' },
  { route: 'suppliers', title: 'Proveedores', description: 'Directorio, facturas de compra y retenciones', group: 'ADMINISTRATIVO' },
  { route: 'customers', title: 'Clientes', description: 'Cédula/RIF, tipo fiscal y cuentas por cobrar', group: 'ADMINISTRATIVO' },
  { route: 'pos_terminals', title: 'Puntos de Venta', description: 'Vouchers bancarios y lectura OCR por IA', group: 'ADMINISTRATIVO' },
  { route: 'expenses', title: 'Gastos', description: 'Control de egresos operativos USD / Bs.', group: 'ADMINISTRATIVO' },

  // INFO GENERAL
  { route: 'cashea', title: 'Cashea', description: 'Liquidaciones, comisiones y neto recibido', group: 'INFO_GENERAL' },
  { route: 'dashboard', title: 'Dashboard', description: 'Métricas gerenciales, márgenes y rankings', group: 'INFO_GENERAL' },
  { route: 'summary', title: 'Resumen', description: 'Arqueo de caja Z/X, balances y Libro CSV', group: 'INFO_GENERAL' },

  // CONFIG
  { route: 'users', title: 'Usuarios', description: 'Roles, PINes, comisiones, IA y matriz de permisos', group: 'CONFIG' },
  { route: 'settings', title: 'Ajustes', description: 'Empresa, Imprenta Digital, tema, BCV, licencia y respaldos', group: 'CONFIG' },
];

export const ALL_SUBMODULE_ROUTES: Array<Exclude<AppRoute, 'home'>> = ALL_SUBMODULES.map((m) => m.route);

export function subModulesForGroup(group: MainModuleGroupId): SubModuleMeta[] {
  return ALL_SUBMODULES.filter((m) => m.group === group);
}

export function normalizeRole(role: string): 'ADMIN' | 'SUPERVISOR' | 'CASHIER' | 'ORDERS' {
  const upper = (role || '').trim().toUpperCase();
  if (upper === 'ADMIN' || upper === 'ADMINISTRADOR') return 'ADMIN';
  if (upper === 'SUPERVISOR') return 'SUPERVISOR';
  if (upper === 'ORDERS' || upper === 'PEDIDOS') return 'ORDERS';
  return 'CASHIER';
}

export function isAdminRole(role?: string | null): boolean {
  return normalizeRole(role || '') === 'ADMIN';
}

export function isGlobalLicenseAdmin(
  email?: string | null,
  hasAdminDoc = false,
  emailVerified = true
): boolean {
  if (hasAdminDoc) return true;
  if (!email || !emailVerified) return false;
  const normalized = email.trim().toLowerCase();
  return GLOBAL_LICENSE_ADMIN_EMAILS.includes(normalized);
}

export function defaultRoutesForRole(role: string): Set<Exclude<AppRoute, 'home'>> {
  const norm = normalizeRole(role);
  if (norm === 'ADMIN') {
    return new Set(ALL_SUBMODULE_ROUTES);
  }
  if (norm === 'SUPERVISOR') {
    const blocked = new Set<string>(['dashboard', 'users', 'settings', 'pos']);
    return new Set(ALL_SUBMODULE_ROUTES.filter((r) => !blocked.has(r)));
  }
  if (norm === 'ORDERS') {
    return new Set<Exclude<AppRoute, 'home'>>(['orders']);
  }
  // CASHIER
  const blocked = new Set<string>(['dashboard', 'users', 'settings', 'suppliers', 'smartlist']);
  return new Set(ALL_SUBMODULE_ROUTES.filter((r) => !blocked.has(r)));
}

export function resolveAllowedRoutes(user: User | null): Set<Exclude<AppRoute, 'home'>> {
  if (!user) return new Set();
  const raw = (user.allowedModules || '').trim();
  if (!raw) return defaultRoutesForRole(user.role);
  if (raw.toUpperCase() === 'NONE') return new Set();
  if (raw === '*') return new Set(ALL_SUBMODULE_ROUTES);

  const validSet = new Set<string>(ALL_SUBMODULE_ROUTES);
  const resolved = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => validSet.has(s)) as Array<Exclude<AppRoute, 'home'>>;
  return new Set(resolved);
}

function isRoleInCsv(role: string, csv?: string | null, fallback = ''): boolean {
  const target = (csv && csv.trim() ? csv : fallback).trim();
  if (!target) return true;
  const normUser = normalizeRole(role);
  const list = target
    .split(',')
    .map((r) => normalizeRole(r.trim()))
    .filter(Boolean);
  return list.includes(normUser);
}

/**
 * Aplica además las compuertas de licencia para `orders` y `smartlist`:
 * - `orders`: habilitado si no hay licencia cloud o si `license.ordersEnabled === true` y el rol coincide con `ordersRoles`.
 * - `smartlist`: requiere `isLicensed === true`, `license.catalogEnabled === true` (o modo admin local sin doc cloud si se desea probar) y rol en `catalogRoles`.
 */
export function resolveEffectiveRoutes(
  user: User | null,
  license: AccountLicense | null,
  isLicensed: boolean
): Set<Exclude<AppRoute, 'home'>> {
  const base = resolveAllowedRoutes(user);
  if (!user) return base;

  // Orders gate
  if (license) {
    const ordersAllowed =
      Boolean(license.ordersEnabled) &&
      isRoleInCsv(user.role, license.ordersRoles, 'ADMIN,SUPERVISOR,CASHIER');
    if (!ordersAllowed && !isSuperUser(user)) {
      base.delete('orders');
    }
  }

  // SmartList286 gate: null/absent = disabled when cloud license doc exists
  if (license) {
    const catalogAllowed =
      isLicensed &&
      license.catalogEnabled === true &&
      isRoleInCsv(user.role, license.catalogRoles, 'ADMIN,SUPERVISOR');
    if (!catalogAllowed && !isSuperUser(user)) {
      base.delete('smartlist');
    }
  }

  return base;
}

export function encodeAllowedRoutes(routes: Set<Exclude<AppRoute, 'home'>>): string {
  const valid = ALL_SUBMODULE_ROUTES.filter((r) => routes.has(r));
  return valid.length === 0 ? 'NONE' : valid.join(',');
}

export function summarizeAccess(user: User): string {
  const allowed = resolveAllowedRoutes(user);
  const total = ALL_SUBMODULE_ROUTES.length;
  if (allowed.size === total) return `Acceso completo (${total}/${total})`;
  if (allowed.size === 0) return `Sin submódulos asignados (0/${total})`;
  return `${allowed.size}/${total} submódulos activos`;
}

export function isSuperUser(user: User | null | undefined): boolean {
  if (!user) return false;
  const uname = user.username.trim().toLowerCase().replace(/[\s_-]+/g, '');
  return (
    uname === 'superusuario' ||
    uname === 'superuser' ||
    uname === 'mastersuperuser' ||
    uname === 'master' ||
    uname === 'super' ||
    uname === 'olivtech'
  );
}
