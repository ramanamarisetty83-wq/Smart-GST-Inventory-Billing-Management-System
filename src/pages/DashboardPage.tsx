import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, AlertTriangle, Package, TrendingUp } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatINR, round2, todayIsoDate } from '../utils/gst';

interface DashboardPageProps {
  onNavigate: (tab: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const { products, sales, purchases, customers, suppliers, stockMovements } = useApp();

  const today = todayIsoDate();
  const currentMonth = today.slice(0, 7);

  const metrics = useMemo(() => {
    const activeProducts = products.filter((p) => p.active);
    const totalAvailableStock = activeProducts.reduce((sum, p) => sum + (p.currentStock || 0), 0);
    const lowStockProducts = activeProducts.filter(
      (p) => p.currentStock > 0 && p.currentStock <= p.minStockLevel
    );
    const outOfStockProducts = activeProducts.filter((p) => p.currentStock <= 0);

    const activeSales = sales.filter((s) => s.status !== 'cancelled');
    const todaysSales = activeSales
      .filter((s) => s.invoiceDate === today)
      .reduce((sum, s) => sum + s.grandTotal, 0);

    const monthlyRevenue = activeSales
      .filter((s) => s.invoiceDate.startsWith(currentMonth))
      .reduce((sum, s) => sum + s.grandTotal, 0);

    const activePurchases = purchases.filter((p) => p.status !== 'cancelled');
    const todaysPurchases = activePurchases
      .filter((p) => p.purchaseDate === today)
      .reduce((sum, p) => sum + p.grandTotal, 0);

    const customerReceivable = customers.reduce((sum, c) => sum + Math.max(0, c.pendingBalance || 0), 0);
    const supplierPayable = suppliers.reduce((sum, s) => sum + Math.max(0, s.outstandingBalance || 0), 0);

    return {
      totalProducts: activeProducts.length,
      totalAvailableStock: round2(totalAvailableStock),
      todaysSales: round2(todaysSales),
      todaysPurchases: round2(todaysPurchases),
      monthlyRevenue: round2(monthlyRevenue),
      lowStockCount: lowStockProducts.length,
      outOfStockCount: outOfStockProducts.length,
      lowAndOutList: [...outOfStockProducts, ...lowStockProducts].slice(0, 6),
      pendingPayments: round2(customerReceivable),
      supplierPayable: round2(supplierPayable),
    };
  }, [products, sales, purchases, customers, suppliers, today, currentMonth]);

  // Daily Sales & Purchases for last 14 days
  const dailySeries = useMemo(() => {
    const days: { date: string; label: string; sales: number; purchases: number }[] = [];
    const now = new Date();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(
        2,
        '0'
      )}`;
      const daySales = sales
        .filter((s) => s.status !== 'cancelled' && s.invoiceDate === iso)
        .reduce((acc, s) => acc + s.grandTotal, 0);
      const dayPurchases = purchases
        .filter((p) => p.status !== 'cancelled' && p.purchaseDate === iso)
        .reduce((acc, p) => acc + p.grandTotal, 0);
      days.push({ date: iso, label, sales: round2(daySales), purchases: round2(dayPurchases) });
    }
    return days;
  }, [sales, purchases]);

  // Monthly Sales Revenue (last 6 months)
  const monthlySeries = useMemo(() => {
    const months: { month: string; label: string; revenue: number; gst: number }[] = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
      const monthSales = sales.filter(
        (s) => s.status !== 'cancelled' && s.invoiceDate.startsWith(ym)
      );
      const revenue = monthSales.reduce((acc, s) => acc + s.grandTotal, 0);
      const gst = monthSales.reduce(
        (acc, s) => acc + s.cgstTotal + s.sgstTotal + s.igstTotal,
        0
      );
      months.push({ month: ym, label, revenue: round2(revenue), gst: round2(gst) });
    }
    return months;
  }, [sales]);

  // Stock Movement summary by type
  const stockMovementChart = useMemo(() => {
    const map = new Map<string, { type: string; inward: number; outward: number }>();
    const labels: Record<string, string> = {
      opening: 'Opening',
      purchase: 'Purchases',
      sale: 'Sales',
      sales_return: 'Sales Ret.',
      purchase_return: 'Purch. Ret.',
      adjustment: 'Adjustments',
    };
    for (const [key, label] of Object.entries(labels)) {
      map.set(key, { type: label, inward: 0, outward: 0 });
    }
    for (const m of stockMovements) {
      const key = m.movementType === 'sale_cancel' ? 'sales_return' : m.movementType === 'verification' ? 'adjustment' : m.movementType;
      const bucket = map.get(key);
      if (!bucket) continue;
      if (m.quantityDelta >= 0) {
        bucket.inward = round2(bucket.inward + m.quantityDelta);
      } else {
        bucket.outward = round2(bucket.outward + Math.abs(m.quantityDelta));
      }
    }
    return Array.from(map.values());
  }, [stockMovements]);

  const recentSales = useMemo(
    () => [...sales].sort((a, b) => (b.invoiceDate > a.invoiceDate ? 1 : -1)).slice(0, 6),
    [sales]
  );

  const recentPurchases = useMemo(
    () => [...purchases].sort((a, b) => (b.purchaseDate > a.purchaseDate ? 1 : -1)).slice(0, 6),
    [purchases]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Business Overview</h1>
          <p className="text-sm text-slate-500">
            Real-time GST billing, inventory, and cashflow telemetry for JP Traders
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            New GST Sale
            <ArrowUpRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('purchases')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Record Purchase
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Sales</p>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {formatINR(metrics.todaysSales)}
          </p>
          <p className="text-xs text-emerald-700">
            Monthly Revenue: <span className="font-mono-tabular font-medium">{formatINR(metrics.monthlyRevenue)}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Today&apos;s Purchases</p>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {formatINR(metrics.todaysPurchases)}
          </p>
          <p className="text-xs text-slate-500">
            Supplier Payable: <span className="font-mono-tabular font-medium text-slate-700">{formatINR(metrics.supplierPayable)}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Total Products &amp; Stock</p>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {metrics.totalProducts} <span className="text-sm font-normal text-slate-500">SKUs</span>
          </p>
          <p className="text-xs text-slate-500">
            Available Units: <span className="font-mono-tabular font-medium text-slate-700">{metrics.totalAvailableStock}</span>
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Pending Receivables &amp; Alerts</p>
          <p className="text-2xl font-bold text-slate-900 font-mono-tabular">
            {formatINR(metrics.pendingPayments)}
          </p>
          <p className="text-xs">
            <span className={metrics.lowStockCount > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}>
              {metrics.lowStockCount} Low Stock
            </span>
            {' · '}
            <span className={metrics.outOfStockCount > 0 ? 'text-red-600 font-medium' : 'text-slate-500'}>
              {metrics.outOfStockCount} Out of Stock
            </span>
          </p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Daily Sales vs Purchases (14 Days)</h2>
              <p className="text-xs text-slate-500">Day-wise invoiced sales and purchase bills</p>
            </div>
            <TrendingUp className="w-4 h-4 text-blue-600" />
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip formatter={(val) => formatINR(Number(val) || 0)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="sales" name="Sales (₹)" stroke="#2563eb" strokeWidth={2} dot={{ r: 3 }} />
                <Line type="monotone" dataKey="purchases" name="Purchases (₹)" stroke="#16a34a" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Monthly Revenue &amp; Output GST</h2>
              <p className="text-xs text-slate-500">Last 6 months sales revenue vs tax collected</p>
            </div>
            <Package className="w-4 h-4 text-slate-500" />
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip formatter={(val) => formatINR(Number(val) || 0)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="revenue" name="Revenue (₹)" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="gst" name="GST Tax (₹)" fill="#0f172a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Stock Movement Chart + Low Stock Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Stock Movement Summary</h2>
            <p className="text-xs text-slate-500">Cumulative units inward vs outward across ledger transactions</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stockMovementChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="type" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="inward" name="Stock In (+)" fill="#16a34a" radius={[4, 4, 0, 0]} />
                <Bar dataKey="outward" name="Stock Out (-)" fill="#dc2626" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Stock Alerts</h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              View Inventory
            </button>
          </div>
          {metrics.lowAndOutList.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              All active products are above minimum stock levels.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {metrics.lowAndOutList.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{p.name}</p>
                    <p className="text-xs text-slate-500">
                      {p.productCode} · Min {p.minStockLevel} {p.unit}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono-tabular font-semibold ${
                        p.currentStock <= 0 ? 'text-red-600' : 'text-amber-700'
                      }`}
                    >
                      {p.currentStock} {p.unit}
                    </p>
                    <p className="text-xs text-slate-500">
                      {p.currentStock <= 0 ? 'Out of Stock' : 'Low Stock'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Sales & Purchases */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent Sales Invoices</h2>
            <button
              type="button"
              onClick={() => onNavigate('gst-billing')}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              All Invoices
            </button>
          </div>
          {recentSales.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No sales invoices recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Invoice No</th>
                    <th className="px-4 py-2.5 font-medium">Customer</th>
                    <th className="px-4 py-2.5 font-medium">Date</th>
                    <th className="px-4 py-2.5 font-medium text-right">Amount</th>
                    <th className="px-4 py-2.5 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentSales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-tabular font-medium text-slate-900">{s.invoiceNumber}</td>
                      <td className="px-4 py-2.5 text-slate-700 truncate max-w-[140px]">{s.customerName}</td>
                      <td className="px-4 py-2.5 text-slate-500 font-mono-tabular">{s.invoiceDate}</td>
                      <td className="px-4 py-2.5 text-right font-mono-tabular font-medium text-slate-900">
                        {formatINR(s.grandTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={`text-xs font-medium ${
                            s.status === 'cancelled'
                              ? 'text-red-600'
                              : s.paymentStatus === 'paid'
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {s.status === 'cancelled' ? 'Cancelled' : s.paymentStatus === 'paid' ? 'Paid' : 'Pending'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Recent Purchases</h2>
            <button
              type="button"
              onClick={() => onNavigate('purchases')}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              All Purchases
            </button>
          </div>
          {recentPurchases.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No purchase bills recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Purchase No</th>
                    <th className="px-4 py-2.5 font-medium">Supplier</th>
                    <th className="px-4 py-2.5 font-medium">Date</th>
                    <th className="px-4 py-2.5 font-medium text-right">Total</th>
                    <th className="px-4 py-2.5 font-medium text-right">Payment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentPurchases.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono-tabular font-medium text-slate-900">{p.purchaseNumber}</td>
                      <td className="px-4 py-2.5 text-slate-700 truncate max-w-[140px]">{p.supplierName}</td>
                      <td className="px-4 py-2.5 text-slate-500 font-mono-tabular">{p.purchaseDate}</td>
                      <td className="px-4 py-2.5 text-right font-mono-tabular font-medium text-slate-900">
                        {formatINR(p.grandTotal)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={`text-xs font-medium ${
                            p.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {p.paymentStatus === 'paid' ? 'Paid' : p.paymentStatus === 'partial' ? 'Partial' : 'Unpaid'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {!products.length && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-blue-600 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Get started with JP Traders</p>
              <p className="text-xs text-slate-500">
                Configure your GSTIN &amp; shop address in Settings, add your products or import via Excel/CSV, and start billing.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
            >
              Business Settings
            </button>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              Add Products
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
