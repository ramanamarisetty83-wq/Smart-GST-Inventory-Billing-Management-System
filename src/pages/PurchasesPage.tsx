import React, { useMemo, useState } from 'react';
import { Eye, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  getPurchaseItems,
  recordPurchaseReturnTransaction,
  recordPurchaseTransaction,
  saveSupplier,
} from '../services/firestoreService';
import {
  GST_RATES,
  INDIAN_STATES,
  type ProductVariantRecord,
  type PurchaseItemRecord,
  type PurchaseRecord,
  type SettlementMethod,
  type VariantDisplayUnit,
} from '../types/domain';
import {
  calculateInvoiceTotals,
  calculateLineItemGst,
  determineSupplyType,
  formatINR,
  round2,
  todayIsoDate,
  validateGstin,
} from '../utils/gst';
import {
  convertGramsToKg,
  convertWeightToGrams,
  formatVariantRateLabel,
  formatVariantStock,
  resolveVariantQuantities,
} from '../utils/variants';

interface DraftLine {
  key: string;
  productId: string;
  variantId?: string;
  billingUnit?: VariantDisplayUnit;
  quantity: number;
  rate: number;
  discountPercent: number;
  gstRate: number;
}

export const PurchasesPage: React.FC = () => {
  const { products, productVariants, suppliers, purchases, business, actor, notify } = useApp();

  const [view, setView] = useState<'list' | 'new'>('list');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  // New purchase form
  const [supplierId, setSupplierId] = useState('');
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIsoDate());
  const [paidAmount, setPaidAmount] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<SettlementMethod>('bank_transfer');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);

  // Quick Add Supplier modal
  const [showSupModal, setShowSupModal] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    contactNumber: '',
    email: '',
    address: '',
    gstin: '',
    state: 'Andhra Pradesh',
    stateCode: '37',
  });

  // View Details / Purchase Return modal
  const [selectedPurchase, setSelectedPurchase] = useState<PurchaseRecord | null>(null);
  const [selectedItems, setSelectedItems] = useState<PurchaseItemRecord[]>([]);
  const [returnMode, setReturnMode] = useState(false);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('');

  const variantsByProduct = useMemo(() => {
    const map = new Map<string, ProductVariantRecord[]>();
    for (const v of productVariants) {
      if (!v.active) continue;
      const list = map.get(v.productId) || [];
      list.push(v);
      map.set(v.productId, list);
    }
    map.forEach((list) =>
      list.sort((a, b) => a.variantName.localeCompare(b.variantName, undefined, { numeric: true }))
    );
    return map;
  }, [productVariants]);

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === supplierId) || null,
    [suppliers, supplierId]
  );

  const supplyType = useMemo(() => {
    const supCode = selectedSupplier?.stateCode || business.gstStateCode || '37';
    return determineSupplyType(business.gstStateCode || '37', supCode);
  }, [selectedSupplier, business.gstStateCode]);

  const computedLines = useMemo(() => {
    return lines.map((line) => {
      const prod = products.find((p) => p.id === line.productId);
      const variant = line.variantId
        ? productVariants.find((v) => v.id === line.variantId)
        : undefined;
      const billingUnit: VariantDisplayUnit =
        line.billingUnit ||
        (variant ? (variant.baseUnit === 'g' ? 'kg' : variant.displayUnit) : 'packet');
      const resolved = variant
        ? resolveVariantQuantities({
            quantity: line.quantity,
            billingUnit,
            baseUnit: variant.baseUnit,
            rateUnit: variant.rateUnit,
          })
        : { baseQty: round2(line.quantity), rateQty: round2(line.quantity) };
      const calc = calculateLineItemGst({
        quantity: resolved.rateQty,
        rate: line.rate,
        discountPercent: line.discountPercent,
        gstRate: line.gstRate,
        taxInclusive: false,
        supplyType,
      });
      return { line, prod, variant, billingUnit, resolved, calc };
    });
  }, [lines, products, productVariants, supplyType]);

  const totals = useMemo(
    () => calculateInvoiceTotals(computedLines.map((c) => c.calc)),
    [computedLines]
  );

  const addEmptyLine = () => {
    const firstProd = products.find((p) => p.active);
    if (!firstProd) {
      notify('error', 'Please add at least one active product first.');
      return;
    }
    const pVars = variantsByProduct.get(firstProd.id) || [];
    const firstVar = pVars[0];
    setLines((prev) => [
      ...prev,
      {
        key: `${Date.now()}_${Math.random()}`,
        productId: firstProd.id,
        variantId: firstVar?.id,
        billingUnit: firstVar ? (firstVar.baseUnit === 'g' ? 'kg' : firstVar.displayUnit) : undefined,
        quantity: 1,
        rate: firstVar ? firstVar.purchasePrice : firstProd.purchasePrice,
        discountPercent: 0,
        gstRate: firstProd.gstRate,
      },
    ]);
  };

  const handleProductChange = (key: string, productId: string) => {
    const prod = products.find((p) => p.id === productId);
    const pVars = variantsByProduct.get(productId) || [];
    const firstVar = pVars[0];
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              productId,
              variantId: firstVar?.id,
              billingUnit: firstVar
                ? firstVar.baseUnit === 'g'
                  ? 'kg'
                  : firstVar.displayUnit
                : undefined,
              rate: firstVar ? firstVar.purchasePrice : prod?.purchasePrice ?? l.rate,
              gstRate: prod?.gstRate ?? l.gstRate,
            }
          : l
      )
    );
  };

  const handleVariantChange = (key: string, variantId: string) => {
    const v = productVariants.find((x) => x.id === variantId);
    if (!v) return;
    setLines((prev) =>
      prev.map((l) =>
        l.key === key
          ? {
              ...l,
              variantId: v.id,
              billingUnit: v.baseUnit === 'g' ? 'kg' : v.displayUnit,
              rate: v.purchasePrice,
            }
          : l
      )
    );
  };

  const handleUnitToggle = (key: string, nextUnit: 'g' | 'kg') => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key || l.billingUnit === nextUnit) return l;
        const converted =
          nextUnit === 'g'
            ? convertWeightToGrams(l.quantity, 'kg')
            : convertGramsToKg(l.quantity);
        return {
          ...l,
          billingUnit: nextUnit,
          quantity: converted > 0 ? converted : nextUnit === 'g' ? 100 : 1,
        };
      })
    );
  };

  const handleSavePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    if (!supplierId) {
      notify('error', 'Select a supplier.');
      return;
    }
    if (!supplierInvoiceNo.trim()) {
      notify('error', 'Enter supplier invoice number.');
      return;
    }
    if (lines.length === 0) {
      notify('error', 'Add at least one product line item.');
      return;
    }
    setSaving(true);
    try {
      await recordPurchaseTransaction(
        {
          supplierId,
          supplierInvoiceNo,
          purchaseDate,
          supplyType,
          paidAmount: Number(paidAmount),
          paymentMethod,
          notes,
          items: computedLines.map((c) => ({
            productId: c.line.productId,
            variantId: c.line.variantId,
            billingUnit: c.line.variantId ? c.billingUnit : undefined,
            quantity: Number(c.line.quantity),
            rate: Number(c.line.rate),
            discountPercent: Number(c.line.discountPercent),
            gstRate: Number(c.line.gstRate),
          })),
        },
        actor
      );
      notify('success', 'Purchase recorded and available stock updated.');
      setLines([]);
      setSupplierInvoiceNo('');
      setPaidAmount(0);
      setNotes('');
      setView('list');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to record purchase.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    const gCheck = validateGstin(supForm.gstin);
    if (!gCheck.valid) {
      notify('error', gCheck.error || 'Invalid GSTIN');
      return;
    }
    setSaving(true);
    try {
      const id = await saveSupplier({ ...supForm, active: true }, actor);
      setSupplierId(id);
      setShowSupModal(false);
      setSupForm({
        name: '',
        contactNumber: '',
        email: '',
        address: '',
        gstin: '',
        state: 'Andhra Pradesh',
        stateCode: '37',
      });
      notify('success', 'Supplier created.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create supplier.');
    } finally {
      setSaving(false);
    }
  };

  const getReturnRowKey = (it: PurchaseItemRecord) => it.id || it.variantId || it.productId;

  const openPurchaseDetails = async (p: PurchaseRecord, startReturn = false) => {
    setSelectedPurchase(p);
    setReturnMode(startReturn);
    setReturnReason('');
    try {
      const items = await getPurchaseItems(p.id);
      setSelectedItems(items);
      const init: Record<string, number> = {};
      items.forEach((it) => {
        init[getReturnRowKey(it)] = 0;
      });
      setReturnQtys(init);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load purchase items.');
    }
  };

  const handlePurchaseReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !selectedPurchase) return;
    const returnItems = selectedItems
      .map((it) => {
        const key = getReturnRowKey(it);
        const qty = Number(returnQtys[key] || 0);
        const baseQty =
          it.variantId && it.baseQty && it.quantity > 0
            ? round2((qty / it.quantity) * it.baseQty)
            : undefined;
        return {
          productId: it.productId,
          productName: it.productName,
          variantId: it.variantId,
          variantName: it.variantName,
          baseQty,
          quantity: qty,
          rate: it.rate,
          gstRate: it.gstRate,
        };
      })
      .filter((it) => it.quantity > 0);

    if (returnItems.length === 0) {
      notify('error', 'Enter a return quantity > 0 for at least one item.');
      return;
    }
    setSaving(true);
    try {
      const res = await recordPurchaseReturnTransaction(
        {
          purchaseId: selectedPurchase.id,
          returnDate: todayIsoDate(),
          reason: returnReason,
          items: returnItems,
        },
        actor
      );
      notify('success', `Purchase return & Debit Note ${res.debitNoteNumber} recorded. Stock reduced.`);
      setSelectedPurchase(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Purchase return failed.');
    } finally {
      setSaving(false);
    }
  };

  const filteredPurchases = useMemo(() => {
    const q = search.trim().toLowerCase();
    return purchases
      .filter((p) => {
        if (!q) return true;
        return (
          p.purchaseNumber.toLowerCase().includes(q) ||
          p.supplierName.toLowerCase().includes(q) ||
          p.supplierInvoiceNo.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.purchaseDate > a.purchaseDate ? 1 : -1));
  }, [purchases, search]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Purchase Management</h1>
          <p className="text-sm text-slate-500">
            Record supplier purchases by product or variant, track Input GST, manage payables, and issue purchase returns
          </p>
        </div>
        <div className="flex items-center gap-2">
          {view === 'new' ? (
            <button
              type="button"
              onClick={() => setView('list')}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Back to Purchases
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setView('new');
                if (lines.length === 0 && products.length > 0) addEmptyLine();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
            >
              <Plus className="w-4 h-4" />
              Record Purchase
            </button>
          )}
        </div>
      </div>

      {view === 'new' ? (
        <form onSubmit={handleSavePurchase} className="space-y-8">
          <div className="border-y border-slate-200 py-5 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700">Supplier *</label>
                <button
                  type="button"
                  onClick={() => setShowSupModal(true)}
                  className="text-xs font-medium text-slate-700 underline underline-offset-4 hover:text-slate-900"
                >
                  + Quick Add Supplier
                </button>
              </div>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select supplier...</option>
                {suppliers
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.state} - {s.stateCode}) {s.gstin ? `· ${s.gstin}` : ''}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Supplier Invoice No *
              </label>
              <input
                type="text"
                required
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="e.g. SUP-INV-204"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Purchase Date *
              </label>
              <input
                type="date"
                required
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>
            <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
              <span>
                Input GST Treatment:{' '}
                <strong className="text-slate-900">
                  {supplyType === 'intra'
                    ? `Intra-State (CGST + SGST · Code ${business.gstStateCode})`
                    : `Inter-State (IGST · Supplier Code ${selectedSupplier?.stateCode || '--'})`}
                </strong>
              </span>
            </div>
          </div>

          {/* Line Items */}
          <div>
            <div className="pb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Purchase Line Items</h2>
              <button
                type="button"
                onClick={addEmptyLine}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Product Row
              </button>
            </div>
            <div className="overflow-x-auto border-t border-slate-200">
              <table className="w-full text-sm text-left bg-white">
                <thead className="text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Product &amp; Variant</th>
                    <th className="px-3 py-2.5 font-medium w-36">Qty / Unit</th>
                    <th className="px-3 py-2.5 font-medium w-28">Cost Rate (₹)</th>
                    <th className="px-3 py-2.5 font-medium w-20">Disc %</th>
                    <th className="px-3 py-2.5 font-medium w-20">GST %</th>
                    <th className="px-3 py-2.5 font-medium text-right">Taxable</th>
                    <th className="px-3 py-2.5 font-medium text-right">Input GST</th>
                    <th className="px-3 py-2.5 font-medium text-right">Line Total</th>
                    <th className="px-3 py-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {computedLines.map(({ line, prod, variant, billingUnit, resolved, calc }) => {
                    const pVars = prod ? variantsByProduct.get(prod.id) || [] : [];
                    return (
                      <tr key={line.key}>
                        <td className="px-3 py-2 space-y-1">
                          <select
                            value={line.productId}
                            onChange={(e) => handleProductChange(line.key, e.target.value)}
                            className="w-full min-w-[200px] px-2.5 py-1.5 text-sm border border-slate-200 rounded bg-white"
                          >
                            {products
                              .filter((p) => p.active)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.productCode})
                                </option>
                              ))}
                          </select>
                          {pVars.length > 0 && (
                            <select
                              value={line.variantId || ''}
                              onChange={(e) => handleVariantChange(line.key, e.target.value)}
                              className="w-full px-2 py-1 text-xs border border-slate-200 rounded bg-slate-50 text-slate-700"
                            >
                              {pVars.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.variantName} ({v.sku}) · Stock:{' '}
                                  {formatVariantStock(v.currentStock, v.baseUnit, v.variantType)}
                                </option>
                              ))}
                            </select>
                          )}
                          {!variant && prod && (
                            <div className="text-[11px] text-slate-400 font-mono-tabular">
                              Current stock: {prod.currentStock} {prod.unit}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={line.quantity}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((l) =>
                                    l.key === line.key ? { ...l, quantity: Number(e.target.value) } : l
                                  )
                                )
                              }
                              className="w-20 px-2 py-1.5 text-sm border border-slate-200 rounded font-mono-tabular"
                            />
                            {variant?.baseUnit === 'g' ? (
                              <div className="inline-flex border border-slate-200 rounded overflow-hidden text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => handleUnitToggle(line.key, 'g')}
                                  className={`px-1.5 py-1 font-medium ${
                                    billingUnit === 'g'
                                      ? 'bg-blue-600 text-white'
                                      : 'bg-white text-slate-600'
                                  }`}
                                >
                                  g
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleUnitToggle(line.key, 'kg')}
                                  className={`px-1.5 py-1 font-medium ${
                                    billingUnit === 'kg'
                                      ? 'bg-blue-600 text-white'
                                      : 'bg-white text-slate-600'
                                  }`}
                                >
                                  kg
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-500 font-mono-tabular">
                                {variant ? 'pkt' : prod?.unit}
                              </span>
                            )}
                          </div>
                          {variant?.baseUnit === 'g' && (
                            <div className="text-[10px] text-slate-400 font-mono-tabular mt-0.5">
                              +{resolved.baseQty} g stock
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.rate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.key === line.key ? { ...l, rate: Number(e.target.value) } : l
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-sm border border-slate-200 rounded font-mono-tabular"
                          />
                          {variant && (
                            <div className="text-[10px] text-slate-400 font-mono-tabular mt-0.5">
                              {formatVariantRateLabel(variant.rateUnit)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="100"
                            value={line.discountPercent}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.key === line.key
                                    ? { ...l, discountPercent: Number(e.target.value) }
                                    : l
                                )
                              )
                            }
                            className="w-full px-2 py-1.5 text-sm border border-slate-200 rounded font-mono-tabular"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={line.gstRate}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((l) =>
                                  l.key === line.key ? { ...l, gstRate: Number(e.target.value) } : l
                                )
                              )
                            }
                            className="w-full px-1.5 py-1.5 text-sm border border-slate-200 rounded bg-white font-mono-tabular"
                          >
                            {GST_RATES.map((r) => (
                              <option key={r} value={r}>
                                {r}%
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-3 py-2 text-right font-mono-tabular">
                          {formatINR(calc.taxableValue)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-tabular text-slate-600">
                          {formatINR(calc.cgstAmount + calc.sgstAmount + calc.igstAmount)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-tabular font-semibold text-slate-900">
                          {formatINR(calc.totalAmount)}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                            className="p-1 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Payment & Totals */}
          <div className="border-t border-slate-200 pt-6 grid grid-cols-1 lg:grid-cols-2 gap-10">
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">Supplier Payment</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Amount Paid Now (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={totals.grandTotal}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                  <button
                    type="button"
                    onClick={() => setPaidAmount(totals.grandTotal)}
                    className="mt-1 text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900"
                  >
                    Mark Full Paid ({formatINR(totals.grandTotal)})
                  </button>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as SettlementMethod)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="bank_transfer">Bank Transfer / NEFT</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Purchase Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional delivery or batch remarks"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Taxable Value</span>
                <span className="font-mono-tabular">{formatINR(totals.taxableValue)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Total Discount</span>
                <span className="font-mono-tabular">-{formatINR(totals.discountTotal)}</span>
              </div>
              {supplyType === 'intra' ? (
                <>
                  <div className="flex justify-between text-slate-600">
                    <span>Input CGST</span>
                    <span className="font-mono-tabular">{formatINR(totals.cgstTotal)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Input SGST</span>
                    <span className="font-mono-tabular">{formatINR(totals.sgstTotal)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-slate-600">
                  <span>Input IGST</span>
                  <span className="font-mono-tabular">{formatINR(totals.igstTotal)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>Round Off</span>
                <span className="font-mono-tabular">{formatINR(totals.roundOff)}</span>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between text-base font-bold text-slate-900">
                <span>Grand Total</span>
                <span className="font-mono-tabular">{formatINR(totals.grandTotal)}</span>
              </div>
              <div className="flex justify-between text-xs text-slate-500">
                <span>Balance Payable to Supplier</span>
                <span className="font-mono-tabular font-medium text-orange-600">
                  {formatINR(Math.max(0, totals.grandTotal - paidAmount))}
                </span>
              </div>
              <div className="pt-3 flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving Purchase...' : 'Save Purchase & Increase Stock'}
                </button>
              </div>
            </div>
          </div>
        </form>
      ) : (
        <>
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by purchase no, supplier, or bill no..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="border-t border-slate-200">
            {filteredPurchases.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                No purchases recorded yet. Click &ldquo;Record Purchase&rdquo; to add stock from a supplier.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left bg-white">
                  <thead className="text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Purchase No</th>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Supplier</th>
                      <th className="px-4 py-3 font-medium">Supplier Bill</th>
                      <th className="px-4 py-3 font-medium text-right">Taxable</th>
                      <th className="px-4 py-3 font-medium text-right">Input GST</th>
                      <th className="px-4 py-3 font-medium text-right">Total</th>
                      <th className="px-4 py-3 font-medium text-right">Balance</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPurchases.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono-tabular font-medium text-slate-900">
                          {p.purchaseNumber}
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-slate-600">{p.purchaseDate}</td>
                        <td className="px-4 py-3 text-slate-900">{p.supplierName}</td>
                        <td className="px-4 py-3 font-mono-tabular text-slate-600">
                          {p.supplierInvoiceNo}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">
                          {formatINR(p.taxableValue)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                          {formatINR(p.cgstTotal + p.sgstTotal + p.igstTotal)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {formatINR(p.grandTotal)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">
                          <span
                            className={
                              p.balanceDue > 0 ? 'text-orange-600 font-medium' : 'text-green-600'
                            }
                          >
                            {p.balanceDue > 0 ? formatINR(p.balanceDue) : 'Paid'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openPurchaseDetails(p, false)}
                              className="p-1.5 text-slate-500 hover:text-slate-900"
                              title="View Items"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openPurchaseDetails(p, true)}
                              className="p-1.5 text-slate-500 hover:text-red-600"
                              title="Purchase Return & Debit Note"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Quick Supplier Modal */}
      {showSupModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Quick Add Supplier</h2>
              <button type="button" onClick={() => setShowSupModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQuickSupplier} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Supplier Name *
                </label>
                <input
                  type="text"
                  required
                  value={supForm.name}
                  onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Contact Number
                </label>
                <input
                  type="text"
                  value={supForm.contactNumber}
                  onChange={(e) => setSupForm({ ...supForm, contactNumber: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Supplier GSTIN
                </label>
                <input
                  type="text"
                  value={supForm.gstin}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    const g = validateGstin(val);
                    setSupForm({
                      ...supForm,
                      gstin: val,
                      state: g.stateName || supForm.state,
                      stateCode: g.stateCode || supForm.stateCode,
                    });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                <select
                  value={supForm.stateCode}
                  onChange={(e) => {
                    const st = INDIAN_STATES.find((s) => s.code === e.target.value);
                    if (st) setSupForm({ ...supForm, state: st.name, stateCode: st.code });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={supForm.address}
                  onChange={(e) => setSupForm({ ...supForm, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSupModal(false)}
                  className="px-4 py-2 text-sm bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
                >
                  Save Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Purchase Detail / Return Modal */}
      {selectedPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {returnMode
                    ? 'Purchase Return & Debit Note'
                    : `Purchase ${selectedPurchase.purchaseNumber}`}
                </h2>
                <p className="text-xs text-slate-500">
                  Supplier: {selectedPurchase.supplierName} · Bill: {selectedPurchase.supplierInvoiceNo} · Date:{' '}
                  {selectedPurchase.purchaseDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPurchase(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePurchaseReturnSubmit} className="space-y-4">
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-sm text-left bg-white">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Product / Variant</th>
                      <th className="px-3 py-2 text-right">Purchased Qty</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-right">GST</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      {returnMode && <th className="px-3 py-2 text-right">Return Qty</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedItems.map((it) => {
                      const rowKey = getReturnRowKey(it);
                      return (
                        <tr key={rowKey}>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">
                              {it.productName}
                              {it.variantName ? ` — ${it.variantName}` : ''}
                            </div>
                            {it.sku && (
                              <div className="text-[11px] text-slate-500 font-mono-tabular">
                                {it.sku}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-tabular">
                            {it.quantity} {it.unit}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-tabular">
                            {formatINR(it.rate)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-tabular">{it.gstRate}%</td>
                          <td className="px-3 py-2 text-right font-mono-tabular">
                            {formatINR(it.totalAmount)}
                          </td>
                          {returnMode && (
                            <td className="px-3 py-2 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                max={it.quantity}
                                value={returnQtys[rowKey] || 0}
                                onChange={(e) =>
                                  setReturnQtys({ ...returnQtys, [rowKey]: Number(e.target.value) })
                                }
                                className="w-20 px-2 py-1 text-right border border-slate-200 rounded font-mono-tabular"
                              />
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {returnMode && (
                <>
                  <input
                    type="text"
                    required
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Reason for purchase return (e.g. Damaged / Expired batch)"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedPurchase(null)}
                      className="px-4 py-2 text-sm bg-slate-100 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700"
                    >
                      {saving ? 'Processing...' : 'Confirm Return & Reduce Stock'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
