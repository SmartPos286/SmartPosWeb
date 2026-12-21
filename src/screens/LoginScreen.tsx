import React, { useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Lock,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { usePos } from '../context/PosContext';
import { SmartPos286Logo } from '../components/SmartPos286Logo';

export const LoginScreen: React.FC = () => {
  const {
    state,
    login,
    registerFirstAdminUser,
    toggleTheme,
    setIsAboutOpen,
    firebaseUser,
    accountLicense,
    isGlobalAdmin,
    licenseAccessState,
    isVerifyingLicense,
    authGateError,
    signInWithGoogleLicenseGate,
    signOutGoogleLicenseGate,
  } = usePos();

  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  const isLicenseVerified = licenseAccessState === 'GRANTED' && Boolean(firebaseUser);
  const needsFirstAdminSetup = isLicenseVerified && state.users.length === 0;

  const handleSubmitPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (needsFirstAdminSetup) {
      const res = registerFirstAdminUser(username, pin);
      setSetupError(res.ok ? null : res.error || 'No se pudo crear el administrador.');
      return;
    }
    login(username, pin);
  };

  const expiryLabel = accountLicense
    ? accountLicense.fullTime || accountLicense.expiryTimestampMs === 0
      ? 'Vitalicia / Sin vencimiento'
      : `Vence: ${new Date(accountLicense.expiryTimestampMs).toLocaleDateString('es-VE')}`
    : isGlobalAdmin
      ? 'Acceso completo de administración'
      : '';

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

      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-300/70 bg-white/95 shadow-2xl backdrop-blur-md dark:border-slate-700/80 dark:bg-[#1E2D48]/95">
        {/* Hero Brand Header */}
        <div className="bg-gradient-to-br from-[#17284A] via-[#1E1B4B] to-[#4338CA] px-6 py-7 text-center text-white">
          <div className="mx-auto mb-3 flex h-20 w-20 items-center justify-center rounded-2xl bg-white/10 shadow-inner">
            <SmartPos286Logo size={68} />
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">SmartPOS286</h1>
          <p className="mt-1 text-xs text-sky-200">
            Facturación Multimoneda ($ / Bs.) • Control Comercial e IA
          </p>
          <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1 text-[11px] font-semibold text-white/90">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
            <span>{isLicenseVerified ? state.settings.storeName : 'Acceso protegido con licencia'}</span>
          </div>
        </div>

        {/* Step 1: Mandatory Google Sign-In & License Verification */}
        {!isLicenseVerified ? (
          <div className="space-y-4 p-6">
            <div className="space-y-1 text-center">
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                Inicio de Sesión Obligatorio
              </h2>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-300">
                Inicia sesión con tu cuenta de Google autorizada. Validaremos automáticamente tu licencia en Firestore antes de permitir el ingreso.
              </p>
            </div>

            {authGateError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-200"
              >
                <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
                <div className="space-y-1">
                  <p className="font-extrabold">Acceso Denegado</p>
                  <p className="leading-relaxed">{authGateError}</p>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={isVerifyingLicense}
              onClick={() => void signInWithGoogleLicenseGate()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 px-4 py-3 text-sm font-extrabold text-white shadow-lg transition hover:opacity-95 disabled:opacity-60"
            >
              {isVerifyingLicense ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Verificando licencia...</span>
                </>
              ) : (
                <>
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#FFFFFF"
                      d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.92 2.29-1.97 3v2.48h3.18c1.86-1.71 2.93-4.24 2.93-7.24 0-.42-.04-.83-.1-1.22z"
                    />
                    <path
                      fill="#FFFFFF"
                      fillOpacity="0.88"
                      d="M12.17 22c2.66 0 4.89-.88 6.52-2.44l-3.18-2.48c-.88.59-2 .94-3.34.94-2.57 0-4.75-1.74-5.53-4.08H3.35v2.56C4.97 19.72 8.31 22 12.17 22z"
                    />
                    <path
                      fill="#FFFFFF"
                      fillOpacity="0.72"
                      d="M6.64 13.94a5.98 5.98 0 0 1 0-3.88V7.5H3.35a10 10 0 0 0 0 9l3.29-2.56z"
                    />
                    <path
                      fill="#FFFFFF"
                      fillOpacity="0.95"
                      d="M12.17 5.98c1.45 0 2.75.5 3.77 1.48l2.83-2.83C17.05 3.04 14.83 2 12.17 2 8.31 2 4.97 4.28 3.35 7.5l3.29 2.56c.78-2.34 2.96-4.08 5.53-4.08z"
                    />
                  </svg>
                  <span>{authGateError ? 'Intentar con otra cuenta Google' : 'Iniciar Sesión con Google'}</span>
                </>
              )}
            </button>

            <p className="text-center text-[11px] text-slate-400 dark:text-slate-400">
              Si tu cuenta no tiene una licencia activa, el sistema rechazará el inicio de sesión automáticamente.
            </p>
          </div>
        ) : (
          /* Step 2: License Verified -> Internal POS Operator PIN Login */
          <div className="space-y-4 p-6">
            <div className="flex items-start justify-between gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">
              <div className="flex min-w-0 items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0">
                  <p className="font-extrabold">
                    {isGlobalAdmin
                      ? 'Licencia Administrador Global'
                      : `Licencia Activa: ${accountLicense?.planLabel || accountLicense?.planCode}`}
                  </p>
                  <p className="truncate font-mono text-[11px] opacity-90">{firebaseUser?.email}</p>
                  {expiryLabel && <p className="text-[10px] opacity-80">{expiryLabel}</p>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void signOutGoogleLicenseGate()}
                title="Cambiar cuenta Google"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-600/30 px-2 py-1 text-[10px] font-bold hover:bg-emerald-500/15"
              >
                <LogOut className="h-3 w-3" />
                Salir
              </button>
            </div>

            <form onSubmit={handleSubmitPin} className="space-y-4">
              {needsFirstAdminSetup && (
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-800 dark:text-indigo-200">
                  <p className="font-extrabold">Configuración inicial</p>
                  <p className="mt-0.5 leading-relaxed">
                    No hay operadores locales registrados. Crea el usuario administrador inicial para esta caja.
                  </p>
                </div>
              )}

              {setupError && (
                <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-300">
                  {setupError}
                </p>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  {needsFirstAdminSetup ? 'Nuevo Usuario Administrador' : 'Usuario POS'}
                </label>
                <div className="relative">
                  <UserIcon className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    autoFocus
                    autoComplete="username"
                    placeholder={needsFirstAdminSetup ? 'Ej. gerente' : 'Escribe tu nombre de usuario'}
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-10 pr-3 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  {needsFirstAdminSetup ? 'PIN / Clave Inicial (mín. 4 caracteres)' : 'PIN / Clave'}
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                  <input
                    type={showPin ? 'text' : 'password'}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    required
                    autoComplete={needsFirstAdminSetup ? 'new-password' : 'current-password'}
                    placeholder="Ingresa tu PIN o clave"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50 py-2.5 pl-10 pr-10 text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((s) => !s)}
                    className="absolute right-3 top-2.5 rounded p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="min-h-[46px] w-full rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 py-3 text-sm font-extrabold text-white shadow-lg transition hover:opacity-95"
              >
                {needsFirstAdminSetup ? 'Crear Administrador e Ingresar' : 'Ingresar al Punto de Venta'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
