import assert from 'node:assert/strict';
import {
  buildSkuSlug,
  convertGramsToKg,
  convertWeightToGrams,
  formatVariantStock,
  formatVariantValuation,
  resolveVariantQuantities,
  STANDARD_SPICE_CATALOG,
} from './variants';

// 1. Verify all 12 exact products exist with zero duplicate product IDs, names, variant IDs, or SKUs
assert.equal(STANDARD_SPICE_CATALOG.length, 12, 'Must contain exactly 12 standard products');

const prodIds = new Set<string>();
const varIds = new Set<string>();
const skus = new Set<string>();

const expectedCounts: Record<string, string[]> = {
  'Jeera (Cumin Seeds)': ['50 grams', '100 grams', '250 grams', 'Loose Material'],
  Mustard: ['50 grams', '100 grams', '250 grams', 'Loose Material'],
  'Methi (Fenugreek Seeds)': ['50 grams', '100 grams', '250 grams', 'Loose Material'],
  Camphor: ['10 grams', '25 grams', '50 grams', 'Loose Material', '₹5 Packet'],
  'Poppy Seeds': ['50 grams', '1 KG Packet'],
  Coriander: ['50 grams', '100 grams', '250 grams', 'Loose Material'],
  Mishri: ['50 grams', '100 grams', '250 grams', 'Loose Material'],
  'Ajwain Seeds': ['50 grams', '100 grams', '250 grams', 'Loose Material'],
  'Bleaching Powder': ['100 grams', 'Loose Material'],
  'Green Gram': ['Loose Material'],
  'Elachi (Cardamom)': ['7 mm', '7.5 mm', '8 mm'],
  'Eating Soda': ['50 grams', '100 grams', 'Loose Material'],
};

for (const prod of STANDARD_SPICE_CATALOG) {
  assert.ok(!prodIds.has(prod.id), `Duplicate product ID: ${prod.id}`);
  prodIds.add(prod.id);

  const expected = expectedCounts[prod.name];
  assert.ok(expected, `Unexpected product name: ${prod.name}`);
  assert.deepEqual(
    prod.variants.map((v) => v.variantName),
    expected,
    `Variant mismatch for ${prod.name}`
  );

  for (const v of prod.variants) {
    assert.ok(!varIds.has(v.id), `Duplicate variant ID: ${v.id}`);
    varIds.add(v.id);
    assert.ok(!skus.has(v.sku.toUpperCase()), `Duplicate SKU: ${v.sku}`);
    skus.add(v.sku.toUpperCase());

    if (prod.name === 'Camphor' && v.variantName === '₹5 Packet') {
      assert.equal(v.sellingPrice, 5, 'Camphor ₹5 Packet must have sellingPrice = 5');
      assert.equal(v.priceLocked, true, 'Camphor ₹5 Packet must be priceLocked');
      assert.equal(v.baseUnit, 'packet');
      assert.equal(v.rateUnit, 'packet');
    } else {
      assert.equal(v.sellingPrice, 0, `${prod.name} ${v.variantName} sellingPrice must default to 0`);
      assert.equal(v.priceLocked, false);
    }

    if (prod.name === 'Elachi (Cardamom)') {
      assert.equal(v.variantType, 'grade', `${v.variantName} must be grade type`);
      assert.equal(v.displayUnit, 'mm', `${v.variantName} must use mm display unit`);
      assert.equal(v.weightInGrams, 0, `${v.variantName} must NOT treat mm as grams`);
      assert.equal(v.baseUnit, 'g');
      assert.equal(v.rateUnit, 'kg');
    }
  }
}

// 2. Verify grams ↔ kg conversions
assert.equal(convertWeightToGrams(25, 'g'), 25);
assert.equal(convertWeightToGrams(75, 'g'), 75);
assert.equal(convertWeightToGrams(500, 'g'), 500);
assert.equal(convertWeightToGrams(1, 'kg'), 1000);
assert.equal(convertWeightToGrams(1.5, 'kg'), 1500);
assert.equal(convertGramsToKg(250), 0.25);
assert.equal(convertGramsToKg(1500), 1.5);

// 3. Verify resolveVariantQuantities for loose, grade, and packet billing
assert.deepEqual(
  resolveVariantQuantities({ quantity: 250, billingUnit: 'g', baseUnit: 'g', rateUnit: 'kg' }),
  { baseQty: 250, rateQty: 0.25 }
);
assert.deepEqual(
  resolveVariantQuantities({ quantity: 1.5, billingUnit: 'kg', baseUnit: 'g', rateUnit: 'kg' }),
  { baseQty: 1500, rateQty: 1.5 }
);
assert.deepEqual(
  resolveVariantQuantities({ quantity: 4, billingUnit: 'packet', baseUnit: 'packet', rateUnit: 'packet' }),
  { baseQty: 4, rateQty: 4 }
);

// 4. Verify formatting & valuation
assert.equal(formatVariantStock(1, 'packet'), '1 pkt');
assert.equal(formatVariantStock(12, 'packet'), '12 pkts');
assert.equal(formatVariantStock(500, 'g'), '500 g');
assert.equal(formatVariantStock(1500, 'g'), '1.5 kg (1500 g)');
assert.equal(formatVariantValuation(500, 400, 'g', 'kg'), 200);
assert.equal(formatVariantValuation(10, 5, 'packet', 'packet'), 50);
assert.equal(buildSkuSlug('JPT-CAMPHOR', '₹5 Packet'), 'JPT-CAMPHOR-RS5-PACKET');

console.log('ALL VARIANT CATALOG & CONVERSION TESTS PASSED');
