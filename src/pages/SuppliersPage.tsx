import React, { useMemo, useState } from 'react';
import { Edit2, Plus, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { recordPaymentTransaction, saveSupplier } from '../services/firestoreService';
import { INDIAN_STATES, type SettlementMethod, type SupplierRecord } from '../types/domain';
import { formatINR, todayIsoDate, validateGstin } from '../utils/gst';

export const SuppliersPage: React.FC = () => {
  const { suppliers, purchases, actor, notify } = useApp();

  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<SupplierRecord | null>(null);
  const [paySupplier, setPaySupplier] = useState<SupplierRecord | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<SettlementMethod>('bank_transfer');
  const [payPurchaseId, setPayPurchaseId] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    name: '',
    contactNumber: '',
    email: '',
    address: '',
    gstin: '',
    state: 'Andhra Pradesh',
    stateCode: '37',
    active: true,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers
      .filter((s) => {
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.contactNumber.toLowerCase().includes(q) ||
          s.gstin.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [suppliers, search]);

  const openNew = () => {
    setEditing(null);
    setForm({
      name: '',
      contactNumber: '',
      email: '',
      address: '',
      gstin: '',
      state: 'Andhra Pradesh',
      stateCode: '37',
      active: true,
    });
    setShowModal(true);
  };

  const openEdit = (s: SupplierRecord) => {
    setEditing(s);
    setForm({
      name: s.name,
      contactNumber: s.contactNumber,
      email: s.email,
      address: s.address,
      gstin: s.gstin,
      state: s.state,
      stateCode: s.stateCode,
      active: s.active,
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    const g = validateGstin(form.gstin);
    if (!g.valid) {
      notify('error', g.error || 'Invalid GSTIN');
      return;
    }
    setSaving(true);
    try {
      await saveSupplier({ id: editing?.id, ...form }, actor);
      notify('success', `Supplier "${form.name}" saved.`);
      setShowModal(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  const supplierOpenBills = useMemo(() => {
    if (!paySupplier) return [];
    return purchases.filter((p) => p.supplierId === paySupplier.id && p.balanceDue > 0);
  }, [paySupplier, purchases]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !paySupplier) return;
    const refPur = supplierOpenBills.find((p) => p.id === payPurchaseId);
    setSaving(true);
    try {
      await recordPaymentTransaction(
        {
          partyType: 'supplier',
          partyId: paySupplier.id,
          referenceType: refPur ? 'purchase' : 'settlement',
          referenceId: refPur?.id,
          referenceNumber: refPur?.purchaseNumber,
          amount: Number(payAmount),
          paymentMethod: payMethod,
          paymentDate: todayIsoDate(),
          notes: payNotes || 'Supplier payout',
        },
        actor
      );
      notify('success', `Paid ${formatINR(payAmount)} to ${paySupplier.name}.`);
      setPaySupplier(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Payment failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Suppliers</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track supplier GSTINs, state origins, purchase volumes, and outstanding payables
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Supplier
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by supplier name, contact, or GSTIN..."
          className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div className="border-t border-slate-200 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">No suppliers found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left bg-white">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Supplier Name</th>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">GSTIN</th>
                  <th className="px-4 py-3 font-medium">State</th>
                  <th className="px-4 py-3 font-medium text-right">Total Purchases</th>
                  <th className="px-4 py-3 font-medium text-right">Outstanding Payable</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{s.name}</td>
                    <td className="px-4 py-3 font-mono-tabular text-slate-600">{s.contactNumber || '—'}</td>
                    <td className="px-4 py-3 font-mono-tabular text-xs text-slate-700">
                      {s.gstin || 'Unregistered'}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {s.state} ({s.stateCode})
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular">
                      {formatINR(s.totalPurchases)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular">
                      <span className={s.outstandingBalance > 0 ? 'text-orange-600 font-semibold' : 'text-green-600'}>
                        {formatINR(s.outstandingBalance)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {s.outstandingBalance > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPaySupplier(s);
                              setPayAmount(Math.max(0, s.outstandingBalance));
                              setPayPurchaseId('');
                              setPayNotes('');
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-slate-800 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            Pay
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(s)}
                          aria-label={`Edit ${s.name}`}
                          className="p-1.5 text-slate-500 hover:text-slate-900 transition-colors"
                        >
                          <Edit2 className="w-4 h-4" />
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

      {/* Add/Edit Supplier Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editing ? 'Edit Supplier' : 'Add Supplier'}
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Contact Number</label>
                <input
                  type="text"
                  value={form.contactNumber}
                  onChange={(e) => setForm({ ...form, contactNumber: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN</label>
                <input
                  type="text"
                  value={form.gstin}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    const g = validateGstin(val);
                    setForm({
                      ...form,
                      gstin: val,
                      state: g.stateName || form.state,
                      stateCode: g.stateCode || form.stateCode,
                    });
                  }}
                  placeholder="Optional 15-char GSTIN"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
                <select
                  value={form.stateCode}
                  onChange={(e) => {
                    const st = INDIAN_STATES.find((s) => s.code === e.target.value);
                    if (st) setForm({ ...form, state: st.name, stateCode: st.code });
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
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50">
                  {saving ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Payout Modal */}
      {paySupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Pay Supplier — {paySupplier.name}
              </h2>
              <button type="button" onClick={() => setPaySupplier(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-3">
              {supplierOpenBills.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Apply to Purchase (Optional)</label>
                  <select
                    value={payPurchaseId}
                    onChange={(e) => {
                      setPayPurchaseId(e.target.value);
                      const pur = supplierOpenBills.find((p) => p.id === e.target.value);
                      if (pur) setPayAmount(pur.balanceDue);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">General Account Settlement</option>
                    {supplierOpenBills.map((pur) => (
                      <option key={pur.id} value={pur.id}>
                        {pur.purchaseNumber} — Due {formatINR(pur.balanceDue)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Amount (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as SettlementMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="bank_transfer">Bank Transfer / NEFT</option>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Transaction Ref / Notes"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button type="button" onClick={() => setPaySupplier(null)} className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50">
                  Record Payout
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
