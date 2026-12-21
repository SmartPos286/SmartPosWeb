import React, { useState } from 'react';
import {
  Building2,
  CloudDownload,
  Info,
  Loader2,
  LogOut,
  MapPin,
  Moon,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { SmartPos286Logo } from '../components/SmartPos286Logo';
import { usePos } from '../context/PosContext';

export const CompanySetupScreen: React.FC = () => {
  const {
    state,
    currentUser,
    firebaseUser,
    toggleTheme,
    setIsAboutOpen,
    registerCompanyProfile,
    syncBcvRateFromApi,
    isSyncingRate,
    latestEncryptedBackupMeta,
    restoreLatestEncryptedBackupFromFirestore,
    isFirebaseSyncing,
    logout,
    signOutGoogleLicenseGate,
  } = usePos();

  const [storeName, setStoreName] = useState(state.settings.storeName || '');
  const [storeRif, setStoreRif] = useState(state.settings.storeRif || '');
  const [storePhone, setStorePhone] = useState(state.settings.storePhone || '');
  const [storeAddress, setStoreAddress] = useState(state.settings.storeAddress || '');
  const [bcvRate, setBcvRate] = useState(
    state.settings.bcvRate > 0 ? String(state.settings.bcvRate) : '54.85'
  );
  const [cashRegisterNumber, setCashRegisterNumber] = useState(
    state.settings.cashRegisterNumber || '01'
  );
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isAdmin = !currentUser || currentUser.role === 'ADMIN';

  const handleSyncBcv = async () => {
    const ok = await syncBcvRateFromApi();
    if (ok) {
      // bcvRate in state.settings updates asynchronously; effect/render keeps user input syncable
      setErrorMsg(null);
    }
  };

  // Sync displayed BCV rate when API updates state.settings.bcvRate
  React.useEffect(() => {
    if (state.settings.bcvRate > 0) {
      setBcvRate(String(state.settings.bcvRate));
    }
  }, [state.settings.bcvRate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSaving(true);
    try {
      const res = await registerCompanyProfile({
        storeName,
        storeRif,
        storePhone,
        storeAddress,
        bcvRate: Number(bcvRate) || 1,
        cashRegisterNumber,
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'No se pudo registrar la empresa.');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestoreCloud = async () => {
    setErrorMsg(null);
    await restoreLatestEncryptedBackupFromFirestore('latest');
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-[var(--app-bg)] p-4 text-[var(--app-on-bg)]">
      {/* Top right controls */}
      <div className="absolute right-4 top-4 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleTheme}
          className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300/60 bg-white/80 text-slate-700 shadow-sm backdrop-blur dark:border-slate-700 dark:bg-[#1E2D48] dark:text-slate-200"
          title="Cambiar tema"
        >
          {state.settings.themeMode === 'DARK' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={() => setIsAboutOpen(true)}
          className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300/60 bg-white/80 px-3 text-xs font-bold text-slate-700 shadow-sm backdrop-blur dark:border-slate-700 dark:bg-[#1E2D48] dark:text-slate-200"
        >
          <Info className="h-4 w-4" />
          <span>Acerca de</span>
        </button>
      </div>

      <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-300/70 bg-white/95 shadow-2xl backdrop-blur-md dark:border-slate-700/80 dark:bg-[#1E2D48]/95">
        {/* Header */}
        <div className="bg-gradient-to-br from-[#17284A] via-[#1E1B4B] to-[#4338CA] px-6 py-6 text-white">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/10 shadow-inner">
                <SmartPos286Logo size={48} />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-extrabold tracking-tight">Registro Inicial de Empresa</h1>
                <p className="truncate text-xs text-sky-200">
                  {firebaseUser?.email || 'Cuenta Supabase verificada'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOutGoogleLicenseGate()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </button>
          </div>
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/90">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
            <span>Cuenta nueva: el comercio y el inventario inician en blanco</span>
          </div>
        </div>

        <div className="space-y-4 p-6">
          {latestEncryptedBackupMeta && isAdmin && (
            <div className="flex flex-col gap-2.5 rounded-2xl border border-sky-500/40 bg-sky-500/10 p-3.5 text-xs text-sky-900 dark:text-sky-100 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <p className="font-extrabold">Respaldo detectado en otro dispositivo</p>
                <p className="text-[11px] opacity-85">
                  {latestEncryptedBackupMeta.productsCount} productos • {latestEncryptedBackupMeta.salesCount} ventas (
                  {latestEncryptedBackupMeta.deviceModel})
                </p>
              </div>
              <button
                type="button"
                disabled={isFirebaseSyncing}
                onClick={() => void handleRestoreCloud()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-60"
              >
                {isFirebaseSyncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CloudDownload className="h-3.5 w-3.5" />
                )}
                Restaurar Respaldo
              </button>
            </div>
          )}

          {!isAdmin ? (
            <div className="space-y-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
              <p className="font-extrabold">Empresa aún sin registrar</p>
              <p className="leading-relaxed">
                Tu operador actual ({currentUser?.username} • {currentUser?.role}) no tiene permisos para registrar los
                datos iniciales de la empresa. Solicita a un Administrador que complete el registro inicial.
              </p>
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-700"
              >
                Cambiar Operador POS
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
              {errorMsg && (
                <p
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  {errorMsg}
                </p>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  Nombre o Razón Social de la Empresa *
                </label>
                <div className="relative">
                  <Building2 className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={storeName}
                    onChange={(e) => setStoreName(e.target.value)}
                    required
                    autoFocus
                    placeholder="Ej. Inversiones Mi Comercio, C.A."
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-10 pr-3 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                    RIF / Documento Fiscal *
                  </label>
                  <input
                    type="text"
                    value={storeRif}
                    onChange={(e) => setStoreRif(e.target.value)}
                    required
                    placeholder="Ej. J-12345678-9"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                    Teléfono
                  </label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={storePhone}
                      onChange={(e) => setStorePhone(e.target.value)}
                      placeholder="Ej. 0414-0000000"
                      className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-10 pr-3 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  Dirección del Comercio
                </label>
                <div className="relative">
                  <MapPin className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={storeAddress}
                    onChange={(e) => setStoreAddress(e.target.value)}
                    placeholder="Ej. Av. Principal, Local 01, Ciudad"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-10 pr-3 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                    Tasa BCV (Bs. / USD)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={bcvRate}
                      onChange={(e) => setBcvRate(e.target.value)}
                      className="font-mono-num w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={isSyncingRate}
                      onClick={() => void handleSyncBcv()}
                      title="Consultar tasa oficial BCV"
                      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-slate-100 px-3 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-60 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <RefreshCw className={`h-4 w-4 ${isSyncingRate ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                    N° de Caja (Esta terminal)
                  </label>
                  <input
                    type="text"
                    value={cashRegisterNumber}
                    onChange={(e) => setCashRegisterNumber(e.target.value)}
                    placeholder="01"
                    className="font-mono-num w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <p className="rounded-xl bg-slate-100 p-3 text-[11px] leading-relaxed text-slate-600 dark:bg-slate-900/70 dark:text-slate-300">
                Tu inventario iniciará completamente vacío para que cargues tus productos manualmente o desde un archivo
                CSV. Los datos de empresa, usuarios y existencias se sincronizan automáticamente en paralelo con Supabase.
              </p>

              <button
                type="submit"
                disabled={isSaving}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-4 py-3 text-sm font-extrabold text-white shadow-lg transition hover:opacity-95 disabled:opacity-60"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Guardando empresa en Supabase...</span>
                  </>
                ) : (
                  <span>Registrar Empresa y Comenzar</span>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
