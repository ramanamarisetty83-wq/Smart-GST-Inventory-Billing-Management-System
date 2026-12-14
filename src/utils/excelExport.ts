import * as XLSX from 'xlsx';

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  rows: Record<string, string | number | boolean>[]
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export interface ImportedProductRow {
  productCode: string;
  name: string;
  categoryName: string;
  barcode: string;
  hsnCode: string;
  unit: string;
  purchasePrice: number;
  sellingPrice: number;
  gstRate: number;
  taxInclusive: boolean;
  openingStock: number;
  minStockLevel: number;
}

export async function parseProductsSpreadsheet(file: File): Promise<ImportedProductRow[]> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) {
    throw new Error('Spreadsheet does not contain any sheets.');
  }
  const sheet = workbook.Sheets[firstSheet];
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  const normalizeKey = (obj: Record<string, unknown>, candidates: string[]): string => {
    const entries = Object.entries(obj);
    for (const candidate of candidates) {
      const found = entries.find(([k]) => k.trim().toLowerCase().replace(/[\s_]+/g, '') === candidate);
      if (found !== undefined) {
        return String(found[1] ?? '').trim();
      }
    }
    return '';
  };

  const parsed: ImportedProductRow[] = [];
  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const name = normalizeKey(row, ['name', 'productname', 'itemname']);
    if (!name) continue;

    const productCode = normalizeKey(row, ['productcode', 'productid', 'sku', 'code']) || `JPT-${String(i + 1).padStart(4, '0')}`;
    const categoryName = normalizeKey(row, ['category', 'categoryname']) || 'General';
    const barcode = normalizeKey(row, ['barcode', 'ean', 'upc']);
    const hsnCode = normalizeKey(row, ['hsn', 'hsncode']) || '0000';
    const unit = normalizeKey(row, ['unit', 'uom', 'unitofmeasurement']) || 'PCS';
    const purchasePrice = Math.max(0, Number(normalizeKey(row, ['purchaseprice', 'costprice', 'cost'])) || 0);
    const sellingPrice = Math.max(0, Number(normalizeKey(row, ['sellingprice', 'mrp', 'rate', 'price'])) || 0);
    const gstRate = Math.min(28, Math.max(0, Number(normalizeKey(row, ['gstrate', 'gst', 'gstpercentage', 'tax'])) || 0));
    const taxIncStr = normalizeKey(row, ['taxinclusive', 'inclusive']).toLowerCase();
    const taxInclusive = taxIncStr === 'true' || taxIncStr === 'yes' || taxIncStr === '1';
    const openingStock = Math.max(0, Number(normalizeKey(row, ['openingstock', 'stock', 'qty', 'currentstock'])) || 0);
    const minStockLevel = Math.max(0, Number(normalizeKey(row, ['minstocklevel', 'minstock', 'reorderlevel'])) || 5);

    parsed.push({
      productCode,
      name,
      categoryName,
      barcode,
      hsnCode,
      unit: unit.toUpperCase(),
      purchasePrice,
      sellingPrice,
      gstRate,
      taxInclusive,
      openingStock,
      minStockLevel,
    });
  }

  return parsed;
}
