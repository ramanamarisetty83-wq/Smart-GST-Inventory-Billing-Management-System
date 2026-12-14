import React, { useMemo, useState } from 'react';
import { ClipboardCheck, Search, SlidersHorizontal, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { recordStockAdjustmentTransaction } from '../services/firestoreService';
import { calculateAvailableStock, formatINR, round2 } from '../utils/gst';
import type { ProductRecord } from '../types/domain';

export const InventoryPage: React.FC = () => {
  const { products, stockMovements, actor, role, notify } = useApp();

  const [tab, setTab] = useState<'balances' | 'alerts' | 'ledger'>('balances');
  const [search, setSearch] = useState('');
  const [adjustProduct, setAdjustProduct] = useState<ProductRecord | null>(null);
  const [adjustMode, setAdjustMode] = useState<'adjustment' | 'verification'>('adjustment');
  const [adjustValue, setAdjustValue] = useState(0);
  const [adjustReason, setAdjustReason] = useState('');
  const [saving, setSaving] = useState(false);

  const valuation = useMemo(() => {
    let costValue = 0;
    let retailValue = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of products) {
      if (!p.active) continue;
      const qty = Math.max(0, p.currentStock);
      costValue += qty * p.purchasePrice;
      retailValue += qty * p.sellingPrice;
      if (p.currentStock <= 0) outCount++;
      else if (p.currentStock <= p.minStockLevel) lowCount++;
    }
    return {
      costValue: round2(costValue),
      retailValue: round2(retailValue),
      lowCount,
      outCount,
    };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (tab === 'alerts' && p.currentStock > p.minStockLevel) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.productCode.toLowerCase().includes(q) ||
          p.hsnCode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.currentStock - b.currentStock);
  }, [products, search, tab]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockMovements
      .filter((m) => {
        if (!q) return true;
        return (
          m.productName.toLowerCase().includes(q) ||
          m.productCode.toLowerCase().includes(q) ||
          m.referenceNumber.toLowerCase().includes(q) ||
          m.movementType.toLowerCase().includes(q)
        );
      })
      .slice(0, 150);
  }, [stockMovements, search]);

  const openAdjust = (p: ProductRecord, mode: 'adjustment' | 'verification') => {
    setAdjustProduct(p);
    setAdjustMode(mode);
    setAdjustValue(mode === 'verification' ? p.currentStock : 0);
    setAdjustReason('');
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !adjustProduct) return;
    setSaving(true);
    try {
      await recordStockAdjustmentTransaction(
        {
          productId: adjustProduct.id,
          mode: adjustMode,
          quantityDelta: adjustMode === 'adjustment' ? Number(adjustValue) : undefined,
          physicalCount: adjustMode === 'verification' ? Number(adjustValue) : undefined,
          reason: adjustReason,
        },
        actor
      );
      notify('success', `Stock ledger updated for "${adjustProduct.name}".`);
      setAdjustProduct(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Stock adjustment failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Inventory &amp; Stock Ledger</h1>
          <p className="text-sm text-slate-500">
            Formula: Opening + Purchases + Sales Returns - Sales - Purchase Returns ± Adjustments
          </p>
        </div>
      </div>

      {/* Valuation & Alert KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Inventory Cost Valuation</p>
          <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-1">
            {formatINR(valuation.costValue)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Potential Retail Value</p>
          <p className="text-xl font-bold text-slate-900 font-mono-tabular mt-1">
            {formatINR(valuation.retailValue)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Low-Stock Alerts</p>
          <p className="text-xl font-bold text-amber-700 font-mono-tabular mt-1">{valuation.lowCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Out-of-Stock Alerts</p>
          <p className="text-xl font-bold text-red-600 font-mono-tabular mt-1">{valuation.outCount}</p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('balances')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === 'balances' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Stock Balances
          </button>
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === 'alerts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Low &amp; Out-of-Stock ({valuation.lowCount + valuation.outCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
              tab === 'ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Movement Ledger
          </button>
        </div>
        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by product or reference..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
        </div>
      </div>

      {/* Content */}
      {tab !== 'ledger' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium text-right">Opening</th>
                  <th className="px-4 py-3 font-medium text-right">Purchased</th>
                  <th className="px-4 py-3 font-medium text-right">Sold</th>
                  <th className="px-4 py-3 font-medium text-right">Returned (Net)</th>
                  <th className="px-4 py-3 font-medium text-right">Adjustments</th>
                  <th className="px-4 py-3 font-medium text-right">Available</th>
                  <th className="px-4 py-3 font-medium text-right">Min Level</th>
                  <th className="px-4 py-3 font-medium text-right">Valuation</th>
                  {role === 'admin' && <th className="px-4 py-3 font-medium text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                      No inventory items found for this view.
                    </td>
                  </tr>
                ) : (
                  filteredProducts.map((p) => {
                    const computed = calculateAvailableStock({
                      openingStock: p.openingStock,
                      purchasedQty: p.purchasedQty,
                      salesReturnedQty: p.salesReturnedQty,
                      soldQty: p.soldQty,
                      purchaseReturnedQty: p.purchaseReturnedQty,
                      adjustmentQty: p.adjustmentQty,
                    });
                    const netReturns = round2((p.salesReturnedQty || 0) - (p.purchaseReturnedQty || 0));
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{p.name}</div>
                          <div className="text-xs text-slate-500 font-mono-tabular">{p.productCode}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">{p.openingStock}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-emerald-700">
                          +{p.purchasedQty || 0}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                          -{p.soldQty || 0}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                          {netReturns >= 0 ? `+${netReturns}` : netReturns}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                          {(p.adjustmentQty || 0) >= 0 ? `+${p.adjustmentQty || 0}` : p.adjustmentQty}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">
                          <span
                            className={`font-bold ${
                              computed <= 0
                                ? 'text-red-600'
                                : computed <= p.minStockLevel
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                            }`}
                          >
                            {computed} {p.unit}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-500">
                          {p.minStockLevel}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-800">
                          {formatINR(Math.max(0, computed) * p.purchasePrice)}
                        </td>
                        {role === 'admin' && (
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openAdjust(p, 'adjustment')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                                title="Stock Adjustment"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                                Adjust
                              </button>
                              <button
                                type="button"
                                onClick={() => openAdjust(p, 'verification')}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 rounded hover:bg-blue-100"
                                title="Physical Stock Verification"
                              >
                                <ClipboardCheck className="w-3.5 h-3.5" />
                                Verify
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium text-right">Delta</th>
                  <th className="px-4 py-3 font-medium text-right">Before → After</th>
                  <th className="px-4 py-3 font-medium">Reference</th>
                  <th className="px-4 py-3 font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMovements.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      No stock movement transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredMovements.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{m.productName}</div>
                        <div className="text-xs text-slate-400 font-mono-tabular">{m.productCode}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium uppercase text-slate-700">
                        {m.movementType.replace('_', ' ')}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono-tabular font-semibold ${
                          m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                        {m.previousStock} → {m.newStock}
                      </td>
                      <td className="px-4 py-3 font-mono-tabular text-xs text-slate-700">
                        {m.referenceNumber || m.referenceType}
                      </td>
                      <td className="px-4 py-3 text-slate-600 text-xs">{m.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Stock Adjustment / Physical Verification Modal */}
      {adjustProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {adjustMode === 'verification' ? 'Physical Stock Verification' : 'Manual Stock Adjustment'}
              </h2>
              <button
                type="button"
                onClick={() => setAdjustProduct(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
              <div className="font-semibold text-slate-900">{adjustProduct.name}</div>
              <div className="text-slate-600">
                Current System Stock:{' '}
                <span className="font-mono-tabular font-semibold">
                  {adjustProduct.currentStock} {adjustProduct.unit}
                </span>
              </div>
            </div>
            <form onSubmit={handleAdjustSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {adjustMode === 'verification'
                    ? `Actual Physical Count (${adjustProduct.unit})`
                    : `Adjustment Quantity (+/- ${adjustProduct.unit})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={adjustValue}
                  onChange={(e) => setAdjustValue(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason / Remarks *</label>
                <input
                  type="text"
                  required
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="e.g. Damaged stock write-off / Quarterly physical count"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustProduct(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
                >
                  {saving ? 'Recording...' : 'Record Ledger Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
