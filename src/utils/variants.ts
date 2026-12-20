import type {
  VariantBaseUnit,
  VariantDisplayUnit,
  VariantRateUnit,
  VariantType,
} from '../types/domain';
import { round2 } from './gst';

export const VARIANT_UNITS: VariantDisplayUnit[] = ['g', 'kg', 'mm', 'packet'];

export interface StandardVariantSeed {
  id: string;
  sku: string;
  variantName: string;
  variantType: VariantType;
  sizeValue: number;
  displayUnit: VariantDisplayUnit;
  baseUnit: VariantBaseUnit;
  rateUnit: VariantRateUnit;
  weightInGrams: number;
  isLoose: boolean;
  priceLocked: boolean;
  sellingPrice: number;
}

export interface StandardProductSeed {
  id: string;
  productCode: string;
  name: string;
  categoryName: string;
  hsnCode: string;
  unit: string;
  gstRate: number;
  variants: StandardVariantSeed[];
}

function packetVariant(
  id: string,
  sku: string,
  variantName: string,
  sizeValue: number,
  displayUnit: 'g' | 'kg' | 'packet',
  weightInGrams: number,
  opts?: { priceLocked?: boolean; sellingPrice?: number }
): StandardVariantSeed {
  return {
    id,
    sku,
    variantName,
    variantType: 'packet',
    sizeValue,
    displayUnit,
    baseUnit: 'packet',
    rateUnit: 'packet',
    weightInGrams,
    isLoose: false,
    priceLocked: Boolean(opts?.priceLocked),
    sellingPrice: opts?.sellingPrice ?? 0,
  };
}

function looseVariant(id: string, sku: string): StandardVariantSeed {
  return {
    id,
    sku,
    variantName: 'Loose Material',
    variantType: 'loose',
    sizeValue: 0,
    displayUnit: 'g',
    baseUnit: 'g',
    rateUnit: 'kg',
    weightInGrams: 0,
    isLoose: true,
    priceLocked: false,
    sellingPrice: 0,
  };
}

function gradeVariant(id: string, sku: string, mmSize: number): StandardVariantSeed {
  return {
    id,
    sku,
    variantName: `${mmSize} mm`,
    variantType: 'grade',
    sizeValue: mmSize,
    displayUnit: 'mm',
    // Stock for cardamom grades is tracked by weight in grams; mm is strictly a grade size, never converted to grams.
    baseUnit: 'g',
    rateUnit: 'kg',
    weightInGrams: 0,
    isLoose: true,
    priceLocked: false,
    sellingPrice: 0,
  };
}

