import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudDownload,
  CloudUpload,
  HardDrive,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { usePos } from '../context/PosContext';

interface SuperuserMasterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SuperuserMasterModal: React.FC<SuperuserMasterModalProps> = ({ isOpen, onClose }) => {
  const {
    state,
    updateSettings,
    wipeAppData,
    firebaseUser,
    hasDriveToken,
    driveSyncStatus,
    driveLastSyncedAt,
    driveFileMeta,
    syncCajaPosToDriveNow,
    restoreCajaPosFromDrive,
    loginWithGoogleAdmin,
    notify,
    isGlobalAdmin,
    adminLicensesList,
    saveAccountLicenseAdmin,
    deleteAccountLicenseAdmin,
  } = usePos();

  const [tab, setTab] = useState<'LOCAL' | 'CLOUD_LICENSES'>('LOCAL');
  const [licenseType, setLicenseType] = useState(state.settings.licenseType);
  const [licenseKey, setLicenseKey] = useState(state.settings.licenseKey);
  const [maxProducts, setMaxProducts] = useState(String(state.settings.maxProductsLimit));
  const [maxInvoices, setMaxInvoices] = useState(String(state.settings.maxDailyInvoicesLimit));
  const [maxTrialDays, setMaxTrialDays] = useState(String(state.settings.maxTrialDays || 15));
  const [clientEmail, setClientEmail] = useState(state.settings.licensedClientEmail || firebaseUser?.email || '');
  const [confirmWipeModal, setConfirmWipeModal] = useState(false);

  // Cloud License Form
  const [cloudEmail, setCloudEmail] = useState('');
  const [cloudPlan, setCloudPlan] = useState<'NONE' | '1_MONTH' | '3_MONTHS' | '6_MONTHS' | '1_YEAR' | '5_YEARS' | 'LIFETIME' | 'CUSTOM'>('1_MONTH');
  const [cloudActive, setCloudActive] = useState(true);
  const [cloudAssistantMode, setCloudAssistantMode] = useState<'OFF' | 'LOCAL' | 'TEXT' | 'LIVE'>('TEXT');
  const [cloudOrdersEnabled, setCloudOrdersEnabled] = useState(true);
  const [cloudCatalogEnabled, setCloudCatalogEnabled] = useState(true);
  const [cloudMaxDevices, setCloudMaxDevices] = useState('3');
  const [cloudNotes, setCloudNotes] = useState('');

