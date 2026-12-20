import React, { useMemo, useState } from 'react';
import {
  Barcode,
  Ban,
  Lock,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  cancelSaleInvoiceTransaction,
  getSaleItems,
  recordSalesReturnTransaction,
  recordSaleTransaction,
} from '../services/firestoreService';
import {
  GST_RATES,
  INDIAN_STATES,
  type PaymentMethod,
  type PricingMode,
  type ProductVariantRecord,
  type SaleItemRecord,
  type SaleRecord,
  type VariantDisplayUnit,
} from '../types/domain';
import {
  amountInWordsINR,
  calculateInvoiceTotals,
  calculateLineItemGst,
  determineSupplyType,
  formatINR,
  formatInvoiceSeq,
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

interface SaleDraftLine {
  key: string;
  productId: string;
  variantId?: string;
  billingUnit?: VariantDisplayUnit;
  quantity: number;
  rate: number;
  discountPercent: number;
  gstRate: number;
}

interface SalesPageProps {
  onOpenInvoice: (saleId: string) => void;
}

export const SalesPage: React.FC<SalesPageProps> = ({ onOpenInvoice }) => {
  const { products, productVariants, customers, sales, business, actor, role, notify } = useApp();

  const [tab, setTab] = useState<'pos' | 'history'>('pos');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [productQuery, setProductQuery] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayIsoDate());
  const [customInvoiceNumber, setCustomInvoiceNumber] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('Walk-in Customer');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [placeOfSupplyState, setPlaceOfSupplyState] = useState(
    business.registrationState || 'Andhra Pradesh'
  );
  const [placeOfSupplyCode, setPlaceOfSupplyCode] = useState(business.gstStateCode || '37');
  const [pricingMode, setPricingMode] = useState<PricingMode>('exclusive');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [autoPayFull, setAutoPayFull] = useState(true);
  const [adminOverrideUsed, setAdminOverrideUsed] = useState(false);
  const [lines, setLines] = useState<SaleDraftLine[]>([]);
  const [saving, setSaving] = useState(false);

  // History search & return/cancel modals
  const [historySearch, setHistorySearch] = useState('');
  const [returnSale, setReturnSale] = useState<SaleRecord | null>(null);
  const [returnItems, setReturnItems] = useState<SaleItemRecord[]>([]);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('');
  const [cancelTarget, setCancelTarget] = useState<SaleRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');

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

  const supplyType = useMemo(
    () => determineSupplyType(business.gstStateCode || '37', placeOfSupplyCode),
    [business.gstStateCode, placeOfSupplyCode]
  );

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
      const effectiveRate =
        variant && variant.priceLocked && role !== 'admin' ? variant.sellingPrice : line.rate;
      const calc = calculateLineItemGst({
        quantity: resolved.rateQty,
        rate: effectiveRate,
        discountPercent: line.discountPercent,
        gstRate: line.gstRate,
        taxInclusive: pricingMode === 'inclusive',
        supplyType,
      });
      return { line, prod, variant, billingUnit, resolved, effectiveRate, calc };
    });
  }, [lines, products, productVariants, pricingMode, supplyType, role]);

  const totals = useMemo(
    () => calculateInvoiceTotals(computedLines.map((c) => c.calc)),
    [computedLines]
  );

  const effectivePaid = autoPayFull
    ? paymentMethod === 'credit'
      ? 0
      : totals.grandTotal
    : paidAmount;

  const { hasStockShortage, shortageByVariant, shortageByProduct } = useMemo(() => {
    const reqByVar = new Map<string, number>();
    const reqByProd = new Map<string, number>();
    for (const c of computedLines) {
      if (c.variant) {
        reqByVar.set(c.variant.id, round2((reqByVar.get(c.variant.id) || 0) + c.resolved.baseQty));
      } else if (c.prod) {
        reqByProd.set(c.prod.id, round2((reqByProd.get(c.prod.id) || 0) + c.resolved.baseQty));
      }
    }
    const shortVars = new Set<string>();
    const shortProds = new Set<string>();
    for (const [vid, qty] of reqByVar.entries()) {
      const v = productVariants.find((x) => x.id === vid);
      if (v && qty > v.currentStock) shortVars.add(vid);
    }
    for (const [pid, qty] of reqByProd.entries()) {
      const p = products.find((x) => x.id === pid);
      if (p && qty > p.currentStock) shortProds.add(pid);
    }
    return {
      hasStockShortage: shortVars.size > 0 || shortProds.size > 0,
      shortageByVariant: shortVars,
      shortageByProduct: shortProds,
    };
  }, [computedLines, products, productVariants]);

  const addProductOrVariantToCart = (productId: string, variantId?: string) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    if (!prod.active) {
      notify('error', `Product "${prod.name}" is inactive.`);
      return;
    }

    const activeVars = variantsByProduct.get(productId) || [];
    const chosenVar = variantId
      ? productVariants.find((v) => v.id === variantId && v.active)
      : activeVars.length > 0
      ? activeVars[0]
      : undefined;

    if (variantId && !chosenVar) {
      notify('error', 'Selected variant is inactive or missing.');
      return;
    }

    const initialUnit: VariantDisplayUnit | undefined = chosenVar
      ? chosenVar.baseUnit === 'g'
        ? 'kg'
        : chosenVar.displayUnit
      : undefined;

    setLines((prev) => {
      const existing = prev.find(
        (l) => l.productId === productId && (l.variantId || '') === (chosenVar?.id || '')
      );
      if (existing) {
        return prev.map((l) =>
          l.key === existing.key ? { ...l, quantity: round2(l.quantity + (existing.billingUnit === 'g' ? 50 : 1)) } : l
        );
      }
      return [
        ...prev,
        {
          key: `${Date.now()}_${Math.random()}`,
          productId: prod.id,
          variantId: chosenVar?.id,
          billingUnit: initialUnit,
          quantity: 1,
          rate: chosenVar ? chosenVar.sellingPrice : prod.sellingPrice,
          discountPercent: 0,
          gstRate: prod.gstRate,
        },
      ];
    });
  };

  const handleCartVariantChange = (lineKey: string, newVariantId: string) => {
    const v = productVariants.find((x) => x.id === newVariantId);
    if (!v) return;
    setLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? {
              ...l,
              variantId: v.id,
              billingUnit: v.baseUnit === 'g' ? 'kg' : v.displayUnit,
              quantity: 1,
              rate: v.sellingPrice,
            }
          : l
      )
    );
  };

  const handleBillingUnitToggle = (lineKey: string, nextUnit: 'g' | 'kg') => {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== lineKey || l.billingUnit === nextUnit) return l;
        const convertedQty =
          nextUnit === 'g'
            ? convertWeightToGrams(l.quantity, 'kg')
            : convertGramsToKg(l.quantity);
        return {
          ...l,
          billingUnit: nextUnit,
          quantity: convertedQty > 0 ? convertedQty : nextUnit === 'g' ? 100 : 1,
        };
      })
    );
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim().toLowerCase();
    if (!code) return;

    // 1. Check variant SKU first
    const matchedVar = productVariants.find((v) => v.active && v.sku.toLowerCase() === code);
    if (matchedVar) {
      addProductOrVariantToCart(matchedVar.productId, matchedVar.id);
      setBarcodeInput('');
      return;
    }

    // 2. Fallback to product barcode or code
    const matchedProd = products.find(
      (p) => p.active && (p.barcode.toLowerCase() === code || p.productCode.toLowerCase() === code)
    );
    if (!matchedProd) {
      notify('error', `No active product or variant SKU found for "${barcodeInput}".`);
      return;
    }
    addProductOrVariantToCart(matchedProd.id);
    setBarcodeInput('');
  };

  const matchingProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    return products
      .filter((p) => {
        if (!p.active) return false;
        if (!q) return true;
        const pVars = variantsByProduct.get(p.id) || [];
        const varMatch = pVars.some(
          (v) => v.variantName.toLowerCase().includes(q) || v.sku.toLowerCase().includes(q)
        );
        return (
          p.name.toLowerCase().includes(q) ||
          p.productCode.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.hsnCode.toLowerCase().includes(q) ||
          varMatch
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 24);
  }, [products, variantsByProduct, productQuery]);

  const handleCustomerSelect = (cid: string) => {
    setCustomerId(cid);
    if (!cid) {
      setCustomerName('Walk-in Customer');
      setCustomerPhone('');
      setCustomerAddress('');
      setCustomerGstin('');
      setPlaceOfSupplyState(business.registrationState || 'Andhra Pradesh');
      setPlaceOfSupplyCode(business.gstStateCode || '37');
      return;
    }
    const cust = customers.find((c) => c.id === cid);
    if (cust) {
      setCustomerName(cust.name);
      setCustomerPhone(cust.phone);
      setCustomerAddress(cust.address);
      setCustomerGstin(cust.gstin);
      setPlaceOfSupplyState(cust.state);
      setPlaceOfSupplyCode(cust.stateCode);
    }
  };

  const handleCompleteSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    if (lines.length === 0) {
      notify('error', 'Add at least one product to bill.');
      return;
    }
    if (customerGstin.trim()) {
      const g = validateGstin(customerGstin);
      if (!g.valid) {
        notify('error', g.error || 'Invalid Customer GSTIN.');
        return;
      }
    }
    if (hasStockShortage && !(adminOverrideUsed && role === 'admin')) {
      notify(
        'error',
        'Requested quantity exceeds available stock. Adjust quantities or request Admin override.'
      );
      return;
    }

    setSaving(true);
    try {
      const res = await recordSaleTransaction(
        {
          customInvoiceNumber: customInvoiceNumber.trim() || undefined,
          invoiceDate,
          customerId,
          customerName,
          customerPhone,
          customerAddress,
          customerGstin,
          placeOfSupplyState,
          placeOfSupplyCode,
          supplyType,
          pricingMode,
          paymentMethod,
          paidAmount: Number(effectivePaid),
          adminOverrideUsed: Boolean(adminOverrideUsed && role === 'admin'),
          items: computedLines.map((c) => ({
            productId: c.line.productId,
            variantId: c.line.variantId,
            billingUnit: c.line.variantId ? c.billingUnit : undefined,
            quantity: Number(c.line.quantity),
            rate: Number(c.effectiveRate),
            discountPercent: Number(c.line.discountPercent),
            gstRate: Number(c.line.gstRate),
          })),
        },
        actor
      );
      notify('success', `GST Tax Invoice ${res.invoiceNumber} generated! Stock deducted.`);
      setLines([]);
      setCustomInvoiceNumber('');
      setAdminOverrideUsed(false);
      setAutoPayFull(true);
      onOpenInvoice(res.saleId);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to complete sale.');
    } finally {
      setSaving(false);
    }
  };

  const getReturnRowKey = (it: SaleItemRecord) => it.id || it.variantId || it.productId;

  const openReturnModal = async (s: SaleRecord) => {
    setReturnSale(s);
    setReturnReason('');
    try {
      const items = await getSaleItems(s.id);
      setReturnItems(items);
      const qMap: Record<string, number> = {};
      items.forEach((it) => {
        qMap[getReturnRowKey(it)] = 0;
      });
      setReturnQtys(qMap);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load invoice items.');
    }
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !returnSale) return;
    const chosen = returnItems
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
    if (chosen.length === 0) {
      notify('error', 'Enter a return quantity > 0.');
      return;
    }
    setSaving(true);
    try {
      const res = await recordSalesReturnTransaction(
        {
          saleId: returnSale.id,
          returnDate: todayIsoDate(),
          reason: returnReason,
          items: chosen,
        },
        actor
      );
      notify('success', `Sales Return & Credit Note ${res.creditNoteNumber} issued. Stock restored.`);
      setReturnSale(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sales return failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelSale = async () => {
    if (!actor || !cancelTarget) return;
    setSaving(true);
    try {
      await cancelSaleInvoiceTransaction(cancelTarget.id, cancelReason, actor);
      notify('info', `Invoice ${cancelTarget.invoiceNumber} cancelled and stock restored.`);
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to cancel invoice.');
    } finally {
      setSaving(false);
    }
  };

  const filteredSales = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return sales
      .filter((s) => {
        if (!q) return true;
        return (
          s.invoiceNumber.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.customerPhone.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.invoiceDate > a.invoiceDate ? 1 : -1));
  }, [sales, historySearch]);

  const previewInvNo =
    customInvoiceNumber.trim() ||
    formatInvoiceSeq(business.invoiceSeriesPrefix, business.nextInvoiceNumber);

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Sales &amp; POS Billing</h1>
        <p className="text-sm text-slate-500">
          Select products &amp; variants, bill packets or loose weights (g/kg), and generate stock-locked GST invoices
        </p>
      </div>

      <div className="flex items-center gap-6 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('pos')}
          className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
            tab === 'pos'
              ? 'border-blue-600 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          New GST Sale
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
            tab === 'history'
              ? 'border-blue-600 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Sales &amp; Returns ({sales.length})
        </button>
      </div>

      {tab === 'pos' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-10">
          {/* Left: Product & Variant Search / Barcode Catalog */}
          <div className="xl:col-span-5 space-y-5">
            <form onSubmit={handleBarcodeSubmit} className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Barcode / SKU Scanner
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="Scan barcode or type variant SKU..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md font-mono-tabular focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 whitespace-nowrap"
                >
                  Add
                </button>
              </div>
            </form>

            <div className="space-y-3 pt-4 border-t border-slate-200">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="Search product, variant, SKU, or HSN..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="max-h-[500px] overflow-y-auto divide-y divide-slate-100">
                {matchingProducts.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    No active products found.
                  </p>
                ) : (
                  matchingProducts.map((p) => {
                    const pVars = variantsByProduct.get(p.id) || [];
                    if (pVars.length === 0) {
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => addProductOrVariantToCart(p.id)}
                          className="w-full py-2.5 px-2 text-left flex items-center justify-between gap-3 hover:bg-slate-50 rounded transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate">{p.name}</p>
                            <p className="text-xs text-slate-500 font-mono-tabular">
                              {p.productCode} · HSN {p.hsnCode} · GST {p.gstRate}%
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="text-sm font-semibold text-slate-900 font-mono-tabular">
                              {formatINR(p.sellingPrice)}
                            </p>
                            <p
                              className={`text-xs font-mono-tabular ${
                                p.currentStock <= 0
                                  ? 'text-red-600'
                                  : p.currentStock <= p.minStockLevel
                                  ? 'text-orange-600'
                                  : 'text-green-600'
                              }`}
                            >
                              Stock: {p.currentStock} {p.unit}
                            </p>
                          </div>
                        </button>
                      );
                    }

                    return (
                      <div key={p.id} className="py-2.5 px-2 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate">{p.name}</p>
                            <p className="text-[11px] text-slate-500 font-mono-tabular">
                              {p.productCode} · HSN {p.hsnCode} · GST {p.gstRate}%
                            </p>
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {pVars.length} variants
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {pVars.map((v) => (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => addProductOrVariantToCart(p.id, v.id)}
                              className="text-left px-2.5 py-1.5 rounded-md border border-slate-200 hover:border-blue-600 hover:bg-slate-50 transition-colors"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-medium text-slate-900 truncate flex items-center gap-1">
                                  {v.variantName}
                                  {v.priceLocked && (
                                    <Lock className="w-2.5 h-2.5 text-orange-600 shrink-0" />
                                  )}
                                </span>
                                <span className="text-xs font-mono-tabular font-semibold text-slate-900 shrink-0">
                                  {formatINR(v.sellingPrice)}
                                  <span className="text-[10px] text-slate-400 font-normal">
                                    {formatVariantRateLabel(v.rateUnit)}
                                  </span>
                                </span>
                              </div>
                              <div
                                className={`text-[10px] font-mono-tabular mt-0.5 ${
                                  v.currentStock <= 0
                                    ? 'text-red-600'
                                    : v.currentStock <= v.minStockLevel
                                    ? 'text-orange-600'
                                    : 'text-green-600'
                                }`}
                              >
                                {formatVariantStock(v.currentStock, v.baseUnit, v.variantType)}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Right: GST Tax Invoice Builder */}
          <form onSubmit={handleCompleteSale} className="xl:col-span-7 space-y-6">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Invoice No (Auto: {formatInvoiceSeq(business.invoiceSeriesPrefix, business.nextInvoiceNumber)})
                  </label>
                  <input
                    type="text"
                    value={customInvoiceNumber}
                    onChange={(e) => setCustomInvoiceNumber(e.target.value)}
                    placeholder={previewInvNo}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Invoice Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pricing Mode
                  </label>
                  <select
                    value={pricingMode}
                    onChange={(e) => setPricingMode(e.target.value as PricingMode)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="exclusive">Tax Exclusive (+ GST)</option>
                    <option value="inclusive">Tax Inclusive (MRP)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Customer</label>
                  <select
                    value={customerId}
                    onChange={(e) => handleCustomerSelect(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Walk-in / Counter Sale</option>
                    {customers
                      .filter((c) => c.active)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.stateCode}) {c.gstin ? `· ${c.gstin}` : ''}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Place of Supply *
                  </label>
                  <select
                    value={placeOfSupplyCode}
                    onChange={(e) => {
                      const st = INDIAN_STATES.find((s) => s.code === e.target.value);
                      if (st) {
                        setPlaceOfSupplyState(st.name);
                        setPlaceOfSupplyCode(st.code);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name} (Code {s.code})
                      </option>
                    ))}
                  </select>
                </div>
                {!customerId && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Customer Name
                      </label>
                      <input
                        type="text"
                        required
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Customer GSTIN (Optional)
                      </label>
                      <input
                        type="text"
                        value={customerGstin}
                        onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                        placeholder="15-digit GSTIN if registered"
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs border-y border-slate-200 py-2.5 text-slate-600">
                <span>
                  Origin:{' '}
                  <strong className="text-slate-900">
                    {business.registrationState} ({business.gstStateCode})
                  </strong>{' '}
                  → Supply:{' '}
                  <strong className="text-slate-900">
                    {placeOfSupplyState} ({placeOfSupplyCode})
                  </strong>
                </span>
                <span className="font-medium text-slate-900">
                  {supplyType === 'intra'
                    ? 'Intra-State Supply: CGST + SGST'
                    : 'Inter-State Supply: IGST'}
                </span>
              </div>
            </div>

            {/* Cart Items */}
            <div className="border-t border-slate-200 pt-4">
              <div className="pb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Invoice Line Items ({lines.length})
                </h3>
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setLines([])}
                    className="text-xs text-red-600 hover:underline"
                  >
                    Clear Cart
                  </button>
                )}
              </div>

              {computedLines.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  Select a product variant on the left or scan a SKU/barcode to build the invoice.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left bg-white">
                    <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2 font-medium">Item / Variant</th>
                        <th className="px-3 py-2 font-medium w-32">Qty / Unit</th>
                        <th className="px-3 py-2 font-medium w-24">Rate</th>
                        <th className="px-3 py-2 font-medium w-16">Disc%</th>
                        <th className="px-3 py-2 font-medium w-18">GST%</th>
                        <th className="px-3 py-2 font-medium text-right">Total</th>
                        <th className="px-3 py-2 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {computedLines.map(({ line, prod, variant, billingUnit, resolved, effectiveRate, calc }) => {
                        const overStock = variant
                          ? shortageByVariant.has(variant.id)
                          : prod
                          ? shortageByProduct.has(prod.id)
                          : false;
                        const pVars = prod ? variantsByProduct.get(prod.id) || [] : [];
                        const isRateLocked = Boolean(variant?.priceLocked && role !== 'admin');

                        return (
                          <tr key={line.key} className={overStock ? 'bg-red-50' : ''}>
                            <td className="px-3 py-2 space-y-1">
                              <div className="font-medium text-slate-900">{prod?.name}</div>
                              {pVars.length > 0 && (
                                <select
                                  value={line.variantId || ''}
                                  onChange={(e) => handleCartVariantChange(line.key, e.target.value)}
                                  className="px-2 py-0.5 text-xs border border-slate-200 rounded bg-white text-slate-700"
                                >
                                  {pVars.map((v) => (
                                    <option key={v.id} value={v.id}>
                                      {v.variantName} ({v.sku})
                                    </option>
                                  ))}
                                </select>
                              )}
                              <div className="text-[11px] text-slate-500 font-mono-tabular">
                                HSN {prod?.hsnCode} · Avail:{' '}
                                {variant
                                  ? formatVariantStock(variant.currentStock, variant.baseUnit, variant.variantType)
                                  : `${prod?.currentStock} ${prod?.unit}`}
                                {overStock && (
                                  <span className="text-red-600 font-semibold"> · Exceeds Stock!</span>
                                )}
                              </div>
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
                                        l.key === line.key
                                          ? { ...l, quantity: Number(e.target.value) }
                                          : l
                                      )
                                    )
                                  }
                                  className="w-16 px-2 py-1 text-sm border border-slate-200 rounded font-mono-tabular"
                                />
                                {variant?.baseUnit === 'g' ? (
                                  <div className="inline-flex border border-slate-200 rounded overflow-hidden text-[11px]">
                                    <button
                                      type="button"
                                      onClick={() => handleBillingUnitToggle(line.key, 'g')}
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
                                      onClick={() => handleBillingUnitToggle(line.key, 'kg')}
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
                                  {billingUnit === 'g'
                                    ? `= ${convertGramsToKg(line.quantity)} kg`
                                    : `= ${resolved.baseQty} g`}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                disabled={isRateLocked}
                                value={effectiveRate}
                                onChange={(e) =>
                                  setLines((prev) =>
                                    prev.map((l) =>
                                      l.key === line.key ? { ...l, rate: Number(e.target.value) } : l
                                    )
                                  )
                                }
                                className="w-full px-2 py-1 text-sm border border-slate-200 rounded font-mono-tabular disabled:bg-orange-50 disabled:text-orange-800"
                              />
                              <div className="text-[10px] text-slate-400 font-mono-tabular mt-0.5 flex items-center gap-1">
                                {variant ? formatVariantRateLabel(variant.rateUnit) : ''}
                                {variant?.priceLocked && (
                                  <span className="text-orange-600 font-sans font-medium">Fixed</span>
                                )}
                              </div>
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
                                className="w-full px-1.5 py-1 text-sm border border-slate-200 rounded font-mono-tabular"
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
                                className="w-full px-1 py-1 text-sm border border-slate-200 rounded bg-white font-mono-tabular"
                              >
                                {GST_RATES.map((r) => (
                                  <option key={r} value={r}>
                                    {r}%
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular font-semibold">
                              {formatINR(calc.totalAmount)}
                            </td>
                            <td className="px-3 py-2">
                              <button
                                type="button"
                                onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                                className="text-slate-400 hover:text-red-600"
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
              )}
            </div>

            {hasStockShortage && (
              <div className="bg-red-50 border border-red-200 rounded-md p-4 space-y-2">
                <div className="text-red-600 text-sm font-medium">
                  Requested quantity exceeds available stock for one or more items.
                </div>
                {role === 'admin' ? (
                  <label className="inline-flex items-center gap-2 text-xs text-red-800 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={adminOverrideUsed}
                      onChange={(e) => setAdminOverrideUsed(e.target.checked)}
                    />
                    Enable Admin Approved Stock Exception (Allow Oversell)
                  </label>
                ) : (
                  <p className="text-xs text-red-600">
                    Staff accounts cannot override stock limits. Reduce quantities or contact an Administrator.
                  </p>
                )}
              </div>
            )}

            {/* Payment & Tax Summary */}
            <div className="border-t border-slate-200 pt-5 grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-3">
                <label className="block text-xs font-medium text-slate-700">Payment Method</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['cash', 'upi', 'card', 'credit'] as PaymentMethod[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(m);
                        if (m === 'credit') {
                          setAutoPayFull(false);
                          setPaidAmount(0);
                        } else {
                          setAutoPayFull(true);
                        }
                      }}
                      className={`py-2 text-xs font-medium rounded-lg border uppercase ${
                        paymentMethod === m
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPayFull}
                      onChange={(e) => {
                        setAutoPayFull(e.target.checked);
                        if (!e.target.checked) setPaidAmount(0);
                      }}
                    />
                    Full payment received
                  </label>
                </div>
                {!autoPayFull && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Amount Received (₹)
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
                  </div>
                )}
                <p className="text-xs text-slate-500 italic pt-1">
                  {amountInWordsINR(totals.grandTotal)}
                </p>
              </div>

              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-slate-600">
                  <span>Taxable Value</span>
                  <span className="font-mono-tabular">{formatINR(totals.taxableValue)}</span>
                </div>
                {totals.discountTotal > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Discount</span>
                    <span className="font-mono-tabular">-{formatINR(totals.discountTotal)}</span>
                  </div>
                )}
                {supplyType === 'intra' ? (
                  <>
                    <div className="flex justify-between text-slate-600">
                      <span>CGST</span>
                      <span className="font-mono-tabular">{formatINR(totals.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>SGST</span>
                      <span className="font-mono-tabular">{formatINR(totals.sgstTotal)}</span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between text-slate-600">
                    <span>IGST</span>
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
                  <span>Balance Due</span>
                  <span className="font-mono-tabular font-medium text-orange-600">
                    {formatINR(Math.max(0, totals.grandTotal - effectivePaid))}
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={saving || lines.length === 0}
                  className="w-full mt-2 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Generating GST Invoice...' : 'Finalize & Generate GST Invoice'}
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search invoices by number or customer..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="border-t border-slate-200">
            {filteredSales.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">No invoices found.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left bg-white">
                  <thead className="text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-3 pr-4 font-medium">Invoice No</th>
                      <th className="py-3 px-4 font-medium">Date</th>
                      <th className="py-3 px-4 font-medium">Customer</th>
                      <th className="py-3 px-4 font-medium">Supply</th>
                      <th className="py-3 px-4 font-medium text-right">Taxable</th>
                      <th className="py-3 px-4 font-medium text-right">GST</th>
                      <th className="py-3 px-4 font-medium text-right">Total</th>
                      <th className="py-3 px-4 font-medium text-right">Status</th>
                      <th className="py-3 pl-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredSales.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-3 pr-4 font-mono-tabular font-medium text-slate-900">
                          <button
                            type="button"
                            onClick={() => onOpenInvoice(s.id)}
                            className="text-slate-900 underline underline-offset-4 hover:text-slate-600"
                          >
                            {s.invoiceNumber}
                          </button>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-slate-600">{s.invoiceDate}</td>
                        <td className="py-3 px-4 text-slate-900">{s.customerName}</td>
                        <td className="py-3 px-4 text-xs text-slate-600 capitalize">
                          {s.supplyType} ({s.placeOfSupplyCode})
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular">
                          {formatINR(s.taxableValue)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular text-slate-600">
                          {formatINR(s.cgstTotal + s.sgstTotal + s.igstTotal)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                          {formatINR(s.grandTotal)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span
                            className={`text-xs font-medium ${
                              s.status === 'cancelled'
                                ? 'text-red-600'
                                : s.paymentStatus === 'paid'
                                ? 'text-green-600'
                                : 'text-orange-600'
                            }`}
                          >
                            {s.status === 'cancelled'
                              ? 'Cancelled'
                              : s.paymentStatus === 'paid'
                              ? 'Paid'
                              : `Due ${formatINR(s.balanceDue)}`}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {s.status === 'finalized' && (
                              <button
                                type="button"
                                onClick={() => openReturnModal(s)}
                                className="p-1.5 text-slate-500 hover:text-slate-900"
                                title="Sales Return & Credit Note"
                              >
                                <RotateCcw className="w-4 h-4" />
                              </button>
                            )}
                            {s.status === 'finalized' && role === 'admin' && (
                              <button
                                type="button"
                                onClick={() => setCancelTarget(s)}
                                className="p-1.5 text-slate-500 hover:text-red-600"
                                title="Cancel Invoice (Admin)"
                              >
                                <Ban className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sales Return & Credit Note Modal */}
      {returnSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Sales Return &amp; Credit Note — {returnSale.invoiceNumber}
                </h2>
                <p className="text-xs text-slate-500">Customer: {returnSale.customerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setReturnSale(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReturnSubmit} className="space-y-4">
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-sm text-left bg-white">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Product / Variant</th>
                      <th className="px-3 py-2 text-right">Billed Qty</th>
                      <th className="px-3 py-2 text-right">Rate</th>
                      <th className="px-3 py-2 text-right">Return Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {returnItems.map((it) => {
                      const rowKey = getReturnRowKey(it);
                      return (
                        <tr key={rowKey}>
                          <td className="px-3 py-2">
                            <div className="font-medium text-slate-900">{it.productName}</div>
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
                              className="w-24 px-2 py-1 text-right border border-slate-200 rounded font-mono-tabular"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <input
                type="text"
                required
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Reason for return (e.g. Defective item / Customer exchange)"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReturnSale(null)}
                  className="px-4 py-2 text-sm bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
                >
                  {saving ? 'Issuing Credit Note...' : 'Record Return & Restore Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Cancel Invoice Confirmation */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Cancel Invoice {cancelTarget.invoiceNumber}
            </h2>
            <p className="text-xs text-slate-600">
              Finalized GST invoices are never deleted. Cancelling marks this invoice as cancelled, restores sold stock atomically, and logs the action in the audit trail.
            </p>
            <input
              type="text"
              required
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Cancellation reason (required)"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 text-sm bg-slate-100 rounded-lg"
              >
                Keep Invoice
              </button>
              <button
                type="button"
                disabled={saving || !cancelReason.trim()}
                onClick={handleCancelSale}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg disabled:opacity-50"
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
