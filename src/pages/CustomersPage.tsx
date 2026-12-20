import React, { useMemo, useState } from 'react';
import { Edit2, Plus, Search, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { recordPaymentTransaction, saveCustomer } from '../services/firestoreService';
import { INDIAN_STATES, type CustomerRecord, type SettlementMethod } from '../types/domain';
import { formatINR, todayIsoDate, validateGstin } from '../utils/gst';

export const CustomersPage: React.FC = () => {
  const { customers, sales, actor, notify } = useApp();

  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<CustomerRecord | null>(null);
  const [payCustomer, setPayCustomer] = useState<CustomerRecord | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState<SettlementMethod>('upi');
  const [paySaleId, setPaySaleId] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    gstin: '',
    state: 'Andhra Pradesh',
    stateCode: '37',
    customerType: 'unregistered' as 'registered' | 'unregistered',
    active: true,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.gstin.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [customers, search]);

  const openNew = () => {
    setEditing(null);
    setForm({
      name: '',
      phone: '',
      email: '',
      address: '',
      gstin: '',
      state: 'Andhra Pradesh',
      stateCode: '37',
      customerType: 'unregistered',
      active: true,
    });
    setShowModal(true);
  };

  const openEdit = (c: CustomerRecord) => {
    setEditing(c);
    setForm({
      name: c.name,
      phone: c.phone,
      email: c.email,
      address: c.address,
      gstin: c.gstin,
      state: c.state,
      stateCode: c.stateCode,
      customerType: c.customerType,
      active: c.active,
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
      await saveCustomer(
        {
          id: editing?.id,
          ...form,
          customerType: form.gstin.trim() ? 'registered' : form.customerType,
        },
        actor
      );
      notify('success', `Customer "${form.name}" saved.`);
      setShowModal(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const openPaymentModal = (c: CustomerRecord) => {
    setPayCustomer(c);
    setPayAmount(Math.max(0, c.pendingBalance));
    setPaySaleId('');
    setPayNotes('');
  };

  const customerOpenInvoices = useMemo(() => {
    if (!payCustomer) return [];
    return sales.filter(
      (s) => s.customerId === payCustomer.id && s.status === 'finalized' && s.balanceDue > 0
    );
  }, [payCustomer, sales]);

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !payCustomer) return;
    const refSale = customerOpenInvoices.find((s) => s.id === paySaleId);
    setSaving(true);
    try {
      await recordPaymentTransaction(
        {
          partyType: 'customer',
          partyId: payCustomer.id,
          referenceType: refSale ? 'sale' : 'settlement',
          referenceId: refSale?.id,
          referenceNumber: refSale?.invoiceNumber,
          amount: Number(payAmount),
          paymentMethod: payMethod,
          paymentDate: todayIsoDate(),
          notes: payNotes || 'Customer payment received',
        },
        actor
      );
      notify('success', `Recorded payment of ${formatINR(payAmount)} from ${payCustomer.name}.`);
      setPayCustomer(null);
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
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Customers</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage GST-registered and unregistered buyers, place of supply, and pending balances
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Customer
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by customer name, phone, or GSTIN..."
          className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-blue-600 focus:outline-none"
        />
      </div>

      <div className="border-t border-slate-200 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">No customers found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left bg-white">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Customer Name</th>
                  <th className="px-4 py-3 font-medium">Phone</th>
                  <th className="px-4 py-3 font-medium">GSTIN / Type</th>
                  <th className="px-4 py-3 font-medium">State</th>
                  <th className="px-4 py-3 font-medium text-right">Total Purchases</th>
                  <th className="px-4 py-3 font-medium text-right">Pending Balance</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{c.name}</td>
                    <td className="px-4 py-3 font-mono-tabular text-slate-600">{c.phone || '—'}</td>
                    <td className="px-4 py-3">
                      <span className="font-mono-tabular text-xs text-slate-800">
                        {c.gstin || 'Unregistered'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {c.state} ({c.stateCode})
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular">
                      {formatINR(c.totalPurchases)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular">
                      <span className={c.pendingBalance > 0 ? 'text-orange-600 font-semibold' : 'text-green-600'}>
                        {formatINR(c.pendingBalance)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {c.pendingBalance > 0 && (
                          <button
                            type="button"
                            onClick={() => openPaymentModal(c)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-800 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                          >
                            Receive
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          aria-label={`Edit ${c.name}`}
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

      {/* Customer Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editing ? 'Edit Customer' : 'Add Customer'}
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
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
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer Type</label>
                <select
                  value={form.customerType}
                  onChange={(e) =>
                    setForm({ ...form, customerType: e.target.value as 'registered' | 'unregistered' })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="unregistered">Unregistered (B2C)</option>
                  <option value="registered">GST Registered (B2B)</option>
                </select>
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
                      customerType: val ? 'registered' : 'unregistered',
                      state: g.stateName || form.state,
                      stateCode: g.stateCode || form.stateCode,
                    });
                  }}
                  placeholder="Optional 15-char GSTIN"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">State &amp; Place of Supply</label>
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
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Receive Payment Modal */}
      {payCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Receive Payment — {payCustomer.name}
              </h2>
              <button type="button" onClick={() => setPayCustomer(null)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="space-y-3">
              {customerOpenInvoices.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Apply to Invoice (Optional)</label>
                  <select
                    value={paySaleId}
                    onChange={(e) => {
                      setPaySaleId(e.target.value);
                      const inv = customerOpenInvoices.find((s) => s.id === e.target.value);
                      if (inv) setPayAmount(inv.balanceDue);
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">General Account Settlement</option>
                    {customerOpenInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoiceNumber} — Due {formatINR(inv.balanceDue)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount Received (₹) *</label>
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
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="Reference / Notes"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button type="button" onClick={() => setPayCustomer(null)} className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50">
                  Record Receipt
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
