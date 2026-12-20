import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  Edit2,
  Lock,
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
  deleteProductVariant,
  importProductsBatch,
  saveCategory,
  saveProductVariant,
  seedStandardVariantCatalog,
  updateProduct,
} from '../services/firestoreService';
import {
  GST_RATES,
  UNIT_OPTIONS,
  type ProductRecord,
  type ProductVariantRecord,
  type VariantBaseUnit,
  type VariantDisplayUnit,
  type VariantRateUnit,
  type VariantType,
} from '../types/domain';
import { formatINR } from '../utils/gst';
import { exportRowsToExcel, parseProductsSpreadsheet } from '../utils/excelExport';
import {
  buildSkuSlug,
  formatVariantRateLabel,
  formatVariantStock,
  STANDARD_SPICE_CATALOG,
  VARIANT_UNITS,
} from '../utils/variants';
import { ConfirmModal } from '../components/ConfirmModal';

const PAGE_SIZE = 12;

type ProductsTab = 'catalog' | 'variant_entry';

function defaultVariantForm(products: ProductRecord[]) {
  const firstProd = products.find((p) => p.active) || products[0] || null;
  return {
    editingId: '' as string,
    productId: firstProd?.id || '',
    selectedVariantOption: '__new__',
    variantName: '',
    variantType: 'packet' as VariantType,
    sizeValue: 50,
    displayUnit: 'g' as VariantDisplayUnit,
    baseUnit: 'packet' as VariantBaseUnit,
    rateUnit: 'packet' as VariantRateUnit,
    weightInGrams: 50,
    isLoose: false,
    priceLocked: false,
    sku: firstProd ? buildSkuSlug(firstProd.productCode, '50g') : '',
    purchasePrice: 0,
    sellingPrice: 0,
    openingStock: 0,
    minStockLevel: 5,
    active: true,
  };
}

