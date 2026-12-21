import React from 'react';
import { AboutAppModal } from './components/AboutAppModal';
import { AppShell } from './components/AppShell';
import { AssistantChatModal } from './components/AssistantChatModal';
import { DebtsAndRemindersModal } from './components/DebtsAndRemindersModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InventoryAlertsModal } from './components/InventoryAlertsModal';
import { InvoiceOcrModal } from './components/InvoiceOcrModal';
import { LicenseModal } from './components/LicenseModal';
import { ToastContainer } from './components/ToastContainer';
import { PosProvider, usePos } from './context/PosContext';
import { CasheaScreen } from './screens/CasheaScreen';
import { CompanySetupScreen } from './screens/CompanySetupScreen';
import { CustomersScreen } from './screens/CustomersScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { DeliveryNotesScreen } from './screens/DeliveryNotesScreen';
import { ExpensesScreen } from './screens/ExpensesScreen';
import { HomeModulesScreen } from './screens/HomeModulesScreen';
import { InventoryScreen } from './screens/InventoryScreen';
import { InvoicesScreen } from './screens/InvoicesScreen';
import { LoginScreen } from './screens/LoginScreen';
import { OrdersScreen } from './screens/OrdersScreen';
import { PosScreen } from './screens/PosScreen';
import { PosTerminalRecordsScreen } from './screens/PosTerminalRecordsScreen';
import { QuotesScreen } from './screens/QuotesScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SmartListScreen } from './screens/SmartListScreen';
import { SummaryScreen } from './screens/SummaryScreen';
import { SuppliersScreen } from './screens/SuppliersScreen';
import { UsersScreen } from './screens/UsersScreen';
import { WithholdingsScreen } from './screens/WithholdingsScreen';

const MainRouter: React.FC = () => {
  const {
    state,
    currentUser,
    activeRoute,
    isFirebaseAuthReady,
    isCompanyProfileLoaded,
    licenseAccessState,
    authGateError,
  } = usePos();

  if (
    !isFirebaseAuthReady ||
    (licenseAccessState === 'CHECKING' && !authGateError) ||
    (licenseAccessState === 'GRANTED' && !isCompanyProfileLoaded)
  ) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--app-bg)] p-6 text-[var(--app-on-bg)]">
        <div className="w-full max-w-sm rounded-3xl border border-slate-300/70 bg-white/95 p-8 text-center shadow-xl dark:border-slate-700/80 dark:bg-[#1E2D48]/95">
          <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-indigo-500 border-t-transparent" />
          <h2 className="text-base font-extrabold">
            {licenseAccessState === 'GRANTED'
              ? 'Cargando datos de la empresa...'
              : 'Verificando sesión y licencia...'}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-300">
            Sincronizando con Supabase
          </p>
        </div>
        <ToastContainer />
      </div>
    );
  }

  if (licenseAccessState !== 'GRANTED' || !currentUser) {
    return (
      <>
        <LoginScreen />
        <AboutAppModal />
        <ToastContainer />
      </>
    );
  }

  if (!state.settings.companyRegistered || !state.settings.storeName.trim()) {
    return (
      <>
        <CompanySetupScreen />
        <AboutAppModal />
        <ToastContainer />
      </>
    );
  }

  const renderScreen = () => {
    switch (activeRoute) {
      case 'home':
        return <HomeModulesScreen />;
      case 'pos':
        return <PosScreen />;
      case 'orders':
        return <OrdersScreen />;
      case 'quotes':
        return <QuotesScreen />;
      case 'delivery_notes':
        return <DeliveryNotesScreen />;
      case 'invoices':
        return <InvoicesScreen />;
      case 'inventory':
        return <InventoryScreen />;
      case 'smartlist':
        return <SmartListScreen />;
      case 'withholdings':
        return <WithholdingsScreen />;
      case 'suppliers':
        return <SuppliersScreen />;
      case 'customers':
        return <CustomersScreen />;
      case 'pos_terminals':
        return <PosTerminalRecordsScreen />;
      case 'expenses':
        return <ExpensesScreen />;
      case 'cashea':
        return <CasheaScreen />;
      case 'dashboard':
        return <DashboardScreen />;
      case 'summary':
        return <SummaryScreen />;
      case 'users':
        return <UsersScreen />;
      case 'settings':
        return <SettingsScreen />;
      default:
        return <HomeModulesScreen />;
    }
  };

  return (
    <>
      <AppShell>{renderScreen()}</AppShell>
      <AssistantChatModal />
      <InvoiceOcrModal />
      <LicenseModal />
      <AboutAppModal />
      <DebtsAndRemindersModal />
      <InventoryAlertsModal />
      <ToastContainer />
    </>
  );
};

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <PosProvider>
        <MainRouter />
      </PosProvider>
    </ErrorBoundary>
  );
};

export default App;