export const STANDARD_SPICE_CATALOG: StandardProductSeed[] = [
  {
    id: 'prod_jeera',
    productCode: 'JPT-JEERA',
    name: 'Jeera (Cumin Seeds)',
    categoryName: 'Spices & Groceries',
    hsnCode: '0909',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_jeera_50g', 'JPT-JEERA-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_jeera_100g', 'JPT-JEERA-100G', '100 grams', 100, 'g', 100),
      packetVariant('var_jeera_250g', 'JPT-JEERA-250G', '250 grams', 250, 'g', 250),
      looseVariant('var_jeera_loose', 'JPT-JEERA-LOOSE'),
    ],
  },
  {
    id: 'prod_mustard',
    productCode: 'JPT-MUSTARD',
    name: 'Mustard',
    categoryName: 'Spices & Groceries',
    hsnCode: '1207',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_mustard_50g', 'JPT-MUSTARD-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_mustard_100g', 'JPT-MUSTARD-100G', '100 grams', 100, 'g', 100),
      packetVariant('var_mustard_250g', 'JPT-MUSTARD-250G', '250 grams', 250, 'g', 250),
      looseVariant('var_mustard_loose', 'JPT-MUSTARD-LOOSE'),
    ],
  },
  {
    id: 'prod_methi',
    productCode: 'JPT-METHI',
    name: 'Methi (Fenugreek Seeds)',
    categoryName: 'Spices & Groceries',
    hsnCode: '0910',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_methi_50g', 'JPT-METHI-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_methi_100g', 'JPT-METHI-100G', '100 grams', 100, 'g', 100),
      packetVariant('var_methi_250g', 'JPT-METHI-250G', '250 grams', 250, 'g', 250),
      looseVariant('var_methi_loose', 'JPT-METHI-LOOSE'),
    ],
  },
  {
    id: 'prod_camphor',
    productCode: 'JPT-CAMPHOR',
    name: 'Camphor',
    categoryName: 'Pooja & Utility',
    hsnCode: '2914',
    unit: 'PKT',
    gstRate: 18,
    variants: [
      packetVariant('var_camphor_10g', 'JPT-CAMPHOR-10G', '10 grams', 10, 'g', 10),
      packetVariant('var_camphor_25g', 'JPT-CAMPHOR-25G', '25 grams', 25, 'g', 25),
      packetVariant('var_camphor_50g', 'JPT-CAMPHOR-50G', '50 grams', 50, 'g', 50),
      looseVariant('var_camphor_loose', 'JPT-CAMPHOR-LOOSE'),
      packetVariant('var_camphor_5rs', 'JPT-CAMPHOR-5RS', '₹5 Packet', 5, 'packet', 0, {
        priceLocked: true,
        sellingPrice: 5,
      }),
    ],
  },
  {
    id: 'prod_poppy_seeds',
    productCode: 'JPT-POPPY',
    name: 'Poppy Seeds',
    categoryName: 'Spices & Groceries',
    hsnCode: '1207',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_poppy_50g', 'JPT-POPPY-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_poppy_1kg', 'JPT-POPPY-1KG', '1 KG Packet', 1, 'kg', 1000),
    ],
  },
  {
    id: 'prod_coriander',
    productCode: 'JPT-CORIANDER',
    name: 'Coriander',
    categoryName: 'Spices & Groceries',
    hsnCode: '0909',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_coriander_50g', 'JPT-CORIANDER-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_coriander_100g', 'JPT-CORIANDER-100G', '100 grams', 100, 'g', 100),
      packetVariant('var_coriander_250g', 'JPT-CORIANDER-250G', '250 grams', 250, 'g', 250),
      looseVariant('var_coriander_loose', 'JPT-CORIANDER-LOOSE'),
    ],
  },
  {
    id: 'prod_mishri',
    productCode: 'JPT-MISHRI',
    name: 'Mishri',
    categoryName: 'Spices & Groceries',
    hsnCode: '1701',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_mishri_50g', 'JPT-MISHRI-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_mishri_100g', 'JPT-MISHRI-100G', '100 grams', 100, 'g', 100),
      packetVariant('var_mishri_250g', 'JPT-MISHRI-250G', '250 grams', 250, 'g', 250),
      looseVariant('var_mishri_loose', 'JPT-MISHRI-LOOSE'),
    ],
  },
  {
    id: 'prod_ajwain_seeds',
    productCode: 'JPT-AJWAIN',
    name: 'Ajwain Seeds',
    categoryName: 'Spices & Groceries',
    hsnCode: '0910',
    unit: 'PKT',
    gstRate: 5,
    variants: [
      packetVariant('var_ajwain_50g', 'JPT-AJWAIN-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_ajwain_100g', 'JPT-AJWAIN-100G', '100 grams', 100, 'g', 100),
      packetVariant('var_ajwain_250g', 'JPT-AJWAIN-250G', '250 grams', 250, 'g', 250),
      looseVariant('var_ajwain_loose', 'JPT-AJWAIN-LOOSE'),
    ],
  },
  {
    id: 'prod_bleaching_powder',
    productCode: 'JPT-BLEACH',
    name: 'Bleaching Powder',
    categoryName: 'Cleaning & Utility',
    hsnCode: '2828',
    unit: 'PKT',
    gstRate: 18,
    variants: [
      packetVariant('var_bleach_100g', 'JPT-BLEACH-100G', '100 grams', 100, 'g', 100),
      looseVariant('var_bleach_loose', 'JPT-BLEACH-LOOSE'),
    ],
  },
  {
    id: 'prod_green_gram',
    productCode: 'JPT-GREENGRAM',
    name: 'Green Gram',
    categoryName: 'Pulses & Grains',
    hsnCode: '0713',
    unit: 'KG',
    gstRate: 0,
    variants: [looseVariant('var_green_gram_loose', 'JPT-GREENGRAM-LOOSE')],
  },
  {
    id: 'prod_elachi',
    productCode: 'JPT-ELACHI',
    name: 'Elachi (Cardamom)',
    categoryName: 'Spices & Groceries',
    hsnCode: '0908',
    unit: 'KG',
    gstRate: 5,
    variants: [
      gradeVariant('var_elachi_7mm', 'JPT-ELACHI-7MM', 7),
      gradeVariant('var_elachi_7_5mm', 'JPT-ELACHI-7.5MM', 7.5),
      gradeVariant('var_elachi_8mm', 'JPT-ELACHI-8MM', 8),
    ],
  },
  {
    id: 'prod_eating_soda',
    productCode: 'JPT-SODA',
    name: 'Eating Soda',
    categoryName: 'Baking & Utility',
    hsnCode: '2836',
    unit: 'PKT',
    gstRate: 18,
    variants: [
      packetVariant('var_soda_50g', 'JPT-SODA-50G', '50 grams', 50, 'g', 50),
      packetVariant('var_soda_100g', 'JPT-SODA-100G', '100 grams', 100, 'g', 100),
      looseVariant('var_soda_loose', 'JPT-SODA-LOOSE'),
    ],
  },
];

