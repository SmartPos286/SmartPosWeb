import React, { useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  ImagePlus,
  Loader2,
  LogOut,
  RefreshCw,
  Store,
  Upload,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import {
  buildPublicCatalogUrl,
  CATALOG_MAX_ENTRIES,
  deleteCatalogProducto,
  fetchCatalogProductos,
  fetchMyNegocio,
  getCatalogSession,
  getCatalogSupabaseConfig,
  mapPostgrestError,
  signInCatalog,
  signOutCatalog,
  uploadCatalogPhoto,
  upsertCatalogProducto,
  upsertMyNegocio,
  type CatalogNegocio,
  type CatalogProducto,
} from '../services/supabaseCatalog';
import { writeCatalogStateIndex } from '../services/supabaseSyncService';
import type { CatalogStateIndex, Product } from '../types/models';
import { normalizeCatalogSlugSegment } from '../utils/canonicalIds';
import { formatBs, formatUsd } from '../utils/currencyMath';

const DRAFT_STORAGE_KEY = 'smartpos286_smartlist_draft_v1';
const PENDING_OPS_STORAGE_KEY = 'smartpos286_smartlist_pending_v1';

interface PendingOp {
  id: string;
  kind: 'upsert' | 'delete';
  origenId: string;
  label: string;
  error: string;
}

interface DiffPreview {
  subir: Product[];
  quitar: CatalogProducto[];
  volver: Product[];
  precio: Array<{ product: Product; remote: CatalogProducto }>;
  existencias: Array<{ product: Product; remote: CatalogProducto }>;
  foto: Array<{ product: Product; file: File }>;
}

function getProductOrigenId(p: Product): string {
  const c = (p.code || '').trim();
  return c ? c : `local_${p.id}`;
}

export const SmartListScreen: React.FC = () => {
  const { state, firebaseUser, catalogStateIndex, notify } = usePos();
  const cfg = getCatalogSupabaseConfig();

  const [session, setSession] = useState<Session | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPass, setAuthPass] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [negocio, setNegocio] = useState<CatalogNegocio | null>(null);
  const [remoteProducts, setRemoteProducts] = useState<CatalogProducto[]>([]);
  const [showBs, setShowBs] = useState(false);

  // Business form
  const [negNombre, setNegNombre] = useState(state.settings.storeName || '');
  const [negSlug, setNegSlug] = useState(normalizeCatalogSlugSegment(state.settings.storeName || 'mi-tienda'));
  const [negTel, setNegTel] = useState(state.settings.storePhone || '');
  const [negDir, setNegDir] = useState(state.settings.storeAddress || '');

  // Draft selection & queued photos
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) return new Set(JSON.parse(raw) as string[]);
    } catch {
      // ignore
    }
    return new Set();
  });
  const [queuedPhotos, setQueuedPhotos] = useState<Record<string, File>>({});
  const [pendingOps, setPendingOps] = useState<PendingOp[]>(() => {
    try {
      const raw = localStorage.getItem(PENDING_OPS_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as PendingOp[];
    } catch {
      // ignore
    }
    return [];
  });
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);

  // Eligible local products (exclude recipes & combos per spec)
  const eligibleProducts = useMemo(
    () => state.products.filter((p) => !p.isRecipe && !p.isCombo),
    [state.products]
  );

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(Array.from(selectedIds)));
    } catch {
      // ignore
    }
  }, [selectedIds]);

  useEffect(() => {
    try {
      localStorage.setItem(PENDING_OPS_STORAGE_KEY, JSON.stringify(pendingOps));
    } catch {
      // ignore
    }
  }, [pendingOps]);

  const loadRemoteData = async (activeSession: Session) => {
    setIsLoading(true);
    try {
      const neg = await fetchMyNegocio(activeSession.user.id);
      setNegocio(neg);
      if (neg) {
        setNegNombre(neg.nombre);
        setNegSlug(neg.slug);
        setNegTel(neg.telefono || '');
        setNegDir(neg.direccion || '');
        const prods = await fetchCatalogProductos(neg.id);
        setRemoteProducts(prods);
        // Initialize draft checkboxes from remote active products or Firestore compact index
        setSelectedIds((prev) => {
          if (prev.size > 0) return prev;
          const next = new Set<string>();
          for (const rp of prods) {
            if (rp.activo) next.add(rp.origen_id);
          }
          if (next.size === 0 && catalogStateIndex?.pub) {
            for (const [k, v] of Object.entries(catalogStateIndex.pub)) {
              if (v.p) next.add(k);
            }
          }
          return next;
        });
      }
    } catch (err) {
      const mapped = mapPostgrestError(err);
      notify('Error SmartList286', mapped.message, 'error');
      if (mapped.needsRelogin) {
        await signOutCatalog();
        setSession(null);
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void getCatalogSession().then((s) => {
      setSession(s);
      if (s) void loadRemoteData(s);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const s = await signInCatalog(authEmail, authPass);
      setSession(s);
      setAuthPass('');
      notify('SmartList286 Conectado', 'Sesión aislada de catálogo iniciada correctamente.', 'success');
      await loadRemoteData(s);
    } catch (err) {
      const mapped = mapPostgrestError(err);
      notify('Error de Acceso Catálogo', mapped.message, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogout = async () => {
    await signOutCatalog();
    setSession(null);
    setNegocio(null);
    setRemoteProducts([]);
    notify('Sesión Cerrada', 'Se cerró únicamente la sesión de SmartList286.', 'info');
  };

  const handleSaveNegocio = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session) return;
    setIsLoading(true);
    try {
      const saved = await upsertMyNegocio(session.user.id, {
        id: negocio?.id,
        slug: negSlug || negNombre,
        nombre: negNombre || state.settings.storeName,
        telefono: negTel,
        direccion: negDir,
        tasa_bcv: state.settings.bcvRate,
        moneda_visible: 'AMBAS',
        activo: true,
      });
      setNegocio(saved);
      setNegSlug(saved.slug);
      notify('Negocio Guardado', `Catálogo configurado con slug: ${saved.slug}`, 'success');
    } catch (err) {
      const mapped = mapPostgrestError(err);
      notify('Error Guardando Negocio', mapped.message, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  // Compute 6-group diff preview
  const diff: DiffPreview = useMemo(() => {
    const remoteByOrigen = new Map(remoteProducts.map((r) => [r.origen_id, r]));
    const localByOrigen = new Map(eligibleProducts.map((p) => [getProductOrigenId(p), p]));

    const subir: Product[] = [];
    const quitar: CatalogProducto[] = [];
    const volver: Product[] = [];
    const precio: Array<{ product: Product; remote: CatalogProducto }> = [];
    const existencias: Array<{ product: Product; remote: CatalogProducto }> = [];
    const foto: Array<{ product: Product; file: File }> = [];

    for (const p of eligibleProducts) {
      const oid = getProductOrigenId(p);
      const isSelected = selectedIds.has(oid);
      const remote = remoteByOrigen.get(oid);

      if (queuedPhotos[oid]) {
        foto.push({ product: p, file: queuedPhotos[oid] });
      }

      if (isSelected && !remote) {
        subir.push(p);
      } else if (isSelected && remote) {
        if (!remote.activo) {
          volver.push(p);
        }
        if (Math.abs(Number(remote.precio_usd) - Number(p.priceUsd)) > 0.009) {
          precio.push({ product: p, remote });
        }
        if (Math.abs(Number(remote.existencia) - Number(p.stock)) > 0.009) {
          existencias.push({ product: p, remote });
        }
      }
    }

    for (const rp of remoteProducts) {
      const isSelected = selectedIds.has(rp.origen_id);
      if (rp.activo && (!isSelected || !localByOrigen.has(rp.origen_id))) {
        quitar.push(rp);
      }
    }

    return { subir, quitar, volver, precio, existencias, foto };
  }, [eligibleProducts, queuedPhotos, remoteProducts, selectedIds]);

  const totalChanges =
    diff.subir.length +
    diff.quitar.length +
    diff.volver.length +
    diff.precio.length +
    diff.existencias.length +
    diff.foto.length;

  const executeSync = async (skipConfirmDelete = false) => {
    if (!session || !negocio) {
      notify('Configura tu Negocio', 'Guarda primero los datos de tu negocio en SmartList286.', 'warning');
      return;
    }
    if (diff.quitar.length > 0 && !skipConfirmDelete) {
      setConfirmRemoveOpen(true);
      return;
    }
    if (selectedIds.size > CATALOG_MAX_ENTRIES) {
      notify('Límite Excedido', `El índice compacto admite máximo ${CATALOG_MAX_ENTRIES} productos.`, 'warning');
      return;
    }

    setIsSyncing(true);
    const newPending: PendingOp[] = [];
    const nextPhotos = { ...queuedPhotos };
    const remoteByOrigen = new Map(remoteProducts.map((r) => [r.origen_id, r]));

    // 1. Upserts (new, reactivated, changed price/stock, or new photo)
    const upsertSet = new Set<string>();
    for (const p of [...diff.subir, ...diff.volver]) upsertSet.add(getProductOrigenId(p));
    for (const x of [...diff.precio, ...diff.existencias]) upsertSet.add(getProductOrigenId(x.product));
    for (const x of diff.foto) upsertSet.add(getProductOrigenId(x.product));

    const nowSec = Math.floor(Date.now() / 1000);
    let orderIdx = 1;

    for (const oid of upsertSet) {
      const p = eligibleProducts.find((x) => getProductOrigenId(x) === oid);
      if (!p) continue;
      const prevRemote = remoteByOrigen.get(oid);
      try {
        let imageUrl = prevRemote?.imagen_url ?? null;
        if (nextPhotos[oid]) {
          imageUrl = await uploadCatalogPhoto({
            userId: session.user.id,
            origenId: oid,
            file: nextPhotos[oid],
            previousImageUrl: imageUrl,
          });
          delete nextPhotos[oid];
        }
        await upsertCatalogProducto({
          negocio_id: negocio.id,
          user_id: session.user.id,
          origen_id: oid,
          nombre: p.name.slice(0, 160),
          categoria: (p.category || 'General').slice(0, 80),
          precio_usd: Number(p.priceUsd || 0),
          existencia: Math.max(0, Number(p.stock || 0)),
          activo: selectedIds.has(oid),
          orden: prevRemote?.orden ?? orderIdx++,
          imagen_url: imageUrl,
        });
      } catch (err) {
        const mapped = mapPostgrestError(err);
        newPending.push({
          id: `up_${oid}_${Date.now()}`,
          kind: 'upsert',
          origenId: oid,
          label: p.name,
          error: mapped.message,
        });
      }
    }

    // 2. Deletes / removals
    for (const rp of diff.quitar) {
      try {
        await deleteCatalogProducto(negocio.id, rp.origen_id, session.user.id, rp.imagen_url);
      } catch (err) {
        const mapped = mapPostgrestError(err);
        newPending.push({
          id: `del_${rp.origen_id}_${Date.now()}`,
          kind: 'delete',
          origenId: rp.origen_id,
          label: rp.nombre,
          error: mapped.message,
        });
      }
    }

    setQueuedPhotos(nextPhotos);
    setPendingOps(newPending);

    // 3. Refresh remote products and write compact Firestore /users/{uid}/catalog/state
    try {
      const updatedRemote = await fetchCatalogProductos(negocio.id);
      setRemoteProducts(updatedRemote);

      if (firebaseUser) {
        const pubMap: CatalogStateIndex['pub'] = {};
        updatedRemote.slice(0, CATALOG_MAX_ENTRIES).forEach((rp, idx) => {
          pubMap[rp.origen_id] = {
            p: Boolean(rp.activo),
            f: nowSec,
            s: Number(rp.orden ?? idx + 1),
          };
        });
        await writeCatalogStateIndex(firebaseUser.uid, {
          v: (catalogStateIndex?.v || 0) + 1,
          slug: negocio.slug,
          negocioId: negocio.id,
          pub: pubMap,
        });
      }

      if (newPending.length === 0) {
        notify('Catálogo Sincronizado', `SmartList286 actualizado (${updatedRemote.length} productos).`, 'success');
      } else {
        notify(
          'Sincronización Parcial',
          `${newPending.length} operación(es) quedaron pendientes para reintentar.`,
          'warning'
        );
      }
    } catch (err) {
      const mapped = mapPostgrestError(err);
      notify('Error Finalizando Sync', mapped.message, 'error');
    } finally {
      setIsSyncing(false);
      setConfirmRemoveOpen(false);
    }
  };

  const publicUrl = buildPublicCatalogUrl(negocio?.slug || negSlug);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold">
            <Globe className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            <span>SmartList286 • Catálogo Web</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sesión Supabase aislada • Índice compacto en Firestore (sin fotos ni stock en catalog/state)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBs((v) => !v)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold dark:border-slate-600"
          >
            Mostrar: {showBs ? 'Bs. (VES)' : 'USD ($)'}
          </button>
          {session && (
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir Catálogo
            </button>
          )}
        </div>
      </div>

      {/* Read-only / Production Protection Banner */}
      {!cfg.writesAllowed && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-800 dark:text-rose-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-bold">Publicación bloqueada (protección de producción)</p>
              <p className="mt-1">{cfg.writeBlockReason}</p>
            </div>
          </div>
        </div>
      )}

      {/* Config Missing Warning */}
      {!cfg.configured && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Falta configurar la clave pública anon de Supabase</p>
              <p className="mt-1">
                Agrega <code className="font-mono">VITE_SUPABASE_URL</code> (proyecto de pruebas en dev) y{' '}
                <code className="font-mono">VITE_SUPABASE_KEY</code> (clave pública <em>anon</em>, nunca service_role) en Secrets /{' '}
                <code className="font-mono">.env</code>.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Pending Ops Banner */}
      {pendingOps.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/50 bg-amber-500/15 p-4 text-xs">
          <div>
            <p className="font-extrabold text-amber-800 dark:text-amber-200">
              {pendingOps.length} operación(es) pendiente(s) de sincronización
            </p>
            <p className="text-amber-700 dark:text-amber-300">{pendingOps[0].error}</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!cfg.writesAllowed || isSyncing}
              title={cfg.writeBlockReason || undefined}
              onClick={() => void executeSync(true)}
              className="rounded-xl bg-amber-600 px-3 py-1.5 font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => setPendingOps([])}
              className="rounded-xl border border-amber-600/40 px-3 py-1.5 font-bold text-amber-800 dark:text-amber-200"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {/* Isolated Login */}
      {!session ? (
        <form
          onSubmit={handleLogin}
          className="mx-auto max-w-md space-y-4 rounded-2xl border border-slate-300/60 bg-white/95 p-6 shadow-sm dark:border-slate-700 dark:bg-[#1E2D48]"
        >
          <div className="flex items-center gap-2.5">
            <Store className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            <div>
              <h3 className="text-sm font-extrabold">Iniciar Sesión en SmartList286</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Cuenta exclusiva del catálogo (no altera tu sesión principal de Supabase).
              </p>
            </div>
          </div>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-bold">Correo electrónico</label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 dark:border-slate-600 dark:bg-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block font-bold">Contraseña</label>
              <input
                type="password"
                required
                value={authPass}
                onChange={(e) => setAuthPass(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 dark:border-slate-600 dark:bg-slate-900"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={isLoading || !cfg.configured}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 py-2.5 text-xs font-extrabold text-white hover:bg-sky-700 disabled:opacity-50"
          >
            {isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
            Conectar Catálogo
          </button>
        </form>
      ) : (
        <div className="space-y-5">
          {/* Negocio Config + Public URL */}
          <div className="grid gap-4 lg:grid-cols-3">
            <form
              onSubmit={handleSaveNegocio}
              className="space-y-3 rounded-2xl border border-slate-300/60 bg-white/95 p-5 text-xs lg:col-span-2 dark:border-slate-700 dark:bg-[#1E2D48]"
            >
              <h3 className="text-sm font-extrabold">Configuración del Negocio Público</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-bold">Nombre Comercial</label>
                  <input
                    type="text"
                    required
                    value={negNombre}
                    onChange={(e) => setNegNombre(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold">Slug URL Pública</label>
                  <input
                    type="text"
                    required
                    value={negSlug}
                    onChange={(e) => setNegSlug(normalizeCatalogSlugSegment(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold">Teléfono / WhatsApp</label>
                  <input
                    type="text"
                    value={negTel}
                    onChange={(e) => setNegTel(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold">Dirección</label>
                  <input
                    type="text"
                    value={negDir}
                    onChange={(e) => setNegDir(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 dark:border-slate-600 dark:bg-slate-900"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isLoading || !cfg.writesAllowed}
                  title={cfg.writeBlockReason || undefined}
                  className="rounded-xl bg-indigo-600 px-4 py-2 font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  Guardar Negocio
                </button>
              </div>
            </form>

            <div className="flex flex-col justify-between gap-3 rounded-2xl border border-sky-500/40 bg-sky-500/10 p-5 text-xs">
              <div>
                <p className="font-extrabold text-sky-800 dark:text-sky-200">Enlace Público SmartList286</p>
                <p className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">{publicUrl}</p>
                {catalogStateIndex && (
                  <p className="mt-2 text-[11px] text-slate-600 dark:text-slate-400">
                    Índice Firestore v{catalogStateIndex.v} • {Object.keys(catalogStateIndex.pub).length} entrada(s)
                  </p>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(publicUrl);
                    notify('URL Copiada', 'Enlace público copiado al portapapeles.', 'success');
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 font-bold text-white hover:bg-sky-700"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copiar
                </button>
                <a
                  href={publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-600/40 px-3 py-2 font-bold text-sky-800 dark:text-sky-200"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Abrir
                </a>
              </div>
            </div>
          </div>

          {/* 6-Group Diff Preview */}
          <div className="rounded-2xl border border-slate-300/60 bg-white/95 p-5 dark:border-slate-700 dark:bg-[#1E2D48]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">Vista Previa de Sincronización ({totalChanges} cambios)</h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void loadRemoteData(session)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold dark:border-slate-600"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                  Recargar
                </button>
                <button
                  type="button"
                  disabled={isSyncing || !negocio || totalChanges === 0 || !cfg.writesAllowed}
                  title={cfg.writeBlockReason || undefined}
                  onClick={() => void executeSync(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {isSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  {cfg.writesAllowed ? 'Sincronizar Catálogo' : 'Publicación bloqueada'}
                </button>
              </div>
            </div>
            <div className="grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: 'Subir', count: diff.subir.length, cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
                { label: 'Quitar', count: diff.quitar.length, cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
                { label: 'Volver', count: diff.volver.length, cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
                { label: 'Precio', count: diff.precio.length, cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
                { label: 'Existencias', count: diff.existencias.length, cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300' },
                { label: 'Foto', count: diff.foto.length, cls: 'bg-violet-500/15 text-violet-700 dark:text-violet-300' },
              ].map((b) => (
                <div key={b.label} className={`rounded-xl px-3 py-2 text-center font-bold ${b.cls}`}>
                  <p className="font-mono-num text-lg font-extrabold">{b.count}</p>
                  <p className="text-[11px]">{b.label}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Product Selector (excludes recipes & combos) */}
          <div className="rounded-2xl border border-slate-300/60 bg-white/95 p-5 dark:border-slate-700 dark:bg-[#1E2D48]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-extrabold">
                Productos Publicables ({selectedIds.size} / {eligibleProducts.length} • máx {CATALOG_MAX_ENTRIES})
              </p>
              <div className="flex gap-2 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(new Set(eligibleProducts.slice(0, CATALOG_MAX_ENTRIES).map(getProductOrigenId)))
                  }
                  className="rounded-lg border border-indigo-500/40 px-3 py-1 font-bold text-indigo-600 dark:text-sky-300"
                >
                  Todos
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="rounded-lg border border-slate-300 px-3 py-1 font-bold dark:border-slate-600"
                >
                  Ninguno
                </button>
              </div>
            </div>

            <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1 text-xs">
              {eligibleProducts.map((p) => {
                const oid = getProductOrigenId(p);
                const checked = selectedIds.has(oid);
                const remote = remoteProducts.find((r) => r.origen_id === oid);
                const hasQueuedPhoto = Boolean(queuedPhotos[oid]);
                const priceText = showBs
                  ? formatBs(p.priceUsd * state.settings.bcvRate)
                  : formatUsd(p.priceUsd);

                return (
                  <div
                    key={p.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-2.5 ${
                      checked
                        ? 'border-indigo-500/40 bg-indigo-50/40 dark:bg-indigo-950/20'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <label className="flex min-w-[200px] flex-1 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(oid)) next.delete(oid);
                            else next.add(oid);
                            return next;
                          });
                        }}
                      />
                      <div>
                        <p className="font-bold">{p.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {p.code || oid} • {p.category} • Stock: {p.stock}
                        </p>
                      </div>
                    </label>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-num font-bold text-indigo-600 dark:text-sky-400">{priceText}</span>
                      {remote?.imagen_url && !hasQueuedPhoto && (
                        <span title="Con foto publicada" className="inline-flex">
                          <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                        </span>
                      )}
                      <label
                        title={cfg.writeBlockReason || undefined}
                        className={`inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-bold dark:border-slate-600 ${
                          cfg.writesAllowed
                            ? 'cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700'
                            : 'cursor-not-allowed opacity-50'
                        }`}
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                        {hasQueuedPhoto ? 'Foto lista' : 'Foto'}
                        <input
                          type="file"
                          accept="image/*"
                          disabled={!cfg.writesAllowed}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setQueuedPhotos((prev) => ({ ...prev, [oid]: f }));
                              setSelectedIds((prev) => new Set(prev).add(oid));
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Explicit removal confirmation */}
      {confirmRemoveOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-rose-500/40 bg-white p-5 text-xs shadow-2xl dark:bg-[#1E2D48]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-6 w-6 shrink-0 text-rose-500" />
              <div>
                <h4 className="text-sm font-extrabold text-rose-600 dark:text-rose-400">
                  Confirmar retiro de {diff.quitar.length} producto(s)
                </h4>
                <p className="mt-1 text-slate-600 dark:text-slate-300">
                  Los siguientes productos se eliminarán del catálogo público y sus fotos propias en Storage serán borradas.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 font-bold dark:border-slate-600"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!cfg.writesAllowed || isSyncing}
                onClick={() => void executeSync(true)}
                className="rounded-xl bg-rose-600 px-4 py-2 font-extrabold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                Confirmar y Sincronizar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