  if (!isOpen) return null;

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      licenseType,
      licenseKey: licenseKey.trim(),
      maxProductsLimit: Math.max(1, Number(maxProducts) || 10),
      maxDailyInvoicesLimit: Math.max(1, Number(maxInvoices) || 5),
      maxTrialDays: Math.max(1, Number(maxTrialDays) || 15),
      licensedClientEmail: clientEmail.trim(),
    });
    notify('Configuración Master Actualizada', 'Límites de cliente, tiempo y licencias guardados correctamente.', 'success');
  };

  const handleSaveCloudLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudEmail.trim()) return;
    const now = Date.now();
    const monthsMap: Record<string, number> = {
      NONE: 0,
      '1_MONTH': 1,
      '3_MONTHS': 3,
      '6_MONTHS': 6,
      '1_YEAR': 12,
      '5_YEARS': 60,
      LIFETIME: 0,
      CUSTOM: 1,
    };
    const durationMonths = monthsMap[cloudPlan] ?? 0;
    const fullTime = cloudPlan === 'LIFETIME';
    const expiryTimestampMs = fullTime || durationMonths === 0 ? 0 : now + durationMonths * 30 * 86400000;

    await saveAccountLicenseAdmin({
      email: cloudEmail.trim().toLowerCase(),
      ownerUid: '',
      active: cloudActive,
      status: cloudActive ? 'ACTIVE' : 'DISABLED',
      planCode: cloudPlan,
      planLabel: cloudPlan === 'LIFETIME' ? 'Vitalicia' : cloudPlan.replace('_', ' '),
      durationMonths,
      activatedAtMs: now,
      expiryTimestampMs,
      unlimitedInventory: cloudActive,
      customProductLimit: cloudActive ? 999999 : 10,
      unlimitedDailyInvoices: cloudActive,
      customDailyInvoiceLimit: cloudActive ? 999999 : 5,
      maxDevices: Math.min(100, Math.max(1, Number(cloudMaxDevices) || 1)),
      fullTime,
      notes: cloudNotes.trim(),
      updatedByEmail: firebaseUser?.email || '',
      assistantMode: cloudAssistantMode,
      assistantWebSearch: cloudAssistantMode === 'TEXT' || cloudAssistantMode === 'LIVE',
      assistantDailyTurns: cloudAssistantMode === 'OFF' ? 0 : 100,
      assistantDailyLiveMinutes: cloudAssistantMode === 'LIVE' ? 30 : 0,
      assistantTurnsPerMinute: 10,
      assistantRoles: 'ADMIN,SUPERVISOR',
      assistantWhenExhausted: 'LOCAL',
      ordersEnabled: cloudOrdersEnabled,
      ordersLabel: 'Pedidos',
      ordersRoles: 'ADMIN,SUPERVISOR,CASHIER',
      catalogEnabled: cloudCatalogEnabled,
      catalogLabel: 'SmartList286',
      catalogRoles: 'ADMIN,SUPERVISOR',
    });
    setCloudEmail('');
    setCloudNotes('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md">
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col rounded-3xl border border-indigo-500/40 bg-white shadow-2xl dark:border-indigo-500/30 dark:bg-[#1E2D48]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-700">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-md">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                Panel Master de Superusuario
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Control de licencias locales y cloud (account_licenses), límites, respaldos y vaciado.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 border-b border-slate-200 px-6 py-2.5 text-xs dark:border-slate-700">
          <button
            type="button"
            onClick={() => setTab('LOCAL')}
            className={`rounded-xl px-3.5 py-1.5 font-bold ${
              tab === 'LOCAL'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            Ajustes & Respaldo
          </button>
          <button
            type="button"
            onClick={() => setTab('CLOUD_LICENSES')}
            className={`rounded-xl px-3.5 py-1.5 font-bold ${
              tab === 'CLOUD_LICENSES'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            Licencias Cloud ({adminLicensesList.length})
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 space-y-6 overflow-y-auto p-6 text-xs">
          {tab === 'CLOUD_LICENSES' ? (
            <div className="space-y-4">
              {!isGlobalAdmin ? (
                <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-200">
                  Inicia sesión con Google usando la cuenta administradora global de licencias o un UID registrado en{' '}
                  <code className="font-mono">/admins/&#123;uid&#125;</code> para gestionar <code className="font-mono">account_licenses</code>.
                </div>
              ) : (
                <>
                  <form
                    onSubmit={handleSaveCloudLicense}
                    className="grid gap-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2 dark:border-slate-700 dark:bg-slate-900/50"
                  >
                    <input
                      type="email"
                      required
                      value={cloudEmail}
                      onChange={(e) => setCloudEmail(e.target.value)}
                      placeholder="correo@cliente.com"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
                    />
                    <select
                      value={cloudPlan}
                      onChange={(e) => setCloudPlan(e.target.value as typeof cloudPlan)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
                    >
                      <option value="1_MONTH">1 Mes</option>
                      <option value="3_MONTHS">3 Meses</option>
                      <option value="6_MONTHS">6 Meses</option>
                      <option value="1_YEAR">1 Año</option>
                      <option value="5_YEARS">5 Años</option>
                      <option value="LIFETIME">Vitalicia (LIFETIME)</option>
                      <option value="NONE">Sin Plan (NONE)</option>
                    </select>
                    <select
                      value={cloudAssistantMode}
                      onChange={(e) => setCloudAssistantMode(e.target.value as typeof cloudAssistantMode)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 dark:border-slate-600 dark:bg-slate-800"
                    >
                      <option value="OFF">IA Oli: OFF</option>
                      <option value="LOCAL">IA Oli: LOCAL</option>
                      <option value="TEXT">IA Oli: TEXT</option>
                      <option value="LIVE">IA Oli: LIVE</option>
                    </select>
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={cloudMaxDevices}
                      onChange={(e) => setCloudMaxDevices(e.target.value)}
                      placeholder="Máx dispositivos"
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono dark:border-slate-600 dark:bg-slate-800"
                    />
                    <div className="flex flex-wrap gap-3 sm:col-span-2">
                      <label className="flex items-center gap-1.5 font-semibold">
                        <input type="checkbox" checked={cloudActive} onChange={(e) => setCloudActive(e.target.checked)} />
                        Activa
                      </label>
                      <label className="flex items-center gap-1.5 font-semibold">
                        <input type="checkbox" checked={cloudOrdersEnabled} onChange={(e) => setCloudOrdersEnabled(e.target.checked)} />
                        Pedidos (ordersEnabled)
                      </label>
                      <label className="flex items-center gap-1.5 font-semibold">
                        <input type="checkbox" checked={cloudCatalogEnabled} onChange={(e) => setCloudCatalogEnabled(e.target.checked)} />
                        SmartList286 (catalogEnabled)
                      </label>
                    </div>
                    <input
                      type="text"
                      value={cloudNotes}
                      onChange={(e) => setCloudNotes(e.target.value)}
                      placeholder="Notas internas..."
                      className="rounded-xl border border-slate-300 bg-white px-3 py-2 sm:col-span-2 dark:border-slate-600 dark:bg-slate-800"
                    />
                    <div className="flex justify-end sm:col-span-2">
                      <button type="submit" className="rounded-xl bg-indigo-600 px-4 py-2 font-bold text-white hover:bg-indigo-700">
                        Guardar en Firestore
                      </button>
                    </div>
                  </form>

                  <div className="space-y-2">
                    {adminLicensesList.map((lic) => (
                      <div
                        key={lic.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/70"
                      >
                        <div>
                          <p className="font-bold">{lic.email}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-300">
                            {lic.status} • {lic.planCode} • IA: {lic.assistantMode} • Pedidos:{' '}
                            {lic.ordersEnabled ? 'Sí' : 'No'} • SmartList: {lic.catalogEnabled ? 'Sí' : 'No'} • Disp:{' '}
                            {lic.maxDevices ?? 1}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setCloudEmail(lic.email);
                              setCloudPlan(lic.planCode);
                              setCloudActive(lic.active);
                              setCloudAssistantMode(lic.assistantMode);
                              setCloudOrdersEnabled(lic.ordersEnabled);
                              setCloudCatalogEnabled(Boolean(lic.catalogEnabled));
                              setCloudMaxDevices(String(lic.maxDevices ?? 1));
                              setCloudNotes(lic.notes || '');
                            }}
                            className="rounded-lg border border-indigo-500/40 px-2.5 py-1 font-bold text-indigo-600 dark:text-sky-300"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteAccountLicenseAdmin(lic.id)}
                            className="rounded-lg border border-rose-500/40 px-2.5 py-1 font-bold text-rose-600 dark:text-rose-300"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
          {/* Form: License & Client Limits */}
          <form onSubmit={handleSaveConfig} className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 dark:border-slate-700 dark:bg-slate-900/50">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-700">
              <KeyRound className="h-4 w-4 text-indigo-500" />
              <h4 className="font-extrabold text-slate-800 dark:text-slate-200">
                Control de Licencia y Límites de Uso del Cliente
              </h4>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-bold text-slate-600 dark:text-slate-300">Tipo de Licencia</label>
                <select
                  value={licenseType}
                  onChange={(e) => setLicenseType(e.target.value as any)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="FREE_TRIAL">Prueba Gratuita (Free Trial)</option>
                  <option value="STANDARD">Licencia Estándar (Standard)</option>
                  <option value="PRO_LIFETIME">Pro Vitalicia (Lifetime)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-bold text-slate-600 dark:text-slate-300">Clave de Activación</label>
                <input
                  type="text"
                  value={licenseKey}
                  onChange={(e) => setLicenseKey(e.target.value)}
                  placeholder="Ej. SP286-PRO-9999"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-bold text-slate-600 dark:text-slate-300">
                  Límite Máx. Productos en Inventario
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxProducts}
                  onChange={(e) => setMaxProducts(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-bold text-slate-600 dark:text-slate-300">
                  Límite Máx. Facturas Diarias
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxInvoices}
                  onChange={(e) => setMaxInvoices(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block font-bold text-slate-600 dark:text-slate-300">
                  Tiempo Máximo de Uso / Vigencia (Días)
                </label>
                <input
                  type="number"
                  min="1"
                  value={maxTrialDays}
                  onChange={(e) => setMaxTrialDays(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block font-bold text-slate-600 dark:text-slate-300">
                    Correo Autorizado del Cliente (Google)
                  </label>
                  {firebaseUser?.email && (
                    <button
                      type="button"
                      onClick={() => setClientEmail(firebaseUser.email || '')}
                      className="text-[10px] font-bold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Copiar de Google ({firebaseUser.email})
                    </button>
                  )}
                </div>
                <input
                  type="email"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                  placeholder="ej. cliente@gmail.com"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-semibold text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                className="rounded-xl bg-indigo-600 px-4 py-2 font-extrabold text-white hover:bg-indigo-700 shadow-md"
              >
                Guardar Licencia y Límites
              </button>
            </div>
          </form>

          {/* Google & Google Drive Client Backup Status */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-5 dark:border-slate-700 dark:bg-slate-900/50">
            <div className="flex items-center gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-700">
              <HardDrive className="h-4 w-4 text-emerald-500" />
              <h4 className="font-extrabold text-slate-800 dark:text-slate-200">
                Gestión de Correo del Cliente y Respaldo Google Drive (`cajapos.json`)
              </h4>
            </div>

            <div className="grid gap-2 text-slate-600 dark:text-slate-300">
              <div className="flex justify-between rounded-lg bg-white p-2.5 dark:bg-slate-800">
                <span className="font-semibold">Correo Asignado al Cliente:</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-100">
                  {state.settings.licensedClientEmail || 'Sin correo asignado aún'}
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-white p-2.5 dark:bg-slate-800">
                <span className="font-semibold">Cuenta Google en Sesión:</span>
                <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                  {firebaseUser?.email || firebaseUser?.displayName || 'No conectado en esta sesión'}
                </span>
              </div>
              <div className="flex justify-between rounded-lg bg-white p-2.5 dark:bg-slate-800">
                <span className="font-semibold">Token Google Drive:</span>
                <span className={`font-bold ${hasDriveToken ? 'text-emerald-600' : 'text-amber-500'}`}>
                  {hasDriveToken ? 'Autorizado (Activo)' : 'No autorizado'}
                </span>
              </div>
              {driveFileMeta && (
                <div className="flex justify-between rounded-lg bg-white p-2.5 dark:bg-slate-800">
                  <span className="font-semibold">Archivo `cajapos.json` Drive:</span>
                  <span className="font-mono text-emerald-600">
                    Sincronizado ({driveLastSyncedAt ? new Date(driveLastSyncedAt).toLocaleString() : 'OK'})
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              {!hasDriveToken ? (
                <button
                  type="button"
                  onClick={() => void loginWithGoogleAdmin()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 font-bold text-white hover:bg-indigo-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Vincular Google Drive del Cliente
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={driveSyncStatus === 'SYNCING'}
                    onClick={() => void syncCajaPosToDriveNow(false)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    <CloudUpload className="h-3.5 w-3.5" />
                    Forzar Respaldo a Drive (`cajapos.json`)
                  </button>
                  <button
                    type="button"
                    disabled={driveSyncStatus === 'SYNCING'}
                    onClick={() => void restoreCajaPosFromDrive()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 font-bold text-white hover:bg-sky-700 disabled:opacity-60"
                  >
                    <CloudDownload className="h-3.5 w-3.5" />
                    Restaurar desde Drive
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Master Wipe (Vaciado Master) */}
          <div className="space-y-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-5 dark:border-rose-500/40 dark:bg-rose-950/30">
            <div className="flex items-center gap-2 border-b border-rose-200 pb-2.5 dark:border-rose-900/40">
              <Trash2 className="h-5 w-5 text-rose-500" />
              <h4 className="font-extrabold text-rose-700 dark:text-rose-300">
                Vaciado Master de la Aplicación (Factory Reset)
              </h4>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Esta función elimina absolutamente todo el inventario, ventas, facturas, gastos y clientes del comercio. La app quedará limpia como en su primer uso. Acción exclusiva del superusuario master.
            </p>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setConfirmWipeModal(true)}
                className="rounded-xl bg-rose-600 px-4 py-2.5 font-extrabold text-white hover:bg-rose-700 shadow-md"
              >
                Ejecutar Vaciado Master
              </button>
            </div>
          </div>
            </>
          )}
        </div>
      </div>

      {/* Confirmation Modal for Master Wipe */}
      {confirmWipeModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-rose-500/50 bg-white p-5 shadow-2xl dark:border-rose-500/50 dark:bg-[#1E2D48]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-6 w-6 shrink-0 text-rose-500" />
              <div>
                <h4 className="text-sm font-extrabold text-rose-600 dark:text-rose-400">
                  ¿Confirmas el Vaciado Master Absoluto?
                </h4>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  Se borrarán todos los datos comerciales, inventario, ventas y registros. Esta operación es irreversible.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmWipeModal(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 font-bold text-xs dark:border-slate-600"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  wipeAppData();
                  setConfirmWipeModal(false);
                  onClose();
                }}
                className="rounded-xl bg-rose-600 px-4 py-2 font-extrabold text-xs text-white hover:bg-rose-700 shadow-md"
              >
                Sí, Vaciar Todo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
