import React, { useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit2,
  FolderPlus,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  createProduct,
  deleteProduct,
  importProductsBatch,
  saveCategory,
  updateProduct,
} from '../services/firestoreService';
import { GST_RATES, UNIT_OPTIONS, type ProductRecord } from '../types/domain';
import { formatINR } from '../utils/gst';
import { exportRowsToExcel, parseProductsSpreadsheet } from '../utils/excelExport';
import { ConfirmModal } from '../components/ConfirmModal';

const PAGE_SIZE = 12;

export const ProductsPage: React.FC = () => {
  const { products, categories, actor, role, notify } = useApp();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [page, setPage] = useState(1);

  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<ProductRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    productCode: '',
    name: '',
    categoryId: '',
    categoryName: 'General',
    barcode: '',
    hsnCode: '',
    unit: 'PCS',
    purchasePrice: 0,
    sellingPrice: 0,
    gstRate: 18,
    taxInclusive: false,
    openingStock: 0,
    minStockLevel: 5,
    active: true,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (statusFilter === 'active' && !p.active) return false;
        if (statusFilter === 'inactive' && p.active) return false;
        if (categoryFilter !== 'all' && p.categoryName !== categoryFilter) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.productCode.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.hsnCode.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [products, search, categoryFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const openNewProduct = () => {
    setEditingProduct(null);
    const nextCode = `JPT-${String(products.length + 1).padStart(4, '0')}`;
    setForm({
      productCode: nextCode,
      name: '',
      categoryId: categories[0]?.id || '',
      categoryName: categories[0]?.name || 'General',
      barcode: '',
      hsnCode: '',
      unit: 'PCS',
      purchasePrice: 0,
      sellingPrice: 0,
      gstRate: 18,
      taxInclusive: false,
      openingStock: 0,
      minStockLevel: 5,
      active: true,
    });
    setShowProductModal(true);
  };

  const openEditProduct = (p: ProductRecord) => {
    setEditingProduct(p);
    setForm({
      productCode: p.productCode,
      name: p.name,
      categoryId: p.categoryId,
      categoryName: p.categoryName,
      barcode: p.barcode,
      hsnCode: p.hsnCode,
      unit: p.unit,
      purchasePrice: p.purchasePrice,
      sellingPrice: p.sellingPrice,
      gstRate: p.gstRate,
      taxInclusive: p.taxInclusive,
      openingStock: p.openingStock,
      minStockLevel: p.minStockLevel,
      active: p.active,
    });
    setShowProductModal(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    if (!form.name.trim() || !form.productCode.trim() || !form.hsnCode.trim()) {
      notify('error', 'Product ID/Code, Name, and HSN Code are required.');
      return;
    }

    setSaving(true);
    try {
      if (editingProduct) {
        await updateProduct(
          editingProduct.id,
          {
            productCode: form.productCode,
            name: form.name,
            categoryId: form.categoryId,
            categoryName: form.categoryName,
            barcode: form.barcode,
            hsnCode: form.hsnCode,
            unit: form.unit,
            purchasePrice: Number(form.purchasePrice),
            sellingPrice: Number(form.sellingPrice),
            gstRate: Number(form.gstRate),
            taxInclusive: form.taxInclusive,
            minStockLevel: Number(form.minStockLevel),
            active: form.active,
          },
          actor
        );
        notify('success', `Product "${form.name}" updated.`);
      } else {
        await createProduct(
          {
            ...form,
            purchasePrice: Number(form.purchasePrice),
            sellingPrice: Number(form.sellingPrice),
            gstRate: Number(form.gstRate),
            openingStock: Number(form.openingStock),
            minStockLevel: Number(form.minStockLevel),
          },
          actor
        );
        notify('success', `Product "${form.name}" added with opening stock ${form.openingStock}.`);
      }
      setShowProductModal(false);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!actor || !deleteTarget) return;
    setSaving(true);
    try {
      await deleteProduct(deleteTarget.id, deleteTarget.name, actor);
      notify('success', `Deleted "${deleteTarget.name}".`);
      setDeleteTarget(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete product.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (p: ProductRecord) => {
    if (!actor) return;
    try {
      await updateProduct(
        p.id,
        {
          productCode: p.productCode,
          name: p.name,
          categoryId: p.categoryId,
          categoryName: p.categoryName,
          barcode: p.barcode,
          hsnCode: p.hsnCode,
          unit: p.unit,
          purchasePrice: p.purchasePrice,
          sellingPrice: p.sellingPrice,
          gstRate: p.gstRate,
          taxInclusive: p.taxInclusive,
          minStockLevel: p.minStockLevel,
          active: !p.active,
        },
        actor
      );
      notify('info', `Product "${p.name}" ${p.active ? 'deactivated' : 'activated'}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Could not change status.');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !newCategoryName.trim()) return;
    setSaving(true);
    try {
      await saveCategory(
        { name: newCategoryName, description: newCategoryDesc, active: true },
        actor
      );
      setNewCategoryName('');
      setNewCategoryDesc('');
      notify('success', 'Category added.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to add category.');
    } finally {
      setSaving(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !actor) return;
    setSaving(true);
    try {
      const parsed = await parseProductsSpreadsheet(file);
      if (parsed.length === 0) {
        notify('error', 'No valid product rows found in spreadsheet.');
        return;
      }
      const imported = await importProductsBatch(
        parsed.map((row) => ({
          ...row,
          categoryId: categories.find((c) => c.name.toLowerCase() === row.categoryName.toLowerCase())?.id || '',
          active: true,
        })),
        actor
      );
      notify('success', `Imported ${imported} products into inventory.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setSaving(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExportProducts = () => {
    exportRowsToExcel(
      'jp_traders_products.xlsx',
      'Products',
      filtered.map((p) => ({
        ProductCode: p.productCode,
        Name: p.name,
        Category: p.categoryName,
        Barcode: p.barcode,
        HSNCode: p.hsnCode,
        Unit: p.unit,
        PurchasePrice: p.purchasePrice,
        SellingPrice: p.sellingPrice,
        GSTRate: p.gstRate,
        TaxInclusive: p.taxInclusive,
        OpeningStock: p.openingStock,
        CurrentStock: p.currentStock,
        MinStockLevel: p.minStockLevel,
        Active: p.active,
      }))
    );
    notify('success', 'Exported product catalog to Excel.');
  };

  const uniqueCategories = useMemo(() => {
    const set = new Set<string>(categories.map((c) => c.name));
    products.forEach((p) => set.add(p.categoryName));
    return Array.from(set).sort();
  }, [categories, products]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Products &amp; Catalog</h1>
          <p className="text-sm text-slate-500">
            Manage SKUs, HSN codes, per-product GST rates, barcodes, and opening stock
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => setShowCategoryModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" />
            Categories
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            Import Excel/CSV
          </button>
          <button
            type="button"
            onClick={handleExportProducts}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export
          </button>
          <button
            type="button"
            onClick={openNewProduct}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by product name, code, barcode, or HSN..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
          >
            <option value="all">All Categories</option>
            {uniqueCategories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['active', 'inactive', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStatusFilter(s);
                  setPage(1);
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap ${
                  statusFilter === s
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm text-slate-500">No products match your current filter.</p>
            <button
              type="button"
              onClick={openNewProduct}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              <Plus className="w-4 h-4" />
              Add First Product
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Code / Barcode</th>
                  <th className="px-4 py-3 font-medium">Product Name</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">HSN</th>
                  <th className="px-4 py-3 font-medium text-right">Purchase (₹)</th>
                  <th className="px-4 py-3 font-medium text-right">Selling (₹)</th>
                  <th className="px-4 py-3 font-medium text-right">GST %</th>
                  <th className="px-4 py-3 font-medium text-right">Stock</th>
                  <th className="px-4 py-3 font-medium text-right">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-mono-tabular font-medium text-slate-900">{p.productCode}</div>
                      {p.barcode && <div className="text-xs text-slate-400 font-mono-tabular">{p.barcode}</div>}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                    <td className="px-4 py-3 text-slate-600">{p.categoryName}</td>
                    <td className="px-4 py-3 font-mono-tabular text-slate-600">{p.hsnCode}</td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                      {formatINR(p.purchasePrice)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular font-medium text-slate-900">
                      {formatINR(p.sellingPrice)}
                      <div className="text-[11px] font-sans text-slate-400">
                        {p.taxInclusive ? 'Incl. GST' : 'Excl. GST'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">{p.gstRate}%</td>
                    <td className="px-4 py-3 text-right font-mono-tabular">
                      <span
                        className={`font-semibold ${
                          p.currentStock <= 0
                            ? 'text-red-600'
                            : p.currentStock <= p.minStockLevel
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {p.currentStock} {p.unit}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(p)}
                        className={`text-xs font-medium ${
                          p.active ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {p.active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditProduct(p)}
                          className="p-1.5 text-slate-500 hover:text-blue-600 rounded"
                          title="Edit Product"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        {role === 'admin' && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(p)}
                            className="p-1.5 text-slate-500 hover:text-red-600 rounded"
                            title="Delete Product"
                          >
                            <Trash2 className="w-4 h-4" />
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

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
            <span>
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)} of{' '}
              {filtered.length} products
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1 border border-slate-200 rounded bg-white disabled:opacity-40"
              >
                Previous
              </button>
              <span className="font-mono-tabular">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 border border-slate-200 rounded bg-white disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add/Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                {editingProduct ? 'Edit Product' : 'Add New Product'}
              </h2>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product ID / Code *</label>
                <input
                  type="text"
                  required
                  value={form.productCode}
                  onChange={(e) => setForm({ ...form, productCode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={form.categoryName}
                  onChange={(e) => {
                    const cat = categories.find((c) => c.name === e.target.value);
                    setForm({ ...form, categoryName: e.target.value, categoryId: cat?.id || '' });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="General">General</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Barcode (EAN / SKU)</label>
                <input
                  type="text"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">HSN / SAC Code *</label>
                <input
                  type="text"
                  required
                  value={form.hsnCode}
                  onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
                  placeholder="e.g. 8471"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unit of Measurement</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {UNIT_OPTIONS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Price (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={form.purchasePrice}
                  onChange={(e) => setForm({ ...form, purchasePrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Selling Price (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={form.sellingPrice}
                  onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GST Rate (%)</label>
                <select
                  value={form.gstRate}
                  onChange={(e) => setForm({ ...form, gstRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono-tabular"
                >
                  {GST_RATES.map((r) => (
                    <option key={r} value={r}>
                      {r}% GST
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Minimum Stock Alert Level</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.minStockLevel}
                  onChange={(e) => setForm({ ...form, minStockLevel: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              {!editingProduct && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Opening Stock</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.openingStock}
                    onChange={(e) => setForm({ ...form, openingStock: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                </div>
              )}
              <div className="flex items-center gap-4 pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.taxInclusive}
                    onChange={(e) => setForm({ ...form, taxInclusive: e.target.checked })}
                    className="rounded border-slate-300"
                  />
                  Selling Price is Tax Inclusive
                </label>
              </div>
              <div className="sm:col-span-2 flex justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowProductModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Categories Modal */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Product Categories</h2>
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateCategory} className="space-y-3">
              <input
                type="text"
                required
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Category name (e.g. Hardware, Electrical)"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                value={newCategoryDesc}
                onChange={(e) => setNewCategoryDesc(e.target.value)}
                placeholder="Optional description"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
              >
                Add Category
              </button>
            </form>
            <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border-t border-slate-100 pt-2">
              {categories.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No custom categories yet.</p>
              ) : (
                categories.map((c) => (
                  <div key={c.id} className="py-2 flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-800">{c.name}</span>
                    <span className="text-xs text-slate-400">{c.description || 'Active'}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete Product"
        message={`Are you sure you want to permanently delete "${deleteTarget?.name}"? Consider deactivating products with past transactions instead.`}
        confirmLabel="Delete Product"
        danger
        loading={saving}
        onConfirm={handleDeleteProduct}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
