import assert from 'node:assert/strict';
import {
  amountInWordsINR,
  calculateAvailableStock,
  calculateInvoiceTotals,
  calculateLineItemGst,
  determineSupplyType,
  validateGstin,
} from './gst.ts';

// 1. Supply type determination (AP Code 37)
assert.equal(determineSupplyType('37', '37'), 'intra');
assert.equal(determineSupplyType('37', '36'), 'inter');
assert.equal(determineSupplyType('37', '27'), 'inter');

// 2. Intra-state GST calculation with discount before tax (18% -> 9% CGST + 9% SGST)
const intraLine = calculateLineItemGst({
  quantity: 10,
  rate: 1000,
  discountPercent: 10,
  gstRate: 18,
  taxInclusive: false,
  supplyType: 'intra',
});
assert.equal(intraLine.grossAmount, 10000);
assert.equal(intraLine.discountAmount, 1000);
assert.equal(intraLine.taxableValue, 9000);
assert.equal(intraLine.cgstAmount, 810);
assert.equal(intraLine.sgstAmount, 810);
assert.equal(intraLine.igstAmount, 0);
assert.equal(intraLine.totalAmount, 10620);

// 3. Inter-state GST calculation (12% IGST)
const interLine = calculateLineItemGst({
  quantity: 2,
  rate: 500,
  discountPercent: 0,
  gstRate: 12,
  taxInclusive: false,
  supplyType: 'inter',
});
assert.equal(interLine.taxableValue, 1000);
assert.equal(interLine.cgstAmount, 0);
assert.equal(interLine.sgstAmount, 0);
assert.equal(interLine.igstAmount, 120);
assert.equal(interLine.totalAmount, 1120);

// 4. Tax-inclusive pricing back-calculation (1180 @ 18% GST -> 1000 taxable + 90 CGST + 90 SGST)
const inclusiveLine = calculateLineItemGst({
  quantity: 1,
  rate: 1180,
  discountPercent: 0,
  gstRate: 18,
  taxInclusive: true,
  supplyType: 'intra',
});
assert.equal(inclusiveLine.taxableValue, 1000);
assert.equal(inclusiveLine.cgstAmount, 90);
assert.equal(inclusiveLine.sgstAmount, 90);
assert.equal(inclusiveLine.totalAmount, 1180);

// 5. Multi-GST rate invoice aggregation & rounding
const invTotals = calculateInvoiceTotals([
  intraLine,
  calculateLineItemGst({
    quantity: 3,
    rate: 101.33,
    discountPercent: 0,
    gstRate: 5,
    taxInclusive: false,
    supplyType: 'intra',
  }),
]);
assert.equal(invTotals.grandTotal, Math.round(invTotals.rawTotal));

// 6. Stock balance formula
const stock = calculateAvailableStock({
  openingStock: 50,
  purchasedQty: 30,
  salesReturnedQty: 5,
  soldQty: 20,
  purchaseReturnedQty: 3,
  adjustmentQty: -2,
});
assert.equal(stock, 60);

// 7. Indian Rupee words & GSTIN validation
assert.equal(amountInWordsINR(12450), 'Rupees Twelve Thousand Four Hundred Fifty Only');
assert.equal(validateGstin('37AABCU9603R1ZM').valid, true);
assert.equal(validateGstin('INVALIDGSTIN').valid, false);

console.log('All JP Traders GST & Stock engine tests passed.');
