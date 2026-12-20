import React, { useMemo, useState } from 'react';
import { Lock, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  recordStockAdjustmentTransaction,
  recordVariantStockAdjustmentTransaction,
} from '../services/firestoreService';
import { calculateAvailableStock, formatINR, round2 } from '../utils/gst';
import {
  formatVariantStock,
  formatVariantValuation,
} from '../utils/variants';
import type { ProductRecord, ProductVariantRecord } from '../types/domain';

export const InventoryPage: React.FC = () => {
  const { products, productVariants, stockMovements, actor, role, notify } = useApp();

  const [tab, setTab] = useState<'variants' | 'products' | 'alerts' | 'ledger'>(
    productVariants.length > 0 ? 'variants' : 'products'
  );
  const [search, setSearch] = useState('');
  const [adjustProduct, setAdjustProduct] = useState<ProductRecord | null>(null);
  const [adjustVariant, setAdjustVariant] = useState<ProductVariantRecord | null>(null);
  const [adjustMode, setAdjustMode] = useState<'adjustment' | 'verification'>('adjustment');
  const [adjustValue, setAdjustValue] = useState(0);
  const [adjustReason, setAdjustReason] = useState('');
  const [saving, setSaving] = useState(false);

  const productIdsWithVariants = useMemo(() => {
    const s = new Set<string>();
    productVariants.forEach((v) => {
      if (v.active) s.add(v.productId);
    });
    return s;
  }, [productVariants]);

  const valuation = useMemo(() => {
    let costValue = 0;
    let retailValue = 0;
    let lowCount = 0;
    let outCount = 0;

    // Count active variants
    for (const v of productVariants) {
      if (!v.active) continue;
      costValue += formatVariantValuation(v.currentStock, v.purchasePrice, v.baseUnit, v.rateUnit);
      retailValue += formatVariantValuation(v.currentStock, v.sellingPrice, v.baseUnit, v.rateUnit);
      if (v.currentStock <= 0) outCount++;
      else if (v.currentStock <= v.minStockLevel) lowCount++;
    }

    // Count legacy products that do not have variants (avoid double counting)
    for (const p of products) {
      if (!p.active || productIdsWithVariants.has(p.id)) continue;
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
  }, [products, productVariants, productIdsWithVariants]);

  const filteredVariants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productVariants
      .filter((v) => {
        if (!v.active && tab === 'alerts') return false;
        if (tab === 'alerts' && v.currentStock > v.minStockLevel) return false;
        if (!q) return true;
        return (
          v.productName.toLowerCase().includes(q) ||
          v.variantName.toLowerCase().includes(q) ||
          v.sku.toLowerCase().includes(q) ||
          v.variantType.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const nameCmp = a.productName.localeCompare(b.productName);
        if (nameCmp !== 0) return nameCmp;
        return a.variantName.localeCompare(b.variantName, undefined, { numeric: true });
      });
  }, [productVariants, search, tab]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (tab === 'alerts' && (productIdsWithVariants.has(p.id) || p.currentStock > p.minStockLevel)) {
          return false;
        }
        if (tab === 'products' && productIdsWithVariants.has(p.id)) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.productCode.toLowerCase().includes(q) ||
          p.hsnCode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.currentStock - b.currentStock);
  }, [products, productIdsWithVariants, search, tab]);

  const filteredMovements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stockMovements
      .filter((m) => {
        if (!q) return true;
        return (
          m.productName.toLowerCase().includes(q) ||
          m.productCode.toLowerCase().includes(q) ||
          (m.variantName || '').toLowerCase().includes(q) ||
          m.referenceNumber.toLowerCase().includes(q) ||
          m.movementType.toLowerCase().includes(q)
        );
      })
      .slice(0, 150);
  }, [stockMovements, search]);

  const openAdjustProduct = (p: ProductRecord, mode: 'adjustment' | 'verification') => {
    setAdjustVariant(null);
    setAdjustProduct(p);
    setAdjustMode(mode);
    setAdjustValue(mode === 'verification' ? p.currentStock : 0);
    setAdjustReason('');
  };

  const openAdjustVariant = (v: ProductVariantRecord, mode: 'adjustment' | 'verification') => {
    setAdjustProduct(null);
    setAdjustVariant(v);
    setAdjustMode(mode);
    setAdjustValue(mode === 'verification' ? v.currentStock : 0);
    setAdjustReason('');
  };

  const closeAdjustModal = () => {
    setAdjustProduct(null);
    setAdjustVariant(null);
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    try {
      if (adjustVariant) {
        await recordVariantStockAdjustmentTransaction(
          {
            variantId: adjustVariant.id,
            mode: adjustMode,
            quantityDelta: adjustMode === 'adjustment' ? Number(adjustValue) : undefined,
            physicalCount: adjustMode === 'verification' ? Number(adjustValue) : undefined,
            reason: adjustReason,
          },
          actor
        );
        notify(
          'success',
          `Stock ledger updated for "${adjustVariant.productName} — ${adjustVariant.variantName}".`
        );
        closeAdjustModal();
      } else if (adjustProduct) {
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
        closeAdjustModal();
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Stock adjustment failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
          Inventory &amp; Stock Ledger
        </h1>
        <p className="text-sm text-slate-500">
          Opening + Purchases + Sales Returns − Sales − Purchase Returns ± Adjustments
        </p>
      </div>

      {/* Hairline-Divided Valuation & Alert Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="py-5 sm:pr-6 space-y-1">
          <p className="text-xs text-slate-500">Inventory Cost Valuation</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono-tabular">
            {formatINR(valuation.costValue)}
          </p>
        </div>
        <div className="py-5 sm:px-6 space-y-1">
          <p className="text-xs text-slate-500">Potential Retail Value</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono-tabular">
            {formatINR(valuation.retailValue)}
          </p>
        </div>
        <div className="py-5 sm:px-6 space-y-1">
          <p className="text-xs text-slate-500">Low-Stock Alerts</p>
          <p className="text-2xl font-semibold text-orange-600 font-mono-tabular">
            {valuation.lowCount}
          </p>
        </div>
        <div className="py-5 sm:pl-6 space-y-1">
          <p className="text-xs text-slate-500">Out-of-Stock Alerts</p>
          <p className="text-2xl font-semibold text-red-600 font-mono-tabular">
            {valuation.outCount}
          </p>
        </div>
      </div>

      {/* Underline Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-6">
          <button
            type="button"
            onClick={() => setTab('variants')}
            className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
              tab === 'variants'
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            Variant Stock ({productVariants.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
              tab === 'products'
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            Standard Products
          </button>
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
              tab === 'alerts'
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            Low &amp; Out-of-Stock ({valuation.lowCount + valuation.outCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
              tab === 'ledger'
                ? 'border-blue-600 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            Movement Ledger
          </button>
        </div>
        <div className="relative pb-2 flex-1 min-w-[220px] max-w-xs">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-[10px] pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by product, SKU, or ref..."
            className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
          />
        </div>
      </div>

      {/* Content */}
      {tab === 'variants' || (tab === 'alerts' && filteredVariants.length > 0) ? (
        <div className="space-y-6">
          <div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left bg-white">
                <thead className="text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Product &amp; Variant</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium text-right">Opening</th>
                    <th className="px-4 py-3 font-medium text-right">Purchased</th>
                    <th className="px-4 py-3 font-medium text-right">Sold</th>
                    <th className="px-4 py-3 font-medium text-right">Net Ret / Adj</th>
                    <th className="px-4 py-3 font-medium text-right">Available</th>
                    <th className="px-4 py-3 font-medium text-right">Min</th>
                    <th className="px-4 py-3 font-medium text-right">Valuation</th>
                    {role === 'admin' && (
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredVariants.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                        No variants yet. Load the 12 standard products or add variants in Products.
                      </td>
                    </tr>
                  ) : (
                    filteredVariants.map((v) => {
                      const computed = calculateAvailableStock({
                        openingStock: v.openingStock,
                        purchasedQty: v.purchasedQty,
                        salesReturnedQty: v.salesReturnedQty,
                        soldQty: v.soldQty,
                        purchaseReturnedQty: v.purchaseReturnedQty,
                        adjustmentQty: v.adjustmentQty,
                      });
                      const netAdj = round2(
                        (v.salesReturnedQty || 0) -
                          (v.purchaseReturnedQty || 0) +
                          (v.adjustmentQty || 0)
                      );
                      const costVal = formatVariantValuation(
                        computed,
                        v.purchasePrice,
                        v.baseUnit,
                        v.rateUnit
                      );
                      return (
                        <tr key={v.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 flex items-center gap-1.5">
                              {v.productName} — {v.variantName}
                              {v.priceLocked && (
                                <Lock className="w-3 h-3 text-orange-600" aria-label="Fixed Price" />
                              )}
                            </div>
                            <div className="text-xs text-slate-500 font-mono-tabular">{v.sku}</div>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600">
                            {v.variantType === 'grade'
                              ? `Grade (${v.displayUnit})`
                              : v.variantType === 'loose'
                              ? 'Loose (g/kg)'
                              : 'Packet'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular">
                            {v.openingStock}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-green-600">
                            +{v.purchasedQty || 0}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                            -{v.soldQty || 0}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                            {netAdj >= 0 ? `+${netAdj}` : netAdj}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular">
                            <span
                              className={`font-bold ${
                                computed <= 0
                                  ? 'text-red-600'
                                  : computed <= v.minStockLevel
                                  ? 'text-orange-600'
                                  : 'text-green-600'
                              }`}
                            >
                              {formatVariantStock(computed, v.baseUnit, v.variantType)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-slate-500">
                            {v.minStockLevel} {v.baseUnit}
                          </td>
                          <td className="px-4 py-3 text-right font-mono-tabular text-slate-800">
                            {formatINR(costVal)}
                          </td>
                          {role === 'admin' && (
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openAdjustVariant(v, 'adjustment')}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                                >
                                  Adjust
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openAdjustVariant(v, 'verification')}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-900 bg-slate-100 rounded hover:bg-slate-200"
                                >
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

          {tab === 'alerts' && filteredProducts.length > 0 && (
            <div className="pt-4 border-t border-slate-200">
              <div className="pb-2.5 text-xs font-semibold text-slate-700">
                Standard Products (Low / Out-of-Stock)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left bg-white">
                  <tbody className="divide-y divide-slate-100">
                    {filteredProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{p.name}</div>
                          <div className="text-xs text-slate-500 font-mono-tabular">
                            {p.productCode}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">
                          <span
                            className={`font-bold ${
                              p.currentStock <= 0 ? 'text-red-600' : 'text-orange-600'
                            }`}
                          >
                            {p.currentStock} {p.unit}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-slate-500 font-mono-tabular">
                          Min: {p.minStockLevel} {p.unit}
                        </td>
                        {role === 'admin' && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openAdjustProduct(p, 'adjustment')}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200"
                            >
                              Adjust
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : tab !== 'ledger' ? (
        <div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left bg-white">
              <thead className="text-xs text-slate-500 border-b border-slate-200">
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
                  {role === 'admin' && (
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProducts.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                      No non-variant products found for this view.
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
                    const netReturns = round2(
                      (p.salesReturnedQty || 0) - (p.purchaseReturnedQty || 0)
                    );
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{p.name}</div>
                          <div className="text-xs text-slate-500 font-mono-tabular">
                            {p.productCode}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">{p.openingStock}</td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-green-600">
                          +{p.purchasedQty || 0}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                          -{p.soldQty || 0}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                          {netReturns >= 0 ? `+${netReturns}` : netReturns}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                          {(p.adjustmentQty || 0) >= 0
                            ? `+${p.adjustmentQty || 0}`
                            : p.adjustmentQty}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">
                          <span
                            className={`font-bold ${
                              computed <= 0
                                ? 'text-red-600'
                                : computed <= p.minStockLevel
                                ? 'text-orange-600'
                                : 'text-green-600'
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
                                onClick={() => openAdjustProduct(p, 'adjustment')}
                                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                              >
                                Adjust
                              </button>
                              <button
                                type="button"
                                onClick={() => openAdjustProduct(p, 'verification')}
                                className="px-2.5 py-1 text-xs font-medium text-slate-900 bg-slate-100 rounded hover:bg-slate-200"
                              >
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
        <div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left bg-white">
              <thead className="text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Product / Variant</th>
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
                        <div className="text-xs text-slate-400 font-mono-tabular">
                          {m.productCode}
                          {m.unit ? ` · ${m.unit}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium capitalize text-slate-700">
                        {m.movementType.replace('_', ' ')}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono-tabular font-semibold ${
                          m.quantityDelta >= 0 ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                        {m.unit ? ` ${m.unit}` : ''}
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
      {(adjustProduct || adjustVariant) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                {adjustMode === 'verification'
                  ? 'Physical Stock Verification'
                  : 'Manual Stock Adjustment'}
              </h2>
              <button
                type="button"
                onClick={closeAdjustModal}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="border-y border-slate-200 py-3 text-xs space-y-1">
              <div className="font-semibold text-slate-900">
                {adjustVariant
                  ? `${adjustVariant.productName} — ${adjustVariant.variantName}`
                  : adjustProduct?.name}
              </div>
              {adjustVariant && (
                <div className="text-slate-500 font-mono-tabular">SKU: {adjustVariant.sku}</div>
              )}
              <div className="text-slate-600">
                Current System Stock:{' '}
                <span className="font-mono-tabular font-semibold">
                  {adjustVariant
                    ? formatVariantStock(
                        adjustVariant.currentStock,
                        adjustVariant.baseUnit,
                        adjustVariant.variantType
                      )
                    : `${adjustProduct?.currentStock} ${adjustProduct?.unit}`}
                </span>
              </div>
            </div>
            <form onSubmit={handleAdjustSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {adjustMode === 'verification'
                    ? `Actual Physical Count (${adjustVariant ? adjustVariant.baseUnit : adjustProduct?.unit})`
                    : `Adjustment Quantity (+/- ${adjustVariant ? adjustVariant.baseUnit : adjustProduct?.unit})`}
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={adjustValue}
                  onChange={(e) => setAdjustValue(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
                {adjustVariant?.baseUnit === 'g' && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Stock is stored in grams (1 kg = 1000 g).
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reason / Remarks *
                </label>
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
                  onClick={closeAdjustModal}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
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
