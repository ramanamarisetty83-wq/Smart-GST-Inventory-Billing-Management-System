import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
      const key =
        m.movementType === 'sale_cancel'
          ? 'sales_return'
          : m.movementType === 'verification'
          ? 'adjustment'
          : m.movementType;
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
    <div className="space-y-8 bg-white border border-slate-200 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div className="space-y-1 border-l-4 border-l-blue-600 pl-4">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Business Overview</h1>
          <p className="text-sm text-slate-600">
            Sales, purchases, stock levels, and receivables for JP Traders
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('purchases')}
            className="px-4 py-2 text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 transition-colors whitespace-nowrap"
          >
            Record Purchase
          </button>
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            New GST Sale
          </button>
        </div>
      </div>

      {/* Color-Coded Top-Border Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-b border-slate-200 pb-6 gap-y-4 sm:gap-y-0 sm:divide-x divide-slate-200">
        <div className="pt-3 sm:pt-3 sm:pr-6 space-y-1 border-t-2 border-t-blue-600">
          <p className="text-xs font-medium text-blue-700">Today&apos;s Sales</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono-tabular">
            {formatINR(metrics.todaysSales)}
          </p>
          <p className="text-xs text-slate-500">
            Monthly revenue:{' '}
            <span className="font-mono-tabular font-semibold text-blue-700">{formatINR(metrics.monthlyRevenue)}</span>
          </p>
        </div>

        <div className="pt-3 sm:pt-3 sm:px-6 space-y-1 border-t-2 border-t-teal-600">
          <p className="text-xs font-medium text-teal-700">Today&apos;s Purchases</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono-tabular">
            {formatINR(metrics.todaysPurchases)}
          </p>
          <p className="text-xs text-slate-500">
            Supplier payable:{' '}
            <span className="font-mono-tabular font-semibold text-teal-700">{formatINR(metrics.supplierPayable)}</span>
          </p>
        </div>

        <div className="pt-3 sm:pt-3 sm:px-6 space-y-1 border-t-2 border-t-green-600">
          <p className="text-xs font-medium text-green-700">Active Products</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono-tabular">
            {metrics.totalProducts}
          </p>
          <p className="text-xs text-slate-500">
            Available units:{' '}
            <span className="font-mono-tabular font-semibold text-green-700">{metrics.totalAvailableStock}</span>
          </p>
        </div>

        <div className="pt-3 sm:pt-3 sm:pl-6 space-y-1 border-t-2 border-t-orange-600">
          <p className="text-xs font-medium text-orange-700">Pending Receivables</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono-tabular">
            {formatINR(metrics.pendingPayments)}
          </p>
          <p className="text-xs text-slate-500">
            <span className={metrics.lowStockCount > 0 ? 'text-orange-600 font-semibold' : ''}>
              {metrics.lowStockCount} low stock
            </span>
            {' · '}
            <span className={metrics.outOfStockCount > 0 ? 'text-red-600 font-semibold' : ''}>
              {metrics.outOfStockCount} out of stock
            </span>
          </p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
        <section className="space-y-4">
          <div className="border-l-2 border-l-blue-600 pl-3">
            <h2 className="text-sm font-semibold text-slate-900">Daily Sales vs Purchases (14 Days)</h2>
            <p className="text-xs text-slate-500">Invoiced sales and purchase bills</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailySeries}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(val) => formatINR(Number(val) || 0)}
                  contentStyle={{ border: '1px solid #e2e8f0', borderRadius: 6, boxShadow: 'none', fontSize: 12, color: '#0f172a' }}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: '#475569' }} />
                <Area
                  type="monotone"
                  dataKey="sales"
                  name="Sales (₹)"
                  stroke="#2563eb"
                  fill="#dbeafe"
                  fillOpacity={0.55}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 3, fill: '#2563eb' }}
                />
                <Area
                  type="monotone"
                  dataKey="purchases"
                  name="Purchases (₹)"
                  stroke="#0d9488"
                  fill="#ccfbf1"
                  fillOpacity={0.45}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 3, fill: '#0d9488' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="space-y-4">
          <div className="border-l-2 border-l-teal-600 pl-3">
            <h2 className="text-sm font-semibold text-slate-900">Monthly Revenue &amp; Output GST</h2>
            <p className="text-xs text-slate-500">Last 6 months sales revenue vs tax collected</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlySeries}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(val) => formatINR(Number(val) || 0)}
                  contentStyle={{ border: '1px solid #e2e8f0', borderRadius: 6, boxShadow: 'none', fontSize: 12, color: '#0f172a' }}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: '#475569' }} />
                <Bar dataKey="revenue" name="Revenue (₹)" fill="#2563eb" radius={[2, 2, 0, 0]} />
                <Bar dataKey="gst" name="GST Tax (₹)" fill="#14b8a6" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Stock Movement & Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10 pt-6 border-t border-slate-200">
        <section className="lg:col-span-2 space-y-4">
          <div className="border-l-2 border-l-green-600 pl-3">
            <h2 className="text-sm font-semibold text-slate-900">Stock Movement Summary</h2>
            <p className="text-xs text-slate-500">Cumulative units inward vs outward across transactions</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stockMovementChart}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="type" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ border: '1px solid #e2e8f0', borderRadius: 6, boxShadow: 'none', fontSize: 12, color: '#0f172a' }}
                />
                <Legend wrapperStyle={{ fontSize: 12, color: '#475569' }} />
                <Bar dataKey="inward" name="Stock In (+)" fill="#16a34a" radius={[2, 2, 0, 0]} />
                <Bar dataKey="outward" name="Stock Out (-)" fill="#dc2626" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 border-l-2 border-l-orange-600 pl-3">
              Stock Alerts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline underline-offset-4"
            >
              View Inventory
            </button>
          </div>
          {metrics.lowAndOutList.length === 0 ? (
            <div className="py-10 text-sm text-green-700 bg-green-50/60 px-4 border-t border-green-200">
              All active products are above minimum stock levels.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border-t border-slate-200">
              {metrics.lowAndOutList.map((p) => (
                <div
                  key={p.id}
                  className={`py-3 pl-3 pr-2 flex items-center justify-between gap-2 text-sm border-l-2 transition-colors ${
                    p.currentStock <= 0
                      ? 'border-l-red-600 hover:bg-red-50/40'
                      : 'border-l-orange-500 hover:bg-orange-50/40'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{p.name}</p>
                    <p className="text-xs text-slate-500">
                      {p.productCode} · Min {p.minStockLevel} {p.unit}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p
                      className={`font-mono-tabular font-semibold ${
                        p.currentStock <= 0 ? 'text-red-600' : 'text-orange-600'
                      }`}
                    >
                      {p.currentStock} {p.unit}
                    </p>
                    <p className="text-xs text-slate-500">
                      {p.currentStock <= 0 ? 'Out of stock' : 'Low stock'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Recent Sales & Purchases */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 pt-6 border-t border-slate-200">
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 border-l-2 border-l-blue-600 pl-3">
              Recent Sales Invoices
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('gst-billing')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline underline-offset-4"
            >
              All Invoices
            </button>
          </div>
          {recentSales.length === 0 ? (
            <div className="py-8 text-sm text-slate-500 border-t border-slate-200">
              No sales invoices recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-slate-200">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-600 bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Invoice No</th>
                    <th className="py-2.5 px-3 font-medium">Customer</th>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium text-right">Amount</th>
                    <th className="py-2.5 px-3 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentSales.map((s) => (
                    <tr key={s.id} className="hover:bg-blue-50/40 transition-colors">
                      <td className="py-2.5 px-3 font-mono-tabular font-medium text-blue-700">{s.invoiceNumber}</td>
                      <td className="py-2.5 px-3 text-slate-700 truncate max-w-[140px]">{s.customerName}</td>
                      <td className="py-2.5 px-3 text-slate-500 font-mono-tabular">{s.invoiceDate}</td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                        {formatINR(s.grandTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`text-xs font-semibold ${
                            s.status === 'cancelled'
                              ? 'text-red-600'
                              : s.paymentStatus === 'paid'
                              ? 'text-green-600'
                              : 'text-orange-600'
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
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 border-l-2 border-l-teal-600 pl-3">
              Recent Purchases
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('purchases')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline underline-offset-4"
            >
              All Purchases
            </button>
          </div>
          {recentPurchases.length === 0 ? (
            <div className="py-8 text-sm text-slate-500 border-t border-slate-200">
              No purchase bills recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-slate-200">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-600 bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Purchase No</th>
                    <th className="py-2.5 px-3 font-medium">Supplier</th>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium text-right">Total</th>
                    <th className="py-2.5 px-3 font-medium text-right">Payment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentPurchases.map((p) => (
                    <tr key={p.id} className="hover:bg-teal-50/40 transition-colors">
                      <td className="py-2.5 px-3 font-mono-tabular font-medium text-teal-700">{p.purchaseNumber}</td>
                      <td className="py-2.5 px-3 text-slate-700 truncate max-w-[140px]">{p.supplierName}</td>
                      <td className="py-2.5 px-3 text-slate-500 font-mono-tabular">{p.purchaseDate}</td>
                      <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                        {formatINR(p.grandTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <span
                          className={`text-xs font-semibold ${
                            p.paymentStatus === 'paid' ? 'text-green-600' : 'text-orange-600'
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
        </section>
      </div>

      {!products.length && (
        <div className="bg-blue-50/60 border border-blue-200 p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-slate-900">Get started with JP Traders</p>
            <p className="text-xs text-slate-600">
              Configure your GSTIN and shop address in Settings, then add your products or load the catalog.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50"
            >
              Business Settings
            </button>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
            >
              Add Products
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
