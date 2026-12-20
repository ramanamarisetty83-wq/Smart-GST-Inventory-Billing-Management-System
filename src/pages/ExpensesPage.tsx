import React, { useMemo, useState } from 'react';
import { Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { deleteExpense, saveExpense } from '../services/firestoreService';
import { EXPENSE_CATEGORIES, type ExpenseRecord, type SettlementMethod } from '../types/domain';
import { formatINR, todayIsoDate } from '../utils/gst';
import { ConfirmModal } from '../components/ConfirmModal';

export const ExpensesPage: React.FC = () => {
  const { expenses, actor, role, notify } = useApp();

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<ExpenseRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    expenseDate: todayIsoDate(),
    category: EXPENSE_CATEGORIES[0],
    description: '',
    vendorName: '',
    amount: 0,
    gstAmount: 0,
    paymentMethod: 'cash' as SettlementMethod,
    referenceNo: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses
      .filter((e) => {
        if (catFilter !== 'all' && e.category !== catFilter) return false;
        if (!q) return true;
        return (
          e.description.toLowerCase().includes(q) ||
          e.vendorName.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.expenseDate > a.expenseDate ? 1 : -1));
  }, [expenses, search, catFilter]);

  const totalAmount = useMemo(
    () => filtered.reduce((sum, e) => sum + e.amount, 0),
    [filtered]
  );

  const openNew = () => {
    setEditing(null);
    setForm({
      expenseDate: todayIsoDate(),
      category: EXPENSE_CATEGORIES[0],
      description: '',
      vendorName: '',
      amount: 0,
      gstAmount: 0,
      paymentMethod: 'cash',
      referenceNo: '',
    });
    setShowModal(true);
  };

  const openEdit = (ex: ExpenseRecord) => {
    setEditing(ex);
    setForm({
      expenseDate: ex.expenseDate,
      category: ex.category,
      description: ex.description,
      vendorName: ex.vendorName,
      amount: ex.amount,
      gstAmount: ex.gstAmount,
      paymentMethod: ex.paymentMethod,
      referenceNo: ex.referenceNo,
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    setSaving(true);
    try {
      await saveExpense({ id: editing?.id, ...form }, actor);
      notify('success', 'Expense recorded.');
      setShowModal(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!actor || !deleteTarget) return;
    setSaving(true);
    try {
      await deleteExpense(deleteTarget.id, actor);
      notify('info', 'Expense deleted.');
      setDeleteTarget(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">Business Expenses</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track rent, freight, utilities, salaries, and operating costs for accurate net profit accounting
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Record Expense
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search description or vendor..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-blue-600 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-4">
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-white focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Categories</option>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <div className="text-sm text-slate-600">
            Total: <strong className="font-mono-tabular text-slate-900">{formatINR(totalAmount)}</strong>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-200 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">No expenses recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left bg-white">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Description</th>
                  <th className="px-4 py-3 font-medium">Vendor</th>
                  <th className="px-4 py-3 font-medium">Method</th>
                  <th className="px-4 py-3 font-medium text-right">Amount (₹)</th>
                  {role === 'admin' && <th className="px-4 py-3 font-medium text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono-tabular text-slate-600">{ex.expenseDate}</td>
                    <td className="px-4 py-3 font-medium text-slate-800">{ex.category}</td>
                    <td className="px-4 py-3 text-slate-700">{ex.description}</td>
                    <td className="px-4 py-3 text-slate-600">{ex.vendorName || '—'}</td>
                    <td className="px-4 py-3 capitalize text-xs text-slate-600">
                      {ex.paymentMethod.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular font-semibold text-slate-900">
                      {formatINR(ex.amount)}
                    </td>
                    {role === 'admin' && (
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(ex)}
                            aria-label={`Edit ${ex.description}`}
                            className="p-1.5 text-slate-500 hover:text-slate-900 transition-colors"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(ex)}
                            aria-label={`Delete ${ex.description}`}
                            className="p-1.5 text-slate-500 hover:text-red-600 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editing ? 'Edit Expense' : 'Record Expense'}
              </h2>
              <button type="button" onClick={() => setShowModal(false)} className="text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                <input
                  type="date"
                  required
                  value={form.expenseDate}
                  onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Description *</label>
                <input
                  type="text"
                  required
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Vendor / Payee</label>
                <input
                  type="text"
                  value={form.vendorName}
                  onChange={(e) => setForm({ ...form, vendorName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
                <select
                  value={form.paymentMethod}
                  onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as SettlementMethod })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference No</label>
                <input
                  type="text"
                  value={form.referenceNo}
                  onChange={(e) => setForm({ ...form, referenceNo: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowModal(false)} className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 transition-colors">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors disabled:opacity-50">
                  {saving ? 'Saving...' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Expense"
        message={`Delete expense "${deleteTarget?.description}" (${formatINR(deleteTarget?.amount || 0)})?`}
        confirmLabel="Delete"
        danger
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
