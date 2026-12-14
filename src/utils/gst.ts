import type { PricingMode, SupplyType } from '../types/domain';
import { INDIAN_STATES } from '../types/domain';

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function determineSupplyType(
  supplierStateCode: string,
  placeOfSupplyCode: string
): SupplyType {
  const s = (supplierStateCode || '37').trim().padStart(2, '0');
  const p = (placeOfSupplyCode || '37').trim().padStart(2, '0');
  return s === p ? 'intra' : 'inter';
}

export interface LineCalcInput {
  quantity: number;
  rate: number;
  discountPercent: number;
  gstRate: number;
  taxInclusive: boolean;
  supplyType: SupplyType;
}

export interface LineCalcOutput {
  grossAmount: number;
  discountAmount: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
}

export function calculateLineItemGst(input: LineCalcInput): LineCalcOutput {
  const qty = Math.max(0, Number(input.quantity) || 0);
  const rate = Math.max(0, Number(input.rate) || 0);
  const discPct = Math.min(100, Math.max(0, Number(input.discountPercent) || 0));
  const gstRate = Math.max(0, Number(input.gstRate) || 0);

  const grossAmount = round2(qty * rate);
  const discountAmount = round2((grossAmount * discPct) / 100);
  const netAfterDiscount = round2(grossAmount - discountAmount);

  let taxableValue = 0;
  if (input.taxInclusive && gstRate > 0) {
    taxableValue = round2(netAfterDiscount / (1 + gstRate / 100));
  } else {
    taxableValue = netAfterDiscount;
  }

  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;

  if (gstRate > 0 && taxableValue > 0) {
    if (input.supplyType === 'intra') {
      cgstAmount = round2((taxableValue * gstRate) / 200);
      sgstAmount = round2((taxableValue * gstRate) / 200);
    } else {
      igstAmount = round2((taxableValue * gstRate) / 100);
    }
  }

  const totalAmount = round2(taxableValue + cgstAmount + sgstAmount + igstAmount);

  return {
    grossAmount,
    discountAmount,
    taxableValue,
    cgstAmount,
    sgstAmount,
    igstAmount,
    totalAmount,
  };
}

export interface InvoiceTotalsOutput {
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  rawTotal: number;
  roundOff: number;
  grandTotal: number;
}

export function calculateInvoiceTotals(lines: LineCalcOutput[]): InvoiceTotalsOutput {
  let subtotal = 0;
  let discountTotal = 0;
  let taxableValue = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  for (const line of lines) {
    subtotal = round2(subtotal + line.grossAmount);
    discountTotal = round2(discountTotal + line.discountAmount);
    taxableValue = round2(taxableValue + line.taxableValue);
    cgstTotal = round2(cgstTotal + line.cgstAmount);
    sgstTotal = round2(sgstTotal + line.sgstAmount);
    igstTotal = round2(igstTotal + line.igstAmount);
  }

  const rawTotal = round2(taxableValue + cgstTotal + sgstTotal + igstTotal);
  const grandTotal = Math.round(rawTotal);
  const roundOff = round2(grandTotal - rawTotal);

  return {
    subtotal,
    discountTotal,
    taxableValue,
    cgstTotal,
    sgstTotal,
    igstTotal,
    rawTotal,
    roundOff,
    grandTotal,
  };
}

export function calculateAvailableStock(params: {
  openingStock: number;
  purchasedQty: number;
  salesReturnedQty: number;
  soldQty: number;
  purchaseReturnedQty: number;
  adjustmentQty: number;
}): number {
  return round2(
    (params.openingStock || 0) +
      (params.purchasedQty || 0) +
      (params.salesReturnedQty || 0) -
      (params.soldQty || 0) -
      (params.purchaseReturnedQty || 0) +
      (params.adjustmentQty || 0)
  );
}

export function validateGstin(gstin: string): { valid: boolean; stateCode?: string; stateName?: string; error?: string } {
  const cleaned = gstin.trim().toUpperCase();
  if (!cleaned) {
    return { valid: true };
  }
  const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  if (!gstinRegex.test(cleaned)) {
    return {
      valid: false,
      error: 'GSTIN must be 15 characters matching Indian GST format (e.g. 37AAAAA0000A1Z5).',
    };
  }
  const stateCode = cleaned.slice(0, 2);
  const state = INDIAN_STATES.find((s) => s.code === stateCode);
  if (!state) {
    return {
      valid: false,
      error: `Invalid GST state code prefix "${stateCode}".`,
    };
  }
  return { valid: true, stateCode, stateName: state.name };
}

export function formatINR(amount: number): string {
  const val = Number(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitWords(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`.trim();
}

function threeDigitWords(n: number): string {
  if (n === 0) return '';
  if (n < 100) return twoDigitWords(n);
  const h = Math.floor(n / 100);
  const rem = n % 100;
  return `${ONES[h]} Hundred${rem ? ' ' + twoDigitWords(rem) : ''}`.trim();
}

export function amountInWordsINR(amount: number): string {
  const safe = Math.max(0, round2(amount));
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);

  if (rupees === 0 && paise === 0) {
    return 'Rupees Zero Only';
  }

  let rem = rupees;
  const crore = Math.floor(rem / 10000000);
  rem %= 10000000;
  const lakh = Math.floor(rem / 100000);
  rem %= 100000;
  const thousand = Math.floor(rem / 1000);
  rem %= 1000;
  const hundredPart = rem;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${threeDigitWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitWords(thousand)} Thousand`);
  if (hundredPart > 0) parts.push(threeDigitWords(hundredPart));

  let result = parts.length > 0 ? `Rupees ${parts.join(' ')}` : 'Rupees Zero';
  if (paise > 0) {
    result += ` and ${twoDigitWords(paise)} Paise`;
  }
  return `${result} Only`;
}

export function formatInvoiceSeq(prefix: string, seq: number): string {
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computePricingModeLabel(mode: PricingMode): string {
  return mode === 'inclusive' ? 'Tax Inclusive' : 'Tax Exclusive';
}
