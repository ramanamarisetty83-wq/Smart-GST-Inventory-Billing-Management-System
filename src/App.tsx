import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Boxes,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DashboardPage } from './pages/DashboardPage';
import { ProductsPage } from './pages/ProductsPage';
import { InventoryPage } from './pages/InventoryPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { SalesPage } from './pages/SalesPage';
import { GstBillingPage } from './pages/GstBillingPage';
import { CustomersPage } from './pages/CustomersPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { ReportsPage } from './pages/ReportsPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { SettingsPage } from './pages/SettingsPage';
import { formatINR } from './utils/gst';

type NavId =
  | 'dashboard'
  | 'products'
  | 'inventory'
  | 'purchases'
  | 'sales'
  | 'gst-billing'
  | 'customers'
  | 'suppliers'
  | 'reports'
  | 'expenses'
  | 'settings';

const NAV_ITEMS: { id: NavId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'products', label: 'Products', icon: Package },
  { id: 'inventory', label: 'Inventory', icon: Boxes },
  { id: 'purchases', label: 'Purchases', icon: ShoppingBag },
  { id: 'sales', label: 'Sales', icon: ShoppingCart },
  { id: 'gst-billing', label: 'GST Billing', icon: Receipt },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'suppliers', label: 'Suppliers', icon: Truck },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'expenses', label: 'Expenses', icon: Wallet },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const WorkspaceShell: React.FC = () => {
  const {
    authReady,
    user,
    authorized,
    authError,
    role,
    loadingData,
    business,
    products,
    customers,
    suppliers,
    sales,
    purchases,
    toasts,
    dismissToast,
    signIn,
    signOutUser,
  } = useApp();

  const [activeTab, setActiveTab] = useState<NavId>('dashboard');
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [showNotifPanel, setShowNotifPanel] = useState(false);

  const notifications = useMemo(() => {
    const list: { id: string; title: string; detail: string; target: NavId; severity: 'red' | 'amber' }[] = [];
    const outOfStock = products.filter((p) => p.active && p.currentStock <= 0);
    const lowStock = products.filter((p) => p.active && p.currentStock > 0 && p.currentStock <= p.minStockLevel);
    const overdueCust = customers.filter((c) => c.pendingBalance > 0);
    const dueSup = suppliers.filter((s) => s.outstandingBalance > 0);

    outOfStock.slice(0, 4).forEach((p) =>
      list.push({
        id: `oos_${p.id}`,
        title: `Out of Stock: ${p.name}`,
        detail: `${p.productCode} · Available: ${p.currentStock} ${p.unit}`,
        target: 'inventory',
        severity: 'red',
      })
    );
    lowStock.slice(0, 4).forEach((p) =>
      list.push({
        id: `low_${p.id}`,
        title: `Low Stock: ${p.name}`,
        detail: `${p.currentStock} ${p.unit} remaining (Min ${p.minStockLevel})`,
        target: 'inventory',
        severity: 'amber',
      })
    );
    if (overdueCust.length > 0) {
      const totalRec = overdueCust.reduce((s, c) => s + c.pendingBalance, 0);
      list.push({
        id: 'cust_due',
        title: `${overdueCust.length} Customer Receivable(s)`,
        detail: `Total pending: ${formatINR(totalRec)}`,
        target: 'customers',
        severity: 'amber',
      });
    }
    if (dueSup.length > 0) {
      const totalPay = dueSup.reduce((s, x) => s + x.outstandingBalance, 0);
      list.push({
        id: 'sup_due',
        title: `${dueSup.length} Supplier Payable(s)`,
        detail: `Outstanding: ${formatINR(totalPay)}`,
        target: 'suppliers',
        severity: 'amber',
      });
    }
    return list;
  }, [products, customers, suppliers]);

  const searchResults = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    if (!q) return [];
    const results: { label: string; sub: string; tab: NavId; saleId?: string }[] = [];

    products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.productCode.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q)
      )
      .slice(0, 4)
      .forEach((p) =>
        results.push({
          label: p.name,
          sub: `Product · ${p.productCode} · Stock ${p.currentStock} ${p.unit}`,
          tab: 'products',
        })
      );

    sales
      .filter((s) => s.invoiceNumber.toLowerCase().includes(q) || s.customerName.toLowerCase().includes(q))
      .slice(0, 4)
      .forEach((s) =>
        results.push({
          label: s.invoiceNumber,
          sub: `Invoice · ${s.customerName} · ${formatINR(s.grandTotal)}`,
          tab: 'gst-billing',
          saleId: s.id,
        })
      );

    customers
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q))
      .slice(0, 3)
      .forEach((c) =>
        results.push({
          label: c.name,
          sub: `Customer · Due ${formatINR(c.pendingBalance)}`,
          tab: 'customers',
        })
      );

    suppliers
      .filter((s) => s.name.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((s) =>
        results.push({
          label: s.name,
          sub: `Supplier · Payable ${formatINR(s.outstandingBalance)}`,
          tab: 'suppliers',
        })
      );

    purchases
      .filter((p) => p.purchaseNumber.toLowerCase().includes(q) || p.supplierInvoiceNo.toLowerCase().includes(q))
      .slice(0, 3)
      .forEach((p) =>
        results.push({
          label: p.purchaseNumber,
          sub: `Purchase · ${p.supplierName} · ${formatINR(p.grandTotal)}`,
          tab: 'purchases',
        })
      );

    return results.slice(0, 10);
  }, [globalQuery, products, sales, customers, suppliers, purchases]);

  if (!authReady || loadingData) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6 text-slate-900">
        <div className="text-center space-y-3">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-slate-600">Loading workspace...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-2xl w-full bg-white border border-slate-200 rounded-md overflow-hidden grid grid-cols-1 md:grid-cols-2">
          <div className="bg-slate-900 text-white p-8 flex flex-col justify-between border-t-4 border-t-blue-600">
            <div className="space-y-3">
              <p className="text-xs font-medium text-blue-300 tracking-wide">
                Andhra Pradesh · GST State Code 37
              </p>
              <h1 className="text-2xl font-semibold tracking-tight text-white">JP Traders</h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                Complete GST inventory, multi-variant billing, purchase tracking, and financial reporting workspace.
              </p>
            </div>
            <p className="text-xs text-slate-400 pt-8">
              Regular GST Registration · INR (₹)
            </p>
          </div>
          <div className="p-8 flex flex-col justify-center space-y-6">
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-slate-900">Sign in</h2>
              <p className="text-sm text-slate-600">
                Use your authorized Google account to access JP Traders.
              </p>
            </div>
            <button
              type="button"
              onClick={signIn}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors cursor-pointer"
            >
              Sign in with Google
            </button>
            <p className="text-xs text-slate-500">
              Protected by role-based access control.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-8 space-y-5">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold text-slate-900">
              {authError ? 'Unable to Verify Access' : 'Access Pending Approval'}
            </h2>
            <p className="text-sm text-slate-600 break-words leading-relaxed">
              {authError
                ? `Signed in as ${user.email}, but access verification failed: ${authError}`
                : (
                  <>
                    You are signed in as <span className="font-medium text-slate-900">{user.email}</span>, which is not yet authorized in JP Traders. Ask an Administrator to invite your email under Settings → Team &amp; Roles.
                  </>
                )}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {authError && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 bg-white rounded-md hover:bg-slate-50 transition-colors"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={signOutUser}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navigate = (tab: string) => {
    setActiveTab(tab as NavId);
    setMobileOpen(false);
  };

  const openInvoice = (saleId: string) => {
    setSelectedSaleId(saleId);
    setActiveTab('gst-billing');
  };

  const formatRoleLabel = (r: string) =>
    r.charAt(0).toUpperCase() + r.slice(1).toLowerCase();

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-600">
      {/* Mobile Sidebar Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/35 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Solid Dark Navy Executive Sidebar */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-50 w-60 bg-slate-900 text-slate-300 flex flex-col transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 h-16 border-b border-slate-800 flex items-center justify-between border-t-4 border-t-blue-600">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white tracking-tight truncate">
              {business.businessName}
            </p>
            <p className="text-xs text-slate-400 truncate">
              {business.registrationState} ({business.gstStateCode}) · FY {business.financialYear}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap text-left ${
                  active
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 space-y-3">
          <div className="text-xs space-y-0.5">
            <p className="font-medium text-white truncate">{user.displayName || user.email}</p>
            <p className="text-blue-300">{formatRoleLabel(role)} Account</p>
          </div>
          <button
            type="button"
            onClick={signOutUser}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-md hover:bg-slate-700 hover:text-white transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0 bg-slate-50">
        {/* Clean Single-Row Top Bar */}
        <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 max-w-md">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder="Search products, invoices, parties..."
                className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
              />
              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-md divide-y divide-slate-100 z-40 max-h-80 overflow-y-auto">
                  {searchResults.map((res, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        if (res.saleId) setSelectedSaleId(res.saleId);
                        setActiveTab(res.tab);
                        setGlobalQuery('');
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50 transition-colors"
                    >
                      <p className="text-sm font-medium text-slate-900">{res.label}</p>
                      <p className="text-xs text-slate-500">{res.sub}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-4 relative shrink-0">
            <button
              type="button"
              onClick={() => setShowNotifPanel((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
              aria-label="Alerts"
            >
              <Bell className="w-4 h-4" />
              <span>Alerts</span>
              {notifications.length > 0 && (
                <span className="font-mono-tabular text-red-600 font-semibold">
                  ({notifications.length})
                </span>
              )}
            </button>

            {showNotifPanel && (
              <div className="absolute right-0 top-11 w-80 bg-white border border-slate-200 rounded-md z-40 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">Alerts</span>
                  <button
                    type="button"
                    onClick={() => setShowNotifPanel(false)}
                    className="text-slate-400 hover:text-slate-700"
                    aria-label="Close alerts"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">No active alerts.</div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => {
                          navigate(n.target);
                          setShowNotifPanel(false);
                        }}
                        className="w-full px-4 py-3 text-left hover:bg-slate-50 transition-colors"
                      >
                        <p
                          className={`text-xs font-medium ${
                            n.severity === 'red' ? 'text-red-600' : 'text-orange-600'
                          }`}
                        >
                          {n.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">{n.detail}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Active Module Viewport */}
        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-8 max-w-[1440px] w-full mx-auto">
          {activeTab === 'dashboard' && <DashboardPage onNavigate={navigate} />}
          {activeTab === 'products' && <ProductsPage />}
          {activeTab === 'inventory' && <InventoryPage />}
          {activeTab === 'purchases' && <PurchasesPage />}
          {activeTab === 'sales' && <SalesPage onOpenInvoice={openInvoice} />}
          {activeTab === 'gst-billing' && <GstBillingPage initialSaleId={selectedSaleId} />}
          {activeTab === 'customers' && <CustomersPage />}
          {activeTab === 'suppliers' && <SuppliersPage />}
          {activeTab === 'reports' && <ReportsPage />}
          {activeTab === 'expenses' && <ExpensesPage />}
          {activeTab === 'settings' && <SettingsPage />}
        </main>
      </div>

      {/* Toast Stack */}
      <div className="no-print fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto px-4 py-3 rounded-md border flex items-center justify-between gap-3 text-sm ${
              t.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : t.type === 'success'
                ? 'bg-green-50 border-green-200 text-green-700'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <span>{t.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="text-slate-500 hover:text-slate-900"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <WorkspaceShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