export const ProductsPage: React.FC = () => {
  const { products, productVariants, categories, actor, role, notify } = useApp();

  const [tab, setTab] = useState<ProductsTab>('catalog');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('active');
  const [page, setPage] = useState(1);
  const [expandedProducts, setExpandedProducts] = useState<Record<string, boolean>>({});

  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<ProductRecord | null>(null);
  const [deleteVariantTarget, setDeleteVariantTarget] = useState<ProductVariantRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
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

  const [vForm, setVForm] = useState(() => defaultVariantForm(products));

  const variantsByProduct = useMemo(() => {
    const map = new Map<string, ProductVariantRecord[]>();
    for (const v of productVariants) {
      const list = map.get(v.productId) || [];
      list.push(v);
      map.set(v.productId, list);
    }
    map.forEach((list) =>
      list.sort((a, b) => a.variantName.localeCompare(b.variantName, undefined, { numeric: true }))
    );
    return map;
  }, [productVariants]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products
      .filter((p) => {
        if (statusFilter === 'active' && !p.active) return false;
        if (statusFilter === 'inactive' && p.active) return false;
        if (categoryFilter !== 'all' && p.categoryName !== categoryFilter) return false;
        if (!q) return true;
        const pVars = variantsByProduct.get(p.id) || [];
        const variantMatches = pVars.some(
          (v) =>
            v.variantName.toLowerCase().includes(q) ||
            v.sku.toLowerCase().includes(q) ||
            v.displayUnit.toLowerCase().includes(q)
        );
        return (
          p.name.toLowerCase().includes(q) ||
          p.productCode.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.hsnCode.toLowerCase().includes(q) ||
          p.categoryName.toLowerCase().includes(q) ||
          variantMatches
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [products, search, categoryFilter, statusFilter, variantsByProduct]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const uniqueCategories = useMemo(() => {
    const set = new Set<string>(categories.map((c) => c.name));
    products.forEach((p) => set.add(p.categoryName));
    return Array.from(set).sort();
  }, [categories, products]);

  const toggleExpanded = (productId: string) => {
    setExpandedProducts((prev) => ({ ...prev, [productId]: !prev[productId] }));
  };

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
      unit: 'PKT',
      purchasePrice: 0,
      sellingPrice: 0,
      gstRate: 5,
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

  const openVariantEntryForProduct = (p: ProductRecord, existingVariant?: ProductVariantRecord) => {
    if (existingVariant) {
      setVForm({
        editingId: existingVariant.id,
        productId: p.id,
        selectedVariantOption: existingVariant.id,
        variantName: existingVariant.variantName,
        variantType: existingVariant.variantType,
        sizeValue: existingVariant.sizeValue,
        displayUnit: existingVariant.displayUnit,
        baseUnit: existingVariant.baseUnit,
        rateUnit: existingVariant.rateUnit,
        weightInGrams: existingVariant.weightInGrams,
        isLoose: existingVariant.isLoose,
        priceLocked: existingVariant.priceLocked,
        sku: existingVariant.sku,
        purchasePrice: existingVariant.purchasePrice,
        sellingPrice: existingVariant.sellingPrice,
        openingStock: existingVariant.currentStock,
        minStockLevel: existingVariant.minStockLevel,
        active: existingVariant.active,
      });
    } else {
      setVForm({
        editingId: '',
        productId: p.id,
        selectedVariantOption: '__new__',
        variantName: '',
        variantType: 'packet',
        sizeValue: 50,
        displayUnit: 'g',
        baseUnit: 'packet',
        rateUnit: 'packet',
        weightInGrams: 50,
        isLoose: false,
        priceLocked: false,
        sku: buildSkuSlug(p.productCode, 'NEW'),
        purchasePrice: 0,
        sellingPrice: 0,
        openingStock: 0,
        minStockLevel: 0,
        active: true,
      });
    }
    setTab('variant_entry');
  };

  const handleVariantProductDropdownChange = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    const pVars = variantsByProduct.get(productId) || [];
    if (pVars.length > 0) {
      const first = pVars[0];
      setVForm({
        editingId: first.id,
        productId,
        selectedVariantOption: first.id,
        variantName: first.variantName,
        variantType: first.variantType,
        sizeValue: first.sizeValue,
        displayUnit: first.displayUnit,
        baseUnit: first.baseUnit,
        rateUnit: first.rateUnit,
        weightInGrams: first.weightInGrams,
        isLoose: first.isLoose,
        priceLocked: first.priceLocked,
        sku: first.sku,
        purchasePrice: first.purchasePrice,
        sellingPrice: first.sellingPrice,
        openingStock: first.currentStock,
        minStockLevel: first.minStockLevel,
        active: first.active,
      });
    } else {
      setVForm({
        ...defaultVariantForm(products),
        editingId: '',
        productId,
        selectedVariantOption: '__new__',
        sku: prod ? buildSkuSlug(prod.productCode, 'VAR') : '',
      });
    }
  };

  const handleVariantSelectionChange = (option: string) => {
    const prod = products.find((p) => p.id === vForm.productId);
    if (option === '__new__') {
      setVForm({
        editingId: '',
        productId: vForm.productId,
        selectedVariantOption: '__new__',
        variantName: '',
        variantType: 'packet',
        sizeValue: 50,
        displayUnit: 'g',
        baseUnit: 'packet',
        rateUnit: 'packet',
        weightInGrams: 50,
        isLoose: false,
        priceLocked: false,
        sku: prod ? buildSkuSlug(prod.productCode, 'NEW') : '',
        purchasePrice: 0,
        sellingPrice: 0,
        openingStock: 0,
        minStockLevel: 0,
        active: true,
      });
      return;
    }
    const existing = productVariants.find((v) => v.id === option);
    if (existing) {
      setVForm({
        editingId: existing.id,
        productId: existing.productId,
        selectedVariantOption: existing.id,
        variantName: existing.variantName,
        variantType: existing.variantType,
        sizeValue: existing.sizeValue,
        displayUnit: existing.displayUnit,
        baseUnit: existing.baseUnit,
        rateUnit: existing.rateUnit,
        weightInGrams: existing.weightInGrams,
        isLoose: existing.isLoose,
        priceLocked: existing.priceLocked,
        sku: existing.sku,
        purchasePrice: existing.purchasePrice,
        sellingPrice: existing.sellingPrice,
        openingStock: existing.currentStock,
        minStockLevel: existing.minStockLevel,
        active: existing.active,
      });
    }
  };

  const handleVariantUnitChange = (unit: VariantDisplayUnit) => {
    if (unit === 'mm') {
      setVForm((prev) => ({
        ...prev,
        displayUnit: 'mm',
        variantType: 'grade',
        baseUnit: 'g',
        rateUnit: 'kg',
        weightInGrams: 0,
        isLoose: true,
      }));
    } else if (unit === 'packet') {
      setVForm((prev) => ({
        ...prev,
        displayUnit: 'packet',
        variantType: 'packet',
        baseUnit: 'packet',
        rateUnit: 'packet',
        isLoose: false,
      }));
    } else if (unit === 'kg') {
      setVForm((prev) => ({
        ...prev,
        displayUnit: 'kg',
        baseUnit: prev.isLoose ? 'g' : 'packet',
        rateUnit: prev.isLoose ? 'kg' : 'packet',
        weightInGrams: prev.isLoose ? 0 : Math.round((Number(prev.sizeValue) || 0) * 1000),
      }));
    } else {
      setVForm((prev) => ({
        ...prev,
        displayUnit: 'g',
        baseUnit: prev.isLoose ? 'g' : 'packet',
        rateUnit: prev.isLoose ? 'kg' : 'packet',
        weightInGrams: prev.isLoose ? 0 : Number(prev.sizeValue) || 0,
      }));
    }
  };

  const handleVariantTypeChange = (vType: VariantType) => {
    if (vType === 'loose') {
      setVForm((prev) => ({
        ...prev,
        variantType: 'loose',
        isLoose: true,
        displayUnit: 'g',
        baseUnit: 'g',
        rateUnit: 'kg',
        weightInGrams: 0,
        variantName: prev.variantName || 'Loose Material',
      }));
    } else if (vType === 'grade') {
      setVForm((prev) => ({
        ...prev,
        variantType: 'grade',
        isLoose: true,
        displayUnit: 'mm',
        baseUnit: 'g',
        rateUnit: 'kg',
        weightInGrams: 0,
      }));
    } else {
      setVForm((prev) => ({
        ...prev,
        variantType: 'packet',
        isLoose: false,
        baseUnit: 'packet',
        rateUnit: 'packet',
        displayUnit: prev.displayUnit === 'mm' ? 'g' : prev.displayUnit,
        weightInGrams:
          prev.displayUnit === 'kg'
            ? Math.round((Number(prev.sizeValue) || 0) * 1000)
            : prev.displayUnit === 'g'
            ? Number(prev.sizeValue) || 0
            : 0,
      }));
    }
  };

  const handleSaveVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor) return;
    const parent = products.find((p) => p.id === vForm.productId);
    if (!parent) {
      notify('error', 'Select a parent product first.');
      return;
    }
    const cleanName = vForm.variantName.trim();
    if (!cleanName) {
      notify('error', 'Enter a variant name (e.g. 50 grams, Loose Material, 7.5 mm).');
      return;
    }
    const cleanSku = vForm.sku.trim().toUpperCase() || buildSkuSlug(parent.productCode, cleanName);

    const resolvedWeightGrams =
      vForm.variantType === 'grade' || vForm.variantType === 'loose' || vForm.displayUnit === 'packet'
        ? 0
        : vForm.displayUnit === 'kg'
        ? Math.round((Number(vForm.sizeValue) || 0) * 1000)
        : Number(vForm.sizeValue) || 0;

    setSaving(true);
    try {
      await saveProductVariant(
        {
          id: vForm.editingId || undefined,
          productId: parent.id,
          productName: parent.name,
          sku: cleanSku,
          variantName: cleanName,
          variantType: vForm.variantType,
          sizeValue: Number(vForm.sizeValue) || 0,
          displayUnit: vForm.displayUnit,
          baseUnit: vForm.baseUnit,
          rateUnit: vForm.rateUnit,
          weightInGrams: resolvedWeightGrams,
          isLoose: vForm.isLoose,
          priceLocked: vForm.priceLocked,
          purchasePrice: Number(vForm.purchasePrice) || 0,
          sellingPrice: Number(vForm.sellingPrice) || 0,
          openingStock: Number(vForm.openingStock) || 0,
          minStockLevel: Number(vForm.minStockLevel) || 0,
          active: vForm.active,
        },
        actor
      );
      notify(
        'success',
        `${vForm.editingId ? 'Updated' : 'Saved'} variant "${parent.name} — ${cleanName}" (${cleanSku}).`
      );
      setExpandedProducts((prev) => ({ ...prev, [parent.id]: true }));
      setTab('catalog');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save variant.');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedStandardCatalog = async () => {
    if (!actor || role !== 'admin') return;
    setSeeding(true);
    try {
      const res = await seedStandardVariantCatalog(actor);
      notify(
        'success',
        `Catalog ready: added ${res.productsAdded} products & ${res.variantsAdded} variants (${res.skipped} already existed).`
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load standard products.');
    } finally {
      setSeeding(false);
    }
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

  const handleDeleteVariant = async () => {
    if (!actor || !deleteVariantTarget) return;
    setSaving(true);
    try {
      await deleteProductVariant(
        deleteVariantTarget.id,
        `${deleteVariantTarget.productName} - ${deleteVariantTarget.variantName}`,
        actor
      );
      notify(
        'success',
        `Deleted variant "${deleteVariantTarget.productName} — ${deleteVariantTarget.variantName}".`
      );
      setDeleteVariantTarget(null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to delete variant.');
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
          categoryId:
            categories.find((c) => c.name.toLowerCase() === row.categoryName.toLowerCase())?.id ||
            '',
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
        VariantsCount: (variantsByProduct.get(p.id) || []).length,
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

  const handleExportVariants = () => {
    exportRowsToExcel(
      'jp_traders_product_variants.xlsx',
      'Variants',
      productVariants.map((v) => ({
        SKU: v.sku,
        Product: v.productName,
        Variant: v.variantName,
        Type: v.variantType,
        SizeValue: v.sizeValue,
        DisplayUnit: v.displayUnit,
        BaseStockUnit: v.baseUnit,
        RateUnit: v.rateUnit,
        WeightInGrams: v.weightInGrams,
        PriceLocked: v.priceLocked,
        PurchasePrice: v.purchasePrice,
        SellingPrice: v.sellingPrice,
        CurrentStock: v.currentStock,
        MinStockLevel: v.minStockLevel,
        Active: v.active,
      }))
    );
    notify('success', 'Exported product variants to Excel.');
  };

  const selectedParentForVariant = products.find((p) => p.id === vForm.productId);
  const existingVariantsForSelected = selectedParentForVariant
    ? variantsByProduct.get(selectedParentForVariant.id) || []
    : [];

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Products &amp; Variants
          </h1>
          <p className="text-sm text-slate-500">
            Manage products, packet sizes, loose materials (g/kg), and size grades (mm) with per-variant SKUs and stock
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportFile}
            className="hidden"
          />
          {role === 'admin' && (
            <button
              type="button"
              onClick={handleSeedStandardCatalog}
              disabled={seeding}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap transition-colors"
            >
              {seeding ? 'Loading Catalog...' : `Load ${STANDARD_SPICE_CATALOG.length} Standard Products`}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCategoryModal(true)}
            className="px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap transition-colors"
          >
            Categories
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap transition-colors"
          >
            <Upload className="w-4 h-4" />
            Import
          </button>
          <button
            type="button"
            onClick={productVariants.length > 0 ? handleExportVariants : handleExportProducts}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap transition-colors"
          >
            <Download className="w-4 h-4" />
            Export
          </button>
          <button
            type="button"
            onClick={openNewProduct}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* Underline View Switcher */}
      <div className="flex items-center gap-6 border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('catalog')}
          className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
            tab === 'catalog'
              ? 'border-blue-600 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Catalog ({products.length} products · {productVariants.length} variants)
        </button>
        <button
          type="button"
          onClick={() => {
            if (!vForm.productId && products.length > 0) {
              setVForm(defaultVariantForm(products));
            }
            setTab('variant_entry');
          }}
          className={`pb-3 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
            tab === 'variant_entry'
              ? 'border-blue-600 text-slate-900'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Product &amp; Variant Entry
        </button>
      </div>

      {tab === 'variant_entry' ? (
        <div className="max-w-3xl space-y-6">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {vForm.editingId ? 'Edit Product Variant' : 'Add Product Variant'}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Packet sizes keep separate stock counts. Loose materials store stock in grams and bill in g or kg. Cardamom mm grades (7 mm, 7.5 mm, 8 mm) are size grades, not weight units.
            </p>
          </div>

          {products.length === 0 ? (
            <div className="py-10 border-t border-slate-200 text-center space-y-4">
              <p className="text-sm text-slate-600">
                Add a product first or load the 12 standard products to create variants.
              </p>
              <div className="flex items-center justify-center gap-3">
                {role === 'admin' && (
                  <button
                    type="button"
                    onClick={handleSeedStandardCatalog}
                    disabled={seeding}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                  >
                    Load 12 Standard Products
                  </button>
                )}
                <button
                  type="button"
                  onClick={openNewProduct}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
                >
                  <Plus className="w-4 h-4" />
                  Add Product
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSaveVariant} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product Name *
                </label>
                <select
                  required
                  value={vForm.productId}
                  onChange={(e) => handleVariantProductDropdownChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Select product...</option>
                  {products
                    .slice()
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.productCode})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Variant (Select Existing or New)
                </label>
                <select
                  value={vForm.selectedVariantOption}
                  onChange={(e) => handleVariantSelectionChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="__new__">+ Add New Custom Variant</option>
                  {existingVariantsForSelected.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.variantName} — {v.sku}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Variant Name *
                </label>
                <input
                  type="text"
                  required
                  value={vForm.variantName}
                  onChange={(e) => {
                    const name = e.target.value;
                    setVForm((prev) => ({
                      ...prev,
                      variantName: name,
                      sku:
                        !prev.editingId && selectedParentForVariant
                          ? buildSkuSlug(selectedParentForVariant.productCode, name)
                          : prev.sku,
                    }));
                  }}
                  placeholder="e.g. 50 grams, Loose Material, ₹5 Packet, 7.5 mm"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Variant Type
                </label>
                <select
                  value={vForm.variantType}
                  onChange={(e) => handleVariantTypeChange(e.target.value as VariantType)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="packet">Packet Size (Fixed Pack)</option>
                  <option value="loose">Loose Material (Weighable g/kg)</option>
                  <option value="grade">Size Grade (mm — e.g. Elachi)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Quantity / Size Value
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={vForm.sizeValue}
                  onChange={(e) => setVForm({ ...vForm, sizeValue: Number(e.target.value) })}
                  placeholder={vForm.variantType === 'grade' ? 'e.g. 7, 7.5, 8' : 'e.g. 50, 100, 250'}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Unit of Measurement
                </label>
                <select
                  value={vForm.displayUnit}
                  onChange={(e) => handleVariantUnitChange(e.target.value as VariantDisplayUnit)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono-tabular"
                >
                  {VARIANT_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u === 'g'
                        ? 'g (grams)'
                        : u === 'kg'
                        ? 'kg (kilograms)'
                        : u === 'mm'
                        ? 'mm (size grade — not weight)'
                        : 'packet'}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2 border-y border-slate-200 py-2.5 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Stock Base Unit: <strong className="font-mono-tabular text-slate-900">{vForm.baseUnit}</strong>
                  {' · '}Price Rate Basis: <strong className="font-mono-tabular text-slate-900">{formatVariantRateLabel(vForm.rateUnit)}</strong>
                </span>
                {vForm.variantType === 'grade' && (
                  <span className="text-orange-600 font-medium">
                    mm is strictly a grade size; stock &amp; billing are weighed in grams/kg.
                  </span>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  SKU / Unique Product Code *
                </label>
                <input
                  type="text"
                  required
                  value={vForm.sku}
                  onChange={(e) => setVForm({ ...vForm, sku: e.target.value.toUpperCase() })}
                  placeholder="e.g. JPT-JEERA-50G"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Minimum Stock Alert ({vForm.baseUnit})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={vForm.minStockLevel}
                  onChange={(e) => setVForm({ ...vForm, minStockLevel: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Purchase Price (₹ {formatVariantRateLabel(vForm.rateUnit)})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={vForm.purchasePrice}
                  onChange={(e) => setVForm({ ...vForm, purchasePrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Selling Price (₹ {formatVariantRateLabel(vForm.rateUnit)})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={vForm.sellingPrice}
                  onChange={(e) => setVForm({ ...vForm, sellingPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>

              {!vForm.editingId && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Opening Stock Quantity ({vForm.baseUnit})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={vForm.openingStock}
                    onChange={(e) => setVForm({ ...vForm, openingStock: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                  {vForm.baseUnit === 'g' && (
                    <p className="text-[11px] text-slate-500 mt-1">Enter stock in grams (1 kg = 1000 g).</p>
                  )}
                </div>
              )}

              <div className="flex flex-col justify-center gap-2 pt-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={vForm.priceLocked}
                    onChange={(e) => setVForm({ ...vForm, priceLocked: e.target.checked })}
                  />
                  Lock selling price for staff (e.g. Fixed ₹5 Packet)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={vForm.active}
                    onChange={(e) => setVForm({ ...vForm, active: e.target.checked })}
                  />
                  Variant is active for billing &amp; purchases
                </label>
              </div>

              <div className="sm:col-span-2 flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setTab('catalog')}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : vForm.editingId ? 'Save Variant Changes' : 'Save Product Variant'}
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search by product, variant, SKU, barcode, or HSN..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-sm border border-slate-200 rounded-md bg-white text-slate-700"
              >
                <option value="all">All Categories</option>
                {uniqueCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <div className="flex items-center gap-4 text-xs">
                {(['active', 'inactive', 'all'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setStatusFilter(s);
                      setPage(1);
                    }}
                    className={`pb-1 border-b-2 capitalize whitespace-nowrap transition-colors ${
                      statusFilter === s
                        ? 'border-blue-600 text-slate-900 font-medium'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Products & Expandable Variants Table */}
          <div className="border-t border-slate-200">
            {filtered.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-slate-500">No products match your current filter.</p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  {role === 'admin' && products.length === 0 && (
                    <button
                      type="button"
                      onClick={handleSeedStandardCatalog}
                      disabled={seeding}
                      className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Load 12 Standard Products
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openNewProduct}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
                  >
                    <Plus className="w-4 h-4" />
                    Add First Product
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left bg-white">
                  <thead className="text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-3 pr-4 font-medium">Code / SKU</th>
                      <th className="py-3 px-4 font-medium">Product Name</th>
                      <th className="py-3 px-4 font-medium">Category</th>
                      <th className="py-3 px-4 font-medium">HSN / GST</th>
                      <th className="py-3 px-4 font-medium text-right">Variants / Base Stock</th>
                      <th className="py-3 px-4 font-medium text-right">Pricing (₹)</th>
                      <th className="py-3 px-4 font-medium text-right">Status</th>
                      <th className="py-3 pl-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {paginated.map((p) => {
                      const pVars = variantsByProduct.get(p.id) || [];
                      const isExpanded = Boolean(expandedProducts[p.id] || search.trim());
                      const lowVariantCount = pVars.filter(
                        (v) => v.active && v.currentStock <= v.minStockLevel
                      ).length;

                      return (
                        <React.Fragment key={p.id}>
                          <tr className="hover:bg-slate-50">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5">
                                {pVars.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleExpanded(p.id)}
                                    className="p-0.5 text-slate-400 hover:text-slate-700"
                                    aria-label="Toggle variants"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="w-4 h-4" />
                                    ) : (
                                      <ChevronRight className="w-4 h-4" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="w-5" />
                                )}
                                <div>
                                  <div className="font-mono-tabular font-medium text-slate-900">
                                    {p.productCode}
                                  </div>
                                  {p.barcode && (
                                    <div className="text-xs text-slate-400 font-mono-tabular">
                                      {p.barcode}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-medium text-slate-900">{p.name}</div>
                              {pVars.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpanded(p.id)}
                                  className="text-xs text-slate-600 underline underline-offset-2 hover:text-slate-900 mt-0.5"
                                >
                                  {pVars.length} {pVars.length === 1 ? 'variant' : 'variants'}
                                  {lowVariantCount > 0 ? ` · ${lowVariantCount} low/out` : ''}
                                </button>
                              )}
                            </td>
                            <td className="px-4 py-3 text-slate-600">{p.categoryName}</td>
                            <td className="px-4 py-3 font-mono-tabular text-slate-600">
                              {p.hsnCode} · {p.gstRate}%
                            </td>
                            <td className="px-4 py-3 text-right font-mono-tabular">
                              {pVars.length > 0 ? (
                                <span className="text-xs font-medium text-slate-600">
                                  Tracked per variant
                                </span>
                              ) : (
                                <span
                                  className={`font-semibold ${
                                    p.currentStock <= 0
                                      ? 'text-red-600'
                                      : p.currentStock <= p.minStockLevel
                                      ? 'text-orange-600'
                                      : 'text-green-600'
                                  }`}
                                >
                                  {p.currentStock} {p.unit}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono-tabular text-slate-800">
                              {pVars.length > 0 ? (
                                <span className="text-xs text-slate-500">Per variant</span>
                              ) : (
                                <>
                                  {formatINR(p.sellingPrice)}
                                  <div className="text-[11px] font-sans text-slate-400">
                                    Cost {formatINR(p.purchasePrice)}
                                  </div>
                                </>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleToggleActive(p)}
                                className={`text-xs font-medium ${
                                  p.active ? 'text-green-600' : 'text-slate-400'
                                }`}
                              >
                                {p.active ? 'Active' : 'Inactive'}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openVariantEntryForProduct(p)}
                                  className="px-2 py-1 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded hover:bg-slate-50"
                                  title="Add Variant"
                                >
                                  + Variant
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditProduct(p)}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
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

                          {/* Expanded Variants Rows */}
                          {isExpanded && pVars.length > 0 && (
                            <tr className="bg-slate-50">
                              <td colSpan={8} className="px-6 py-3">
                                <div className="overflow-x-auto">
                                  <table className="w-full text-xs text-left">
                                    <thead className="text-slate-500 border-b border-slate-200">
                                      <tr>
                                        <th className="py-2 pr-3 font-medium">SKU</th>
                                        <th className="py-2 px-3 font-medium">Variant Name</th>
                                        <th className="py-2 px-3 font-medium">Type / Unit</th>
                                        <th className="py-2 px-3 font-medium text-right">Stock</th>
                                        <th className="py-2 px-3 font-medium text-right">Min Alert</th>
                                        <th className="py-2 px-3 font-medium text-right">Purchase</th>
                                        <th className="py-2 px-3 font-medium text-right">Selling</th>
                                        <th className="py-2 pl-3 font-medium text-right">Actions</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-200">
                                      {pVars.map((v) => (
                                        <tr key={v.id} className="hover:bg-slate-100">
                                          <td className="py-2 pr-3 font-mono-tabular text-slate-600">
                                            {v.sku}
                                          </td>
                                          <td className="py-2 px-3 font-medium text-slate-900">
                                            <span className="inline-flex items-center gap-1.5">
                                              {v.variantName}
                                              {v.priceLocked && (
                                                <span className="inline-flex items-center gap-1 text-[11px] font-normal text-orange-600">
                                                  · <Lock className="w-2.5 h-2.5" /> Fixed price
                                                </span>
                                              )}
                                            </span>
                                          </td>
                                          <td className="px-3 py-2 text-slate-600">
                                            {v.variantType === 'grade'
                                              ? `Grade (${v.displayUnit})`
                                              : v.variantType === 'loose'
                                              ? 'Loose (g/kg)'
                                              : `Packet (${v.displayUnit})`}
                                          </td>
                                          <td
                                            className={`px-3 py-2 text-right font-mono-tabular font-semibold ${
                                              v.currentStock <= 0
                                                ? 'text-red-600'
                                                : v.currentStock <= v.minStockLevel
                                                ? 'text-orange-600'
                                                : 'text-green-600'
                                            }`}
                                          >
                                            {formatVariantStock(v.currentStock, v.baseUnit, v.variantType)}
                                          </td>
                                          <td className="px-3 py-2 text-right font-mono-tabular text-slate-500">
                                            {v.minStockLevel} {v.baseUnit}
                                          </td>
                                          <td className="px-3 py-2 text-right font-mono-tabular text-slate-700">
                                            {formatINR(v.purchasePrice)}{' '}
                                            <span className="text-slate-400">
                                              {formatVariantRateLabel(v.rateUnit)}
                                            </span>
                                          </td>
                                          <td className="px-3 py-2 text-right font-mono-tabular font-medium text-slate-900">
                                            {formatINR(v.sellingPrice)}{' '}
                                            <span className="text-slate-400 font-normal">
                                              {formatVariantRateLabel(v.rateUnit)}
                                            </span>
                                          </td>
                                          <td className="px-3 py-2 text-right">
                                            <div className="inline-flex items-center gap-1">
                                              <button
                                                type="button"
                                                onClick={() => openVariantEntryForProduct(p, v)}
                                                className="p-1 text-slate-500 hover:text-slate-900 rounded"
                                                title="Edit Variant"
                                              >
                                                <Edit2 className="w-3.5 h-3.5" />
                                              </button>
                                              {role === 'admin' && (
                                                <button
                                                  type="button"
                                                  onClick={() => setDeleteVariantTarget(v)}
                                                  className="p-1 text-slate-500 hover:text-red-600 rounded"
                                                  title="Delete Variant"
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                              )}
                                            </div>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)}{' '}
                  of {filtered.length} products
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="px-3 py-1 border border-slate-200 rounded-md bg-white disabled:opacity-40 hover:bg-slate-50"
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
                    className="px-3 py-1 border border-slate-200 rounded-md bg-white disabled:opacity-40 hover:bg-slate-50"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Add/Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 space-y-4 my-8">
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product ID / Code *
                </label>
                <input
                  type="text"
                  required
                  value={form.productCode}
                  onChange={(e) => setForm({ ...form, productCode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Product Name *
                </label>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Barcode (EAN / SKU)
                </label>
                <input
                  type="text"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  HSN / SAC Code *
                </label>
                <input
                  type="text"
                  required
                  value={form.hsnCode}
                  onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
                  placeholder="e.g. 0909"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Unit
                </label>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Purchase Price (₹)
                </label>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Selling Price (₹)
                </label>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  GST Rate (%)
                </label>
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
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Minimum Stock Alert Level
                </label>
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Opening Stock
                  </label>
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
              <div className="sm:col-span-2 flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowProductModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Product Categories</h2>
              <button
                type="button"
                onClick={() => setShowCategoryModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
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
                placeholder="Category name (e.g. Spices & Groceries)"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
              />
              <input
                type="text"
                value={newCategoryDesc}
                onChange={(e) => setNewCategoryDesc(e.target.value)}
                placeholder="Optional description"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md"
              />
              <button
                type="submit"
                disabled={saving}
                className="w-full py-2 text-sm font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700"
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

      <ConfirmModal
        open={Boolean(deleteVariantTarget)}
        title="Delete Product Variant"
        message={`Are you sure you want to permanently delete variant "${deleteVariantTarget?.productName} — ${deleteVariantTarget?.variantName}" (${deleteVariantTarget?.sku})?`}
        confirmLabel="Delete Variant"
        danger
        loading={saving}
        onConfirm={handleDeleteVariant}
        onCancel={() => setDeleteVariantTarget(null)}
      />
    </div>
  );
};
