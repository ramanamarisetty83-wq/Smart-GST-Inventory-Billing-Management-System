import React, { useEffect, useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { BUSINESS_ID, db } from '../lib/firebase';
import type { SaleItemRecord } from '../types/domain';
import { formatINR, round2, todayIsoDate } from '../utils/gst';
import {
  formatVariantRateLabel,
  formatVariantStock,
  formatVariantValuation,
} from '../utils/variants';
import { exportRowsToExcel } from '../utils/excelExport';
import { generateReportPdf } from '../utils/pdfExport';

type ReportKey =
  | 'daily_sales'
  | 'weekly_sales'
  | 'monthly_sales'
  | 'annual_sales'
  | 'purchase_report'
  | 'product_sales'
  | 'available_stock'
  | 'low_stock'
  | 'profit_margin'
  | 'customer_outstanding'
  | 'supplier_outstanding'
  | 'gst_summary'
  | 'input_tax'
  | 'output_tax';

const REPORT_TABS: { key: ReportKey; label: string }[] = [
  { key: 'daily_sales', label: 'Daily Sales' },
  { key: 'weekly_sales', label: 'Weekly Sales' },
  { key: 'monthly_sales', label: 'Monthly Sales' },
  { key: 'annual_sales', label: 'Annual Sales' },
  { key: 'purchase_report', label: 'Purchases' },
  { key: 'product_sales', label: 'Product / Variant Sales' },
  { key: 'available_stock', label: 'Available Stock' },
  { key: 'low_stock', label: 'Low Stock' },
  { key: 'profit_margin', label: 'Profit & Margin' },
  { key: 'customer_outstanding', label: 'Customer Due' },
  { key: 'supplier_outstanding', label: 'Supplier Due' },
  { key: 'gst_summary', label: 'GST Summary' },
  { key: 'input_tax', label: 'Input Tax' },
  { key: 'output_tax', label: 'Output Tax' },
];

export const ReportsPage: React.FC = () => {
  const {
    business,
    products,
    productVariants,
    sales,
    purchases,
    customers,
    suppliers,
    expenses,
    creditNotes,
    debitNotes,
    payments,
    notify,
  } = useApp();

  const [report, setReport] = useState<ReportKey>('daily_sales');
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const [toDate, setToDate] = useState(todayIsoDate());
  const [saleItemsCache, setSaleItemsCache] = useState<SaleItemRecord[]>([]);

  useEffect(() => {
    if (report !== 'product_sales') return;
    let cancelled = false;
    const loadAllSaleItems = async () => {
      try {
        const finalized = sales.filter(
          (s) => s.status === 'finalized' && s.invoiceDate >= fromDate && s.invoiceDate <= toDate
        );
        const collected: SaleItemRecord[] = [];
        for (const s of finalized.slice(0, 80)) {
          if (cancelled) return;
          const snap = await getDocs(
            query(collection(db, 'sales', s.id, 'items'), where('businessId', '==', BUSINESS_ID))
          );
          snap.docs.forEach((d) => collected.push(d.data() as SaleItemRecord));
        }
        if (!cancelled) {
          setSaleItemsCache(collected);
        }
      } catch (err) {
        if (!cancelled) {
          notify('error', err instanceof Error ? err.message : 'Failed to load product-wise sales items.');
        }
      }
    };
    loadAllSaleItems();
    return () => {
      cancelled = true;
    };
  }, [report, sales, fromDate, toDate, notify]);

  const activeSalesInRange = useMemo(
    () =>
      sales.filter(
        (s) => s.status === 'finalized' && s.invoiceDate >= fromDate && s.invoiceDate <= toDate
      ),
    [sales, fromDate, toDate]
  );

  const activePurchasesInRange = useMemo(
    () =>
      purchases.filter(
        (p) => p.status === 'active' && p.purchaseDate >= fromDate && p.purchaseDate <= toDate
      ),
    [purchases, fromDate, toDate]
  );

  const expensesInRange = useMemo(
    () => expenses.filter((e) => e.expenseDate >= fromDate && e.expenseDate <= toDate),
    [expenses, fromDate, toDate]
  );

  const creditNotesInRange = useMemo(
    () => creditNotes.filter((c) => c.noteDate >= fromDate && c.noteDate <= toDate),
    [creditNotes, fromDate, toDate]
  );

  const debitNotesInRange = useMemo(
    () => debitNotes.filter((d) => d.noteDate >= fromDate && d.noteDate <= toDate),
    [debitNotes, fromDate, toDate]
  );

  const productIdsWithVariants = useMemo(() => {
    const s = new Set<string>();
    productVariants.forEach((v) => {
      if (v.active) s.add(v.productId);
    });
    return s;
  }, [productVariants]);

  const reportData = useMemo((): {
    title: string;
    subtitle: string;
    columns: string[];
    rows: (string | number)[][];
    summary: { label: string; value: string }[];
  } => {
    const today = todayIsoDate();

    switch (report) {
      case 'daily_sales': {
        const rowsList = sales.filter((s) => s.status === 'finalized' && s.invoiceDate === today);
        return {
          title: 'Daily Sales Report',
          subtitle: `Date: ${today}`,
          columns: ['Invoice No', 'Customer', 'Supply', 'Taxable (₹)', 'GST (₹)', 'Grand Total (₹)', 'Paid (₹)'],
          rows: rowsList.map((s) => [
            s.invoiceNumber,
            s.customerName,
            s.supplyType.toUpperCase(),
            s.taxableValue.toFixed(2),
            (s.cgstTotal + s.sgstTotal + s.igstTotal).toFixed(2),
            s.grandTotal.toFixed(2),
            s.paidAmount.toFixed(2),
          ]),
          summary: [
            { label: 'Invoices Count', value: String(rowsList.length) },
            {
              label: 'Total Sales Value',
              value: formatINR(rowsList.reduce((sum, s) => sum + s.grandTotal, 0)),
            },
          ],
        };
      }

      case 'weekly_sales': {
        const d = new Date();
        d.setDate(d.getDate() - 7);
        const weekAgo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`;
        const rowsList = sales.filter(
          (s) => s.status === 'finalized' && s.invoiceDate >= weekAgo && s.invoiceDate <= today
        );
        return {
          title: 'Weekly Sales Report',
          subtitle: `Period: ${weekAgo} to ${today}`,
          columns: ['Date', 'Invoice No', 'Customer', 'Taxable (₹)', 'GST (₹)', 'Total (₹)'],
          rows: rowsList.map((s) => [
            s.invoiceDate,
            s.invoiceNumber,
            s.customerName,
            s.taxableValue.toFixed(2),
            (s.cgstTotal + s.sgstTotal + s.igstTotal).toFixed(2),
            s.grandTotal.toFixed(2),
          ]),
          summary: [
            {
              label: '7-Day Revenue',
              value: formatINR(rowsList.reduce((sum, s) => sum + s.grandTotal, 0)),
            },
          ],
        };
      }

      case 'monthly_sales': {
        const ym = toDate.slice(0, 7);
        const rowsList = sales.filter((s) => s.status === 'finalized' && s.invoiceDate.startsWith(ym));
        return {
          title: 'Monthly Sales Report',
          subtitle: `Month: ${ym}`,
          columns: ['Date', 'Invoice No', 'Customer', 'Taxable (₹)', 'CGST', 'SGST', 'IGST', 'Total (₹)'],
          rows: rowsList.map((s) => [
            s.invoiceDate,
            s.invoiceNumber,
            s.customerName,
            s.taxableValue.toFixed(2),
            s.cgstTotal.toFixed(2),
            s.sgstTotal.toFixed(2),
            s.igstTotal.toFixed(2),
            s.grandTotal.toFixed(2),
          ]),
          summary: [
            {
              label: 'Monthly Sales Total',
              value: formatINR(rowsList.reduce((sum, s) => sum + s.grandTotal, 0)),
            },
          ],
        };
      }

      case 'annual_sales': {
        const fyYear = toDate.slice(0, 4);
        const monthMap = new Map<string, { count: number; taxable: number; gst: number; total: number }>();
        sales
          .filter((s) => s.status === 'finalized' && s.invoiceDate.startsWith(fyYear))
          .forEach((s) => {
            const m = s.invoiceDate.slice(0, 7);
            const cur = monthMap.get(m) || { count: 0, taxable: 0, gst: 0, total: 0 };
            cur.count += 1;
            cur.taxable += s.taxableValue;
            cur.gst += s.cgstTotal + s.sgstTotal + s.igstTotal;
            cur.total += s.grandTotal;
            monthMap.set(m, cur);
          });
        const entries = Array.from(monthMap.entries()).sort(([a], [b]) => a.localeCompare(b));
        return {
          title: 'Annual Sales Report',
          subtitle: `Calendar Year: ${fyYear} (FY ${business.financialYear})`,
          columns: ['Month', 'Invoices', 'Taxable Value (₹)', 'Output GST (₹)', 'Gross Sales (₹)'],
          rows: entries.map(([m, v]) => [
            m,
            v.count,
            v.taxable.toFixed(2),
            v.gst.toFixed(2),
            v.total.toFixed(2),
          ]),
          summary: [
            {
              label: 'Annual Total',
              value: formatINR(entries.reduce((sum, [, v]) => sum + v.total, 0)),
            },
          ],
        };
      }

      case 'purchase_report':
        return {
          title: 'Purchase Report',
          subtitle: `Period: ${fromDate} to ${toDate}`,
          columns: ['Date', 'Purchase No', 'Supplier', 'Bill No', 'Taxable (₹)', 'Input GST (₹)', 'Total (₹)'],
          rows: activePurchasesInRange.map((p) => [
            p.purchaseDate,
            p.purchaseNumber,
            p.supplierName,
            p.supplierInvoiceNo,
            p.taxableValue.toFixed(2),
            (p.cgstTotal + p.sgstTotal + p.igstTotal).toFixed(2),
            p.grandTotal.toFixed(2),
          ]),
          summary: [
            {
              label: 'Total Purchases',
              value: formatINR(activePurchasesInRange.reduce((sum, p) => sum + p.grandTotal, 0)),
            },
          ],
        };

      case 'product_sales': {
        const map = new Map<
          string,
          { name: string; sku: string; hsn: string; qtyLabel: number; unit: string; taxable: number; gst: number; total: number }
        >();
        for (const it of saleItemsCache) {
          const aggKey = it.variantId || it.productId;
          const cur = map.get(aggKey) || {
            name: it.productName,
            sku: it.sku || '',
            hsn: it.hsnCode,
            qtyLabel: 0,
            unit: it.baseUnit || it.unit,
            taxable: 0,
            gst: 0,
            total: 0,
          };
          cur.qtyLabel += it.baseQty !== undefined ? it.baseQty : it.quantity;
          cur.taxable += it.taxableValue;
          cur.gst += it.cgstAmount + it.sgstAmount + it.igstAmount;
          cur.total += it.totalAmount;
          map.set(aggKey, cur);
        }
        const list = Array.from(map.values()).sort((a, b) => b.total - a.total);
        return {
          title: 'Product & Variant-wise Sales Report',
          subtitle: `Period: ${fromDate} to ${toDate}`,
          columns: ['Item / Variant', 'SKU', 'HSN', 'Qty Sold', 'Taxable (₹)', 'GST (₹)', 'Total Revenue (₹)'],
          rows: list.map((x) => [
            x.name,
            x.sku || '-',
            x.hsn,
            `${round2(x.qtyLabel)} ${x.unit}`,
            x.taxable.toFixed(2),
            x.gst.toFixed(2),
            x.total.toFixed(2),
          ]),
          summary: [
            {
              label: 'Total Product Revenue',
              value: formatINR(list.reduce((s, x) => s + x.total, 0)),
            },
          ],
        };
      }

      case 'available_stock': {
        const prodMap = new Map(products.map((p) => [p.id, p]));
        const rows: (string | number)[][] = [];
        let totalCostVal = 0;

        for (const v of productVariants) {
          if (!v.active) continue;
          const parent = prodMap.get(v.productId);
          const val = formatVariantValuation(v.currentStock, v.purchasePrice, v.baseUnit, v.rateUnit);
          totalCostVal += val;
          rows.push([
            v.sku,
            `${v.productName} — ${v.variantName}`,
            parent?.categoryName || '-',
            formatVariantStock(v.currentStock, v.baseUnit, v.variantType),
            v.variantType === 'grade' ? `Grade (${v.displayUnit})` : v.baseUnit,
            `${v.purchasePrice.toFixed(2)} ${formatVariantRateLabel(v.rateUnit)}`,
            val.toFixed(2),
          ]);
        }

        for (const p of products) {
          if (productIdsWithVariants.has(p.id)) continue;
          const val = round2(Math.max(0, p.currentStock) * p.purchasePrice);
          totalCostVal += val;
          rows.push([
            p.productCode,
            p.name,
            p.categoryName,
            `${p.currentStock} ${p.unit}`,
            p.unit,
            p.purchasePrice.toFixed(2),
            val.toFixed(2),
          ]);
        }

        return {
          title: 'Available Stock Report (Products & Variants)',
          subtitle: `As of ${today}`,
          columns: ['Code / SKU', 'Product / Variant', 'Category', 'Available Stock', 'Base Unit', 'Cost Price', 'Stock Value (₹)'],
          rows,
          summary: [
            {
              label: 'Total Inventory Cost Value',
              value: formatINR(round2(totalCostVal)),
            },
            {
              label: 'Active Stock Lines',
              value: String(rows.length),
            },
          ],
        };
      }

      case 'low_stock': {
        const rows: (string | number)[][] = [];
        for (const v of productVariants) {
          if (!v.active || v.currentStock > v.minStockLevel) continue;
          rows.push([
            v.sku,
            `${v.productName} — ${v.variantName}`,
            formatVariantStock(v.currentStock, v.baseUnit, v.variantType),
            `${v.minStockLevel} ${v.baseUnit}`,
            v.variantType === 'grade' ? `Grade (${v.displayUnit})` : v.baseUnit,
            v.currentStock <= 0 ? 'OUT OF STOCK' : 'LOW STOCK',
          ]);
        }
        for (const p of products) {
          if (!p.active || productIdsWithVariants.has(p.id) || p.currentStock > p.minStockLevel) {
            continue;
          }
          rows.push([
            p.productCode,
            p.name,
            `${p.currentStock} ${p.unit}`,
            `${p.minStockLevel} ${p.unit}`,
            p.unit,
            p.currentStock <= 0 ? 'OUT OF STOCK' : 'LOW STOCK',
          ]);
        }
        return {
          title: 'Low-Stock & Out-of-Stock Report',
          subtitle: `As of ${today}`,
          columns: ['Code / SKU', 'Product / Variant', 'Available', 'Min Level', 'Unit', 'Status'],
          rows,
          summary: [{ label: 'Items Needing Reorder', value: String(rows.length) }],
        };
      }

      case 'profit_margin': {
        const grossRevenueExTax = activeSalesInRange.reduce((s, x) => s + x.taxableValue, 0);
        const grossBilledInclTax = activeSalesInRange.reduce((s, x) => s + x.grandTotal, 0);
        const cogs = activeSalesInRange.reduce((s, x) => s + (x.costTotal || 0), 0);
        const grossMargin = round2(grossRevenueExTax - cogs);
        const grossMarginPct = grossRevenueExTax > 0 ? round2((grossMargin / grossRevenueExTax) * 100) : 0;
        const operatingExpenses = expensesInRange.reduce((s, e) => s + e.amount, 0);
        const accountingProfit = round2(grossMargin - operatingExpenses);
        const cashCollected = payments
          .filter(
            (p) =>
              p.partyType === 'customer' &&
              p.paymentDate >= fromDate &&
              p.paymentDate <= toDate
          )
          .reduce((s, p) => s + p.amount, 0);

        return {
          title: 'Profit, Margin & Cashflow Report',
          subtitle: `Period: ${fromDate} to ${toDate}`,
          columns: ['Financial Metric', 'Definition', 'Amount (₹)'],
          rows: [
            ['Net Revenue (Excl. GST)', 'Taxable value of finalized invoices', grossRevenueExTax.toFixed(2)],
            ['Gross Billed Revenue (Incl. GST)', 'Total invoice value billed to customers', grossBilledInclTax.toFixed(2)],
            ['Cost of Goods Sold (COGS)', 'Purchase cost of sold inventory', cogs.toFixed(2)],
            ['Gross Margin', `Revenue (Excl. GST) minus COGS (${grossMarginPct}%)`, grossMargin.toFixed(2)],
            ['Operating Expenses', 'Recorded business expenses in period', operatingExpenses.toFixed(2)],
            ['Net Accounting Profit', 'Gross Margin minus Operating Expenses', accountingProfit.toFixed(2)],
            ['Actual Cash Collected', 'Customer receipts recorded in period', cashCollected.toFixed(2)],
          ],
          summary: [
            { label: 'Gross Margin', value: `${formatINR(grossMargin)} (${grossMarginPct}%)` },
            { label: 'Net Accounting Profit', value: formatINR(accountingProfit) },
            { label: 'Cash Collected', value: formatINR(cashCollected) },
          ],
        };
      }

      case 'customer_outstanding': {
        const list = customers.filter((c) => c.pendingBalance !== 0);
        return {
          title: 'Customer Outstanding Report',
          subtitle: `As of ${today}`,
          columns: ['Customer Name', 'Phone', 'GSTIN', 'State', 'Total Billed (₹)', 'Pending Receivable (₹)'],
          rows: list.map((c) => [
            c.name,
            c.phone || '-',
            c.gstin || 'Unregistered',
            c.state,
            c.totalPurchases.toFixed(2),
            c.pendingBalance.toFixed(2),
          ]),
          summary: [
            {
              label: 'Total Customer Receivables',
              value: formatINR(list.reduce((s, c) => s + c.pendingBalance, 0)),
            },
          ],
        };
      }

      case 'supplier_outstanding': {
        const list = suppliers.filter((s) => s.outstandingBalance !== 0);
        return {
          title: 'Supplier Outstanding Report',
          subtitle: `As of ${today}`,
          columns: ['Supplier Name', 'Contact', 'GSTIN', 'State', 'Total Purchased (₹)', 'Outstanding Payable (₹)'],
          rows: list.map((s) => [
            s.name,
            s.contactNumber || '-',
            s.gstin || 'Unregistered',
            s.state,
            s.totalPurchases.toFixed(2),
            s.outstandingBalance.toFixed(2),
          ]),
          summary: [
            {
              label: 'Total Supplier Payables',
              value: formatINR(list.reduce((sum, s) => sum + s.outstandingBalance, 0)),
            },
          ],
        };
      }

      case 'gst_summary': {
        const outCgst =
          activeSalesInRange.reduce((s, x) => s + x.cgstTotal, 0) -
          creditNotesInRange.reduce((s, c) => s + c.cgstTotal, 0);
        const outSgst =
          activeSalesInRange.reduce((s, x) => s + x.sgstTotal, 0) -
          creditNotesInRange.reduce((s, c) => s + c.sgstTotal, 0);
        const outIgst =
          activeSalesInRange.reduce((s, x) => s + x.igstTotal, 0) -
          creditNotesInRange.reduce((s, c) => s + c.igstTotal, 0);

        const inCgst =
          activePurchasesInRange.reduce((s, x) => s + x.cgstTotal, 0) -
          debitNotesInRange.reduce((s, d) => s + d.cgstTotal, 0);
        const inSgst =
          activePurchasesInRange.reduce((s, x) => s + x.sgstTotal, 0) -
          debitNotesInRange.reduce((s, d) => s + d.sgstTotal, 0);
        const inIgst =
          activePurchasesInRange.reduce((s, x) => s + x.igstTotal, 0) -
          debitNotesInRange.reduce((s, d) => s + d.igstTotal, 0);

        const netTotal = round2(outCgst + outSgst + outIgst - (inCgst + inSgst + inIgst));
        return {
          title: 'GST Tax Reconciliation Summary',
          subtitle: `Period: ${fromDate} to ${toDate}`,
          columns: ['Tax Head', 'Net Output Tax (₹)', 'Net Input Tax Credit (₹)', 'Net Liability / (Credit) (₹)'],
          rows: [
            ['CGST', outCgst.toFixed(2), inCgst.toFixed(2), (outCgst - inCgst).toFixed(2)],
            ['SGST', outSgst.toFixed(2), inSgst.toFixed(2), (outSgst - inSgst).toFixed(2)],
            ['IGST', outIgst.toFixed(2), inIgst.toFixed(2), (outIgst - inIgst).toFixed(2)],
            [
              'TOTAL GST',
              (outCgst + outSgst + outIgst).toFixed(2),
              (inCgst + inSgst + inIgst).toFixed(2),
              netTotal.toFixed(2),
            ],
          ],
          summary: [
            { label: 'Net Output GST (after Credit Notes)', value: formatINR(outCgst + outSgst + outIgst) },
            { label: 'Net Input GST (after Debit Notes)', value: formatINR(inCgst + inSgst + inIgst) },
            { label: 'Estimated Net GST Payable / (ITC)', value: formatINR(netTotal) },
          ],
        };
      }

      case 'input_tax':
        return {
          title: 'Input Tax Summary (Purchases)',
          subtitle: `Period: ${fromDate} to ${toDate}`,
          columns: ['Date', 'Purchase No', 'Supplier GSTIN', 'Supply', 'Taxable', 'CGST', 'SGST', 'IGST'],
          rows: activePurchasesInRange.map((p) => [
            p.purchaseDate,
            p.purchaseNumber,
            p.supplierGstin || 'Unregistered',
            p.supplyType.toUpperCase(),
            p.taxableValue.toFixed(2),
            p.cgstTotal.toFixed(2),
            p.sgstTotal.toFixed(2),
            p.igstTotal.toFixed(2),
          ]),
          summary: [
            {
              label: 'Total Input Tax',
              value: formatINR(
                activePurchasesInRange.reduce(
                  (s, p) => s + p.cgstTotal + p.sgstTotal + p.igstTotal,
                  0
                )
              ),
            },
          ],
        };

      case 'output_tax':
        return {
          title: 'Output Tax Summary (Sales)',
          subtitle: `Period: ${fromDate} to ${toDate}`,
          columns: ['Date', 'Invoice No', 'Customer GSTIN', 'POS', 'Taxable', 'CGST', 'SGST', 'IGST'],
          rows: activeSalesInRange.map((s) => [
            s.invoiceDate,
            s.invoiceNumber,
            s.customerGstin || 'Unregistered',
            s.placeOfSupplyCode,
            s.taxableValue.toFixed(2),
            s.cgstTotal.toFixed(2),
            s.sgstTotal.toFixed(2),
            s.igstTotal.toFixed(2),
          ]),
          summary: [
            {
              label: 'Total Output Tax',
              value: formatINR(
                activeSalesInRange.reduce((sum, s) => sum + s.cgstTotal + s.sgstTotal + s.igstTotal, 0)
              ),
            },
          ],
        };
    }
  }, [
    report,
    fromDate,
    toDate,
    sales,
    products,
    productVariants,
    productIdsWithVariants,
    customers,
    suppliers,
    expensesInRange,
    activeSalesInRange,
    activePurchasesInRange,
    creditNotesInRange,
    debitNotesInRange,
    payments,
    saleItemsCache,
    business.financialYear,
  ]);

  const handleExportPdf = () => {
    generateReportPdf(
      reportData.title,
      reportData.subtitle,
      reportData.columns,
      reportData.rows,
      business,
      reportData.summary
    );
    notify('success', `Exported ${reportData.title} to PDF.`);
  };

  const handleExportExcel = () => {
    const mapped = reportData.rows.map((r) => {
      const obj: Record<string, string | number> = {};
      reportData.columns.forEach((col, i) => {
        obj[col] = r[i];
      });
      return obj;
    });
    exportRowsToExcel(`${report}_${todayIsoDate()}.xlsx`, reportData.title, mapped);
    notify('success', `Exported ${reportData.title} to Excel.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Reports &amp; GST Analytics</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Sales, variant-level stock, low-stock alerts, profit &amp; margin, outstanding balances, and GST summaries
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-slate-600" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Report Selector Tabs & Date Range */}
      <div className="space-y-4">
        <div className="flex items-center gap-5 border-b border-slate-200 overflow-x-auto pb-0">
          {REPORT_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setReport(t.key)}
              className={`pb-2.5 text-xs sm:text-sm whitespace-nowrap transition-colors -mb-px border-b-2 ${
                report === t.key
                  ? 'border-blue-600 text-slate-900 font-medium'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-500 font-medium">From:</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-md font-mono-tabular bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-500 font-medium">To:</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-200 rounded-md font-mono-tabular bg-white focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {(report === 'gst_summary' || report === 'input_tax' || report === 'output_tax') && (
        <p className="border-l-2 border-slate-300 pl-3 text-xs text-slate-600 max-w-3xl">
          GST reports provide ledger-backed tax summaries for GSTR-1 / GSTR-3B reconciliation. Review with your Chartered Accountant or GST portal before filing; this system does not auto-submit returns to the GSTN portal.
        </p>
      )}

      {/* Summary Strip */}
      {reportData.summary.length > 0 && (
        <div
          className={`grid grid-cols-1 border-y border-slate-200 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 ${
            reportData.summary.length === 1
              ? 'sm:grid-cols-1'
              : reportData.summary.length === 2
              ? 'sm:grid-cols-2'
              : 'sm:grid-cols-3'
          }`}
        >
          {reportData.summary.map((s) => (
            <div key={s.label} className="py-4 sm:px-5 first:sm:pl-0 last:sm:pr-0">
              <p className="text-xs font-medium text-slate-500">{s.label}</p>
              <p className="text-xl font-semibold text-slate-900 font-mono-tabular mt-1">{s.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Report Table */}
      <div className="border-t border-slate-200 overflow-hidden">
        <div className="py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{reportData.title}</h2>
            <p className="text-xs text-slate-500">{reportData.subtitle}</p>
          </div>
          <span className="text-xs text-slate-500 font-mono-tabular">{reportData.rows.length} rows</span>
        </div>
        {reportData.rows.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No matching transactions for this report and date range.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left bg-white">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  {reportData.columns.map((c) => (
                    <th key={c} className="px-4 py-2.5 font-medium whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reportData.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-slate-50">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-4 py-2.5 ${
                          typeof cell === 'number' || /^\d+\.\d{2}$/.test(String(cell))
                            ? 'font-mono-tabular text-slate-900'
                            : 'text-slate-700'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