export function convertWeightToGrams(qty: number, unit: 'g' | 'kg'): number {
  const safe = Number.isFinite(qty) ? qty : 0;
  return unit === 'kg' ? round2(safe * 1000) : round2(safe);
}

export function convertGramsToKg(grams: number): number {
  const safe = Number.isFinite(grams) ? grams : 0;
  return Math.round((safe / 1000) * 1000) / 1000;
}

/**
 * Converts a user-entered quantity + billing unit into:
 * - baseQty: quantity deducted/added to the variant's inventory balance (in `baseUnit`)
 * - rateQty: multiplier applied against the variant's `rate` (in `rateUnit`)
 */
export function resolveVariantQuantities(params: {
  quantity: number;
  billingUnit: VariantDisplayUnit;
  baseUnit: VariantBaseUnit;
  rateUnit: VariantRateUnit;
}): { baseQty: number; rateQty: number } {
  const qty = Math.max(0, Number(params.quantity) || 0);
  if (params.baseUnit === 'packet') {
    return { baseQty: round2(qty), rateQty: round2(qty) };
  }
  if (params.baseUnit === 'mm') {
    return { baseQty: round2(qty), rateQty: round2(qty) };
  }
  // Weight-based inventory stored in grams (`baseUnit === 'g'`)
  const grams = params.billingUnit === 'kg' ? convertWeightToGrams(qty, 'kg') : round2(qty);
  if (params.rateUnit === 'kg') {
    return { baseQty: grams, rateQty: convertGramsToKg(grams) };
  }
  if (params.rateUnit === 'g') {
    return { baseQty: grams, rateQty: grams };
  }
  return { baseQty: grams, rateQty: round2(qty) };
}

export function formatVariantStock(
  qty: number,
  baseUnit: VariantBaseUnit,
  variantType?: VariantType
): string {
  const safe = Number.isFinite(qty) ? round2(qty) : 0;
  if (baseUnit === 'packet') {
    return `${safe} ${safe === 1 ? 'pkt' : 'pkts'}`;
  }
  if (baseUnit === 'mm') {
    return `${safe} units (grade)`;
  }
  const abs = Math.abs(safe);
  const label = abs >= 1000 ? `${convertGramsToKg(safe)} kg (${safe} g)` : `${safe} g`;
  return variantType === 'grade' ? label : label;
}

export function formatVariantValuation(
  currentStockInBase: number,
  pricePerRateUnit: number,
  baseUnit: VariantBaseUnit,
  rateUnit: VariantRateUnit
): number {
  const stock = Math.max(0, Number(currentStockInBase) || 0);
  const price = Math.max(0, Number(pricePerRateUnit) || 0);
  if (baseUnit === 'g' && rateUnit === 'kg') {
    return round2(convertGramsToKg(stock) * price);
  }
  return round2(stock * price);
}

export function formatVariantRateLabel(rateUnit: VariantRateUnit): string {
  if (rateUnit === 'kg') return '/kg';
  if (rateUnit === 'g') return '/g';
  return '/pkt';
}

export function buildSkuSlug(productCode: string, variantName: string): string {
  const p = productCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  const v = variantName
    .trim()
    .toUpperCase()
    .replace(/₹/g, 'RS')
    .replace(/[^A-Z0-9.]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 20);
  return `${p || 'JPT'}-${v || 'VAR'}`;
}
