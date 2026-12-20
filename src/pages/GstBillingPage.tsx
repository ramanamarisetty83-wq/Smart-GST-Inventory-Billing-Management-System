import React, { useEffect, useMemo, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getSaleItems, incrementPrintCount } from '../services/firestoreService';
import type { SaleItemRecord, SaleRecord } from '../types/domain';
import { formatINR } from '../utils/gst';
import { generateGstInvoicePdf } from '../utils/pdfExport';

interface GstBillingPageProps {
  initialSaleId?: string | null;
}

export const GstBillingPage: React.FC<GstBillingPageProps> = ({ initialSaleId }) => {
  const { sales, creditNotes, debitNotes, business, notify } = useApp();

  const [tab, setTab] = useState<'invoices' | 'credit_notes' | 'debit_notes'>('invoices');
  const [search, setSearch] = useState('');
  const [selectedSale, setSelectedSale] = useState<SaleRecord | null>(null);
  const [items, setItems] = useState<SaleItemRecord[]>([]);
  const [format, setFormat] = useState<'a4' | 'thermal'>('a4');
  const [loadingItems, setLoadingItems] = useState(false);

  const sortedSales = useMemo(
    () =>
      [...sales]
        .filter((s) => {
          const q = search.trim().toLowerCase();
          if (!q) return true;
          return (
            s.invoiceNumber.toLowerCase().includes(q) ||
            s.customerName.toLowerCase().includes(q) ||
            s.customerGstin.toLowerCase().includes(q)
          );
        })
        .sort((a, b) => (b.invoiceDate > a.invoiceDate ? 1 : -1)),
    [sales, search]
  );

  useEffect(() => {
    const targetId = initialSaleId || sortedSales[0]?.id;
    if (!targetId) return;
    const match = sales.find((s) => s.id === targetId);
    if (match && match.id !== selectedSale?.id) {
      loadSale(match);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSaleId, sales.length]);

  const loadSale = async (sale: SaleRecord) => {
    setSelectedSale(sale);
    setLoadingItems(true);
    try {
      const rows = await getSaleItems(sale.id);
      setItems(rows);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load invoice items.');
    } finally {
      setLoadingItems(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!selectedSale) return;
    const isDuplicate = selectedSale.printCount > 0;
    generateGstInvoicePdf(selectedSale, items, business, { format, isDuplicate });
    try {
      await incrementPrintCount(selectedSale.id, selectedSale.printCount);
    } catch {
      // non-blocking
    }
    notify('success', `Downloaded ${format.toUpperCase()} PDF for ${selectedSale.invoiceNumber}.`);
  };

  const handlePrint = async () => {
    if (!selectedSale) return;
    window.print();
    try {
      await incrementPrintCount(selectedSale.id, selectedSale.printCount);
    } catch {
      // non-blocking
    }
  };

  // HSN-wise GST summary for Rule 46 compliance
  const hsnSummary = useMemo(() => {
    const map = new Map<
      string,
      { hsnCode: string; gstRate: number; taxable: number; cgst: number; sgst: number; igst: number }
    >();
    for (const it of items) {
      const key = `${it.hsnCode}_${it.gstRate}`;
      const existing = map.get(key) || {
        hsnCode: it.hsnCode,
        gstRate: it.gstRate,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
      };
      existing.taxable += it.taxableValue;
      existing.cgst += it.cgstAmount;
      existing.sgst += it.sgstAmount;
      existing.igst += it.igstAmount;
      map.set(key, existing);
    }
    return Array.from(map.values());
  }, [items]);

  return (
    <div className="space-y-6">
      <div className="no-print space-y-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">GST Billing &amp; Tax Invoices</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Rule 46 CGST compliant A4 Tax Invoices, 80mm Thermal Receipts, Duplicate Printing, Credit &amp; Debit Notes
          </p>
        </div>
        <div className="flex items-center gap-6 border-b border-slate-200 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('invoices')}
            className={`pb-2.5 text-sm whitespace-nowrap transition-colors -mb-px border-b-2 ${
              tab === 'invoices'
                ? 'border-blue-600 text-slate-900 font-medium'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Tax Invoices ({sales.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('credit_notes')}
            className={`pb-2.5 text-sm whitespace-nowrap transition-colors -mb-px border-b-2 ${
              tab === 'credit_notes'
                ? 'border-blue-600 text-slate-900 font-medium'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Credit Notes ({creditNotes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('debit_notes')}
            className={`pb-2.5 text-sm whitespace-nowrap transition-colors -mb-px border-b-2 ${
              tab === 'debit_notes'
                ? 'border-blue-600 text-slate-900 font-medium'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Debit Notes ({debitNotes.length})
          </button>
        </div>
      </div>

      {tab === 'invoices' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Invoice History List */}
          <div className="no-print lg:col-span-4 lg:border-r lg:border-slate-200 lg:pr-5 flex flex-col max-h-[780px]">
            <div className="pb-3 border-b border-slate-200">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search invoice no or customer..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {sortedSales.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  No invoices generated yet.
                </div>
              ) : (
                sortedSales.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => loadSale(s)}
                    className={`w-full px-3 py-3 text-left hover:bg-slate-50 transition-colors ${
                      selectedSale?.id === s.id ? 'bg-slate-100' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular font-semibold text-sm text-slate-900">
                        {s.invoiceNumber}
                      </span>
                      <span className="font-mono-tabular font-semibold text-sm text-slate-900">
                        {formatINR(s.grandTotal)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between mt-1 text-xs text-slate-500">
                      <span className="truncate max-w-[160px]">{s.customerName}</span>
                      <span className="font-mono-tabular">{s.invoiceDate}</span>
                    </div>
                    <div className="flex items-center justify-between mt-1 text-[11px]">
                      <span className="text-slate-500 uppercase">
                        {s.supplyType} · {s.printCount > 0 ? `Printed ${s.printCount}x` : 'Original'}
                      </span>
                      <span
                        className={
                          s.status === 'cancelled'
                            ? 'text-red-600 font-medium'
                            : s.paymentStatus === 'paid'
                            ? 'text-green-600 font-medium'
                            : 'text-orange-600 font-medium'
                        }
                      >
                        {s.status === 'cancelled' ? 'Cancelled' : s.paymentStatus.toUpperCase()}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Right Live Printable GST Invoice Preview */}
          <div className="lg:col-span-8 space-y-4">
            {selectedSale ? (
              <>
                <div className="no-print border-b border-slate-200 pb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-5">
                    <button
                      type="button"
                      onClick={() => setFormat('a4')}
                      className={`pb-1 text-sm transition-colors border-b-2 ${
                        format === 'a4'
                          ? 'border-blue-600 text-slate-900 font-medium'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      A4 Tax Invoice
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormat('thermal')}
                      className={`pb-1 text-sm transition-colors border-b-2 ${
                        format === 'thermal'
                          ? 'border-blue-600 text-slate-900 font-medium'
                          : 'border-transparent text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      80mm Thermal Receipt
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPdf}
                      disabled={loadingItems}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      Download PDF
                    </button>
                    <button
                      type="button"
                      onClick={handlePrint}
                      disabled={loadingItems}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Printer className="w-4 h-4" />
                      {selectedSale.printCount > 0 ? 'Print Duplicate' : 'Print Invoice'}
                    </button>
                  </div>
                </div>

                {format === 'a4' ? (
                  <div className="print-a4 bg-white border border-slate-300 p-8 space-y-6 text-slate-900 text-xs">
                    {/* Header */}
                    <div className="flex items-start justify-between border-b border-slate-300 pb-4">
                      <div className="space-y-1">
                        {business.logoDataUrl && (
                          <img
                            src={business.logoDataUrl}
                            alt="JP Traders Logo"
                            className="h-12 w-auto object-contain mb-2"
                          />
                        )}
                        <h2 className="text-xl font-bold tracking-tight">JP TRADERS</h2>
                        {business.address && <p className="text-slate-600 max-w-sm">{business.address}</p>}
                        {(business.phone || business.email) && (
                          <p className="text-slate-600">
                            {business.phone && `Phone: ${business.phone}`}{' '}
                            {business.phone && business.email && '·'}{' '}
                            {business.email && `Email: ${business.email}`}
                          </p>
                        )}
                        <p className="text-slate-700 font-medium">
                          GSTIN: <span className="font-mono-tabular">{business.gstin || 'Not Configured'}</span> · State:{' '}
                          {business.registrationState} (Code {business.gstStateCode})
                        </p>
                      </div>
                      <div className="text-right space-y-1">
                        <p className="text-base font-bold text-slate-900 tracking-wide">TAX INVOICE</p>
                        {selectedSale.printCount > 0 && (
                          <p className="text-[11px] font-semibold text-orange-600">
                            DUPLICATE FOR RECIPIENT
                          </p>
                        )}
                        {selectedSale.status === 'cancelled' && (
                          <p className="text-xs font-bold text-red-600">CANCELLED INVOICE</p>
                        )}
                        <p className="font-mono-tabular">
                          Invoice No: <strong>{selectedSale.invoiceNumber}</strong>
                        </p>
                        <p className="font-mono-tabular">Date: {selectedSale.invoiceDate}</p>
                        <p>Financial Year: {business.financialYear}</p>
                      </div>
                    </div>

                    {/* Customer & Place of Supply */}
                    <div className="grid grid-cols-2 gap-6 border-b border-slate-200 pb-4">
                      <div className="space-y-1">
                        <p className="font-semibold text-slate-500 uppercase text-[11px]">Billed To (Recipient)</p>
                        <p className="font-bold text-sm">{selectedSale.customerName}</p>
                        {selectedSale.customerAddress && <p className="text-slate-600">{selectedSale.customerAddress}</p>}
                        {selectedSale.customerPhone && <p className="text-slate-600">Phone: {selectedSale.customerPhone}</p>}
                        <p className="text-slate-700">
                          GSTIN:{' '}
                          <span className="font-mono-tabular">
                            {selectedSale.customerGstin || 'Unregistered'}
                          </span>
                        </p>
                      </div>
                      <div className="space-y-1 text-right">
                        <p className="font-semibold text-slate-500 uppercase text-[11px]">Supply &amp; Payment</p>
                        <p>
                          Place of Supply: <strong>{selectedSale.placeOfSupplyState}</strong> (Code{' '}
                          {selectedSale.placeOfSupplyCode})
                        </p>
                        <p>
                          Tax Treatment:{' '}
                          <strong>
                            {selectedSale.supplyType === 'intra'
                              ? 'Intra-State (CGST + SGST)'
                              : 'Inter-State (IGST)'}
                          </strong>
                        </p>
                        <p>
                          Payment: <span className="uppercase">{selectedSale.paymentMethod}</span> ·{' '}
                          <span className="uppercase font-semibold">{selectedSale.paymentStatus}</span>
                        </p>
                      </div>
                    </div>

                    {/* Items Table */}
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse border border-slate-300 text-xs">
                        <thead className="bg-slate-100">
                          <tr>
                            <th className="border border-slate-300 px-2 py-1.5 text-left">#</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-left">Description</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-left">HSN</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-right">Qty</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-right">Rate</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-right">Disc</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-right">Taxable</th>
                            <th className="border border-slate-300 px-2 py-1.5 text-right">GST%</th>
                            {selectedSale.supplyType === 'intra' ? (
                              <>
                                <th className="border border-slate-300 px-2 py-1.5 text-right">CGST</th>
                                <th className="border border-slate-300 px-2 py-1.5 text-right">SGST</th>
                              </>
                            ) : (
                              <th className="border border-slate-300 px-2 py-1.5 text-right">IGST</th>
                            )}
                            <th className="border border-slate-300 px-2 py-1.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {items.map((it, idx) => (
                            <tr key={it.id || idx}>
                              <td className="border border-slate-300 px-2 py-1.5">{idx + 1}</td>
                              <td className="border border-slate-300 px-2 py-1.5 font-medium">{it.productName}</td>
                              <td className="border border-slate-300 px-2 py-1.5 font-mono-tabular">{it.hsnCode}</td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                {it.quantity} {it.unit}
                              </td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                {it.rate.toFixed(2)}
                              </td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                {it.discountAmount.toFixed(2)}
                              </td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                {it.taxableValue.toFixed(2)}
                              </td>
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                {it.gstRate}%
                              </td>
                              {selectedSale.supplyType === 'intra' ? (
                                <>
                                  <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                    {it.cgstAmount.toFixed(2)}
                                  </td>
                                  <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                    {it.sgstAmount.toFixed(2)}
                                  </td>
                                </>
                              ) : (
                                <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular">
                                  {it.igstAmount.toFixed(2)}
                                </td>
                              )}
                              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono-tabular font-semibold">
                                {it.totalAmount.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Totals & Amount in Words */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
                      <div className="space-y-3">
                        <div>
                          <p className="font-semibold text-slate-500 uppercase text-[11px]">
                            Amount Chargeable (in Words)
                          </p>
                          <p className="font-medium text-slate-900 mt-0.5">{selectedSale.amountInWords}</p>
                        </div>

                        {hsnSummary.length > 0 && (
                          <div>
                            <p className="font-semibold text-slate-500 uppercase text-[11px] mb-1">
                              HSN Tax Summary
                            </p>
                            <table className="w-full border-collapse border border-slate-200 text-[11px]">
                              <thead className="bg-slate-50">
                                <tr>
                                  <th className="border border-slate-200 px-2 py-1 text-left">HSN</th>
                                  <th className="border border-slate-200 px-2 py-1 text-right">Taxable</th>
                                  <th className="border border-slate-200 px-2 py-1 text-right">Rate</th>
                                  <th className="border border-slate-200 px-2 py-1 text-right">Tax</th>
                                </tr>
                              </thead>
                              <tbody>
                                {hsnSummary.map((h) => (
                                  <tr key={`${h.hsnCode}_${h.gstRate}`}>
                                    <td className="border border-slate-200 px-2 py-1 font-mono-tabular">{h.hsnCode}</td>
                                    <td className="border border-slate-200 px-2 py-1 text-right font-mono-tabular">
                                      {h.taxable.toFixed(2)}
                                    </td>
                                    <td className="border border-slate-200 px-2 py-1 text-right font-mono-tabular">
                                      {h.gstRate}%
                                    </td>
                                    <td className="border border-slate-200 px-2 py-1 text-right font-mono-tabular">
                                      {(h.cgst + h.sgst + h.igst).toFixed(2)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between">
                          <span className="text-slate-600">Taxable Value</span>
                          <span className="font-mono-tabular">{formatINR(selectedSale.taxableValue)}</span>
                        </div>
                        {selectedSale.discountTotal > 0 && (
                          <div className="flex justify-between">
                            <span className="text-slate-600">Total Discount</span>
                            <span className="font-mono-tabular">-{formatINR(selectedSale.discountTotal)}</span>
                          </div>
                        )}
                        {selectedSale.supplyType === 'intra' ? (
                          <>
                            <div className="flex justify-between">
                              <span className="text-slate-600">CGST</span>
                              <span className="font-mono-tabular">{formatINR(selectedSale.cgstTotal)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-slate-600">SGST</span>
                              <span className="font-mono-tabular">{formatINR(selectedSale.sgstTotal)}</span>
                            </div>
                          </>
                        ) : (
                          <div className="flex justify-between">
                            <span className="text-slate-600">IGST</span>
                            <span className="font-mono-tabular">{formatINR(selectedSale.igstTotal)}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-slate-600">Round Off</span>
                          <span className="font-mono-tabular">{formatINR(selectedSale.roundOff)}</span>
                        </div>
                        <div className="flex justify-between text-sm font-bold border-t border-slate-300 pt-2">
                          <span>Grand Total</span>
                          <span className="font-mono-tabular">{formatINR(selectedSale.grandTotal)}</span>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>Paid</span>
                          <span className="font-mono-tabular">{formatINR(selectedSale.paidAmount)}</span>
                        </div>
                        {selectedSale.balanceDue > 0 && (
                          <div className="flex justify-between font-semibold text-orange-600">
                            <span>Balance Due</span>
                            <span className="font-mono-tabular">{formatINR(selectedSale.balanceDue)}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Bank & Signature */}
                    <div className="grid grid-cols-2 gap-6 border-t border-slate-300 pt-4">
                      <div className="space-y-0.5 text-slate-600">
                        {(business.bankName || business.bankAccountNo) && (
                          <>
                            <p className="font-semibold text-slate-800">Bank Details</p>
                            <p>
                              {business.bankName} {business.bankBranch && `· ${business.bankBranch}`}
                            </p>
                            <p className="font-mono-tabular">
                              A/C: {business.bankAccountNo} · IFSC: {business.bankIfsc}
                            </p>
                          </>
                        )}
                        <p className="text-[11px] text-slate-500 pt-1">
                          Subject to Andhra Pradesh Jurisdiction.
                        </p>
                      </div>
                      <div className="text-right flex flex-col justify-between">
                        <p className="font-semibold">{business.invoiceSignatureText || 'For JP Traders'}</p>
                        <p className="text-slate-500 pt-8">Authorised Signatory</p>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Thermal 80mm Receipt */
                  <div className="print-thermal mx-auto w-[320px] bg-white border border-slate-300 p-5 font-mono text-xs text-slate-900 space-y-3">
                    <div className="text-center space-y-0.5 border-b border-dashed border-slate-400 pb-2">
                      <p className="font-bold text-sm">JP TRADERS</p>
                      <p className="font-semibold">TAX INVOICE</p>
                      {selectedSale.printCount > 0 && (
                        <p className="text-[10px] font-bold">*** DUPLICATE COPY ***</p>
                      )}
                      {business.address && <p className="text-[10px]">{business.address}</p>}
                      {business.phone && <p className="text-[10px]">Ph: {business.phone}</p>}
                      {business.gstin && <p className="text-[10px]">GSTIN: {business.gstin}</p>}
                      <p className="text-[10px]">
                        State: {business.registrationState} ({business.gstStateCode})
                      </p>
                    </div>

                    <div className="space-y-0.5 border-b border-dashed border-slate-400 pb-2 text-[11px]">
                      <p>Inv: {selectedSale.invoiceNumber}</p>
                      <p>Date: {selectedSale.invoiceDate}</p>
                      <p>Cust: {selectedSale.customerName}</p>
                      {selectedSale.customerGstin && <p>GSTIN: {selectedSale.customerGstin}</p>}
                      <p>
                        Supply: {selectedSale.placeOfSupplyState} ({selectedSale.placeOfSupplyCode})
                      </p>
                    </div>

                    <div className="space-y-1.5 border-b border-dashed border-slate-400 pb-2 text-[11px]">
                      {items.map((it, idx) => (
                        <div key={it.id || idx}>
                          <div className="flex justify-between font-medium">
                            <span className="truncate max-w-[180px]">{it.productName}</span>
                            <span>{it.totalAmount.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between text-[10px] text-slate-600">
                            <span>
                              {it.quantity} {it.unit} x {it.rate.toFixed(2)} (GST {it.gstRate}%)
                            </span>
                            <span>HSN {it.hsnCode}</span>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-1 text-[11px] border-b border-dashed border-slate-400 pb-2">
                      <div className="flex justify-between">
                        <span>Taxable</span>
                        <span>{selectedSale.taxableValue.toFixed(2)}</span>
                      </div>
                      {selectedSale.supplyType === 'intra' ? (
                        <>
                          <div className="flex justify-between">
                            <span>CGST</span>
                            <span>{selectedSale.cgstTotal.toFixed(2)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>SGST</span>
                            <span>{selectedSale.sgstTotal.toFixed(2)}</span>
                          </div>
                        </>
                      ) : (
                        <div className="flex justify-between">
                          <span>IGST</span>
                          <span>{selectedSale.igstTotal.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-bold text-sm pt-1">
                        <span>TOTAL</span>
                        <span>₹{selectedSale.grandTotal.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Paid ({selectedSale.paymentMethod.toUpperCase()})</span>
                        <span>{selectedSale.paidAmount.toFixed(2)}</span>
                      </div>
                      {selectedSale.balanceDue > 0 && (
                        <div className="flex justify-between font-bold">
                          <span>Balance</span>
                          <span>{selectedSale.balanceDue.toFixed(2)}</span>
                        </div>
                      )}
                    </div>

                    <p className="text-[10px] text-center">{selectedSale.amountInWords}</p>
                    <p className="text-[10px] text-center font-semibold">Thank you! Visit Again.</p>
                  </div>
                )}
              </>
            ) : (
              <div className="border-t border-slate-200 py-16 text-center text-sm text-slate-500">
                <p>Select an invoice from the left list to view, print, or download PDF.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'credit_notes' && (
        <div className="border-t border-slate-200 overflow-hidden">
          {creditNotes.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No credit notes issued yet. Record a Sales Return to issue a GST Credit Note.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left bg-white">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Credit Note No</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Against Invoice</th>
                    <th className="px-4 py-3 font-medium">Customer</th>
                    <th className="px-4 py-3 font-medium text-right">Taxable</th>
                    <th className="px-4 py-3 font-medium text-right">GST Reversal</th>
                    <th className="px-4 py-3 font-medium text-right">Total</th>
                    <th className="px-4 py-3 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {creditNotes.map((cn) => (
                    <tr key={cn.id}>
                      <td className="px-4 py-3 font-mono-tabular font-semibold">{cn.noteNumber}</td>
                      <td className="px-4 py-3 font-mono-tabular">{cn.noteDate}</td>
                      <td className="px-4 py-3 font-mono-tabular">{cn.invoiceNumber}</td>
                      <td className="px-4 py-3">{cn.customerName}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular">{formatINR(cn.taxableValue)}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular">
                        {formatINR(cn.cgstTotal + cn.sgstTotal + cn.igstTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                        {formatINR(cn.totalAmount)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{cn.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'debit_notes' && (
        <div className="border-t border-slate-200 overflow-hidden">
          {debitNotes.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              No debit notes issued yet. Record a Purchase Return to issue a GST Debit Note.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left bg-white">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-medium">Debit Note No</th>
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Against Purchase</th>
                    <th className="px-4 py-3 font-medium">Supplier</th>
                    <th className="px-4 py-3 font-medium text-right">Taxable</th>
                    <th className="px-4 py-3 font-medium text-right">GST Reversal</th>
                    <th className="px-4 py-3 font-medium text-right">Total</th>
                    <th className="px-4 py-3 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {debitNotes.map((dn) => (
                    <tr key={dn.id}>
                      <td className="px-4 py-3 font-mono-tabular font-semibold">{dn.noteNumber}</td>
                      <td className="px-4 py-3 font-mono-tabular">{dn.noteDate}</td>
                      <td className="px-4 py-3 font-mono-tabular">{dn.purchaseNumber}</td>
                      <td className="px-4 py-3">{dn.supplierName}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular">{formatINR(dn.taxableValue)}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular">
                        {formatINR(dn.cgstTotal + dn.sgstTotal + dn.igstTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-tabular font-semibold">
                        {formatINR(dn.totalAmount)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{dn.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
