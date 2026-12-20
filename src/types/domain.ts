export type UserRole = 'admin' | 'staff';

export type SupplyType = 'intra' | 'inter';
export type PricingMode = 'exclusive' | 'inclusive';
export type PaymentMethod = 'cash' | 'upi' | 'card' | 'credit';
export type SettlementMethod = 'cash' | 'upi' | 'card' | 'bank_transfer';
export type PaymentStatus = 'paid' | 'partial' | 'unpaid';

export interface BusinessConfig {
  businessId: string;
  businessName: string;
  country: string;
  registrationState: string;
  gstRegistrationType: string;
  gstStateCode: string;
  currency: string;
  currencySymbol: string;
  billingType: string;
  gstin: string;
  address: string;
  phone: string;
  email: string;
  logoDataUrl: string;
  bankName: string;
  bankAccountNo: string;
  bankIfsc: string;
  bankBranch: string;
  invoiceSignatureText: string;
  financialYear: string;
  invoiceSeriesPrefix: string;
  nextInvoiceNumber: number;
  nextPurchaseNumber: number;
  nextCreditNoteNumber: number;
  nextDebitNoteNumber: number;
  nextReturnNumber: number;
  updatedAt?: unknown;
}

export interface StaffRoleRecord {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  inviteId?: string;
  updatedAt?: unknown;
}

export interface StaffInviteRecord {
  id: string;
  businessId: string;
  email: string;
  displayName: string;
  role: UserRole;
  active: boolean;
  invitedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CategoryRecord {
  id: string;
  businessId: string;
  name: string;
  description: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductRecord {
  id: string;
  businessId: string;
  productCode: string;
  name: string;
  categoryId: string;
  categoryName: string;
  barcode: string;
  hsnCode: string;
  unit: string;
  purchasePrice: number;
  sellingPrice: number;
  gstRate: number;
  taxInclusive: boolean;
  openingStock: number;
  purchasedQty: number;
  soldQty: number;
  salesReturnedQty: number;
  purchaseReturnedQty: number;
  adjustmentQty: number;
  currentStock: number;
  minStockLevel: number;
  active: boolean;
  hasVariants?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type VariantType = 'packet' | 'loose' | 'grade';
export type VariantDisplayUnit = 'g' | 'kg' | 'mm' | 'packet';
export type VariantBaseUnit = 'g' | 'packet' | 'mm';
export type VariantRateUnit = 'packet' | 'kg' | 'g';

export interface ProductVariantRecord {
  id: string;
  businessId: string;
  productId: string;
  productName: string;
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
  purchasePrice: number;
  sellingPrice: number;
  openingStock: number;
  purchasedQty: number;
  soldQty: number;
  salesReturnedQty: number;
  purchaseReturnedQty: number;
  adjustmentQty: number;
  currentStock: number;
  minStockLevel: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerRecord {
  id: string;
  businessId: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  gstin: string;
  state: string;
  stateCode: string;
  customerType: 'registered' | 'unregistered';
  totalPurchases: number;
  pendingBalance: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupplierRecord {
  id: string;
  businessId: string;
  name: string;
  contactNumber: string;
  email: string;
  address: string;
  gstin: string;
  state: string;
  stateCode: string;
  totalPurchases: number;
  outstandingBalance: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseRecord {
  id: string;
  businessId: string;
  purchaseNumber: string;
  supplierId: string;
  supplierName: string;
  supplierGstin: string;
  supplierState: string;
  supplierStateCode: string;
  supplierInvoiceNo: string;
  purchaseDate: string;
  supplyType: SupplyType;
  itemCount: number;
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  roundOff: number;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
  paymentStatus: PaymentStatus;
  status: 'active' | 'cancelled';
  notes: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PurchaseItemRecord {
  id?: string;
  businessId: string;
  purchaseId: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  sku?: string;
  baseUnit?: VariantBaseUnit;
  billingUnit?: VariantDisplayUnit;
  baseQty?: number;
  hsnCode: string;
  unit: string;
  quantity: number;
  rate: number;
  discountPercent: number;
  discountAmount: number;
  taxableValue: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
}

export interface SaleRecord {
  id: string;
  businessId: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  customerGstin: string;
  placeOfSupplyState: string;
  placeOfSupplyCode: string;
  supplyType: SupplyType;
  pricingMode: PricingMode;
  itemCount: number;
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  roundOff: number;
  grandTotal: number;
  costTotal: number;
  amountInWords: string;
  paidAmount: number;
  balanceDue: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  status: 'finalized' | 'cancelled';
  cancellationReason: string;
  adminOverrideUsed: boolean;
  printCount: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleItemRecord {
  id?: string;
  businessId: string;
  saleId: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  sku?: string;
  baseUnit?: VariantBaseUnit;
  billingUnit?: VariantDisplayUnit;
  baseQty?: number;
  hsnCode: string;
  unit: string;
  quantity: number;
  rate: number;
  purchaseCost: number;
  discountPercent: number;
  discountAmount: number;
  taxableValue: number;
  gstRate: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalAmount: number;
}

export type StockMovementType =
  | 'opening'
  | 'purchase'
  | 'sale'
  | 'sales_return'
  | 'purchase_return'
  | 'adjustment'
  | 'sale_cancel'
  | 'verification';

export interface StockMovementRecord {
  id: string;
  businessId: string;
  productId: string;
  productName: string;
  productCode: string;
  variantId?: string;
  variantName?: string;
  unit?: string;
  movementType: StockMovementType;
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  referenceType: string;
  referenceId: string;
  referenceNumber: string;
  reason: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  businessId: string;
  partyType: 'customer' | 'supplier';
  partyId: string;
  partyName: string;
  referenceType: 'sale' | 'purchase' | 'settlement';
  referenceId: string;
  referenceNumber: string;
  amount: number;
  paymentMethod: SettlementMethod;
  paymentDate: string;
  notes: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface ReturnRecord {
  id: string;
  businessId: string;
  returnNumber: string;
  returnType: 'sales_return' | 'purchase_return';
  referenceId: string;
  referenceNumber: string;
  partyId: string;
  partyName: string;
  returnDate: string;
  supplyType: SupplyType;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  totalAmount: number;
  reason: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface ReturnItemRecord {
  id?: string;
  businessId: string;
  returnId: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  baseQty?: number;
  quantity: number;
  rate: number;
  gstRate: number;
  taxableValue: number;
  totalAmount: number;
}

export interface ExpenseRecord {
  id: string;
  businessId: string;
  expenseDate: string;
  category: string;
  description: string;
  vendorName: string;
  amount: number;
  gstAmount: number;
  paymentMethod: SettlementMethod;
  referenceNo: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CreditNoteRecord {
  id: string;
  businessId: string;
  noteNumber: string;
  noteDate: string;
  saleId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerGstin: string;
  placeOfSupplyCode: string;
  supplyType: SupplyType;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  totalAmount: number;
  reason: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface DebitNoteRecord {
  id: string;
  businessId: string;
  noteNumber: string;
  noteDate: string;
  purchaseId: string;
  purchaseNumber: string;
  supplierId: string;
  supplierName: string;
  supplierGstin: string;
  supplyType: SupplyType;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  totalAmount: number;
  reason: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface AuditLogRecord {
  id: string;
  businessId: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt?: unknown;
}

export interface IndianStateInfo {
  name: string;
  code: string;
}

export const INDIAN_STATES: IndianStateInfo[] = [
  { name: 'Jammu & Kashmir', code: '01' },
  { name: 'Himachal Pradesh', code: '02' },
  { name: 'Punjab', code: '03' },
  { name: 'Chandigarh', code: '04' },
  { name: 'Uttarakhand', code: '05' },
  { name: 'Haryana', code: '06' },
  { name: 'Delhi', code: '07' },
  { name: 'Rajasthan', code: '08' },
  { name: 'Uttar Pradesh', code: '09' },
  { name: 'Bihar', code: '10' },
  { name: 'Sikkim', code: '11' },
  { name: 'Arunachal Pradesh', code: '12' },
  { name: 'Nagaland', code: '13' },
  { name: 'Manipur', code: '14' },
  { name: 'Mizoram', code: '15' },
  { name: 'Tripura', code: '16' },
  { name: 'Meghalaya', code: '17' },
  { name: 'Assam', code: '18' },
  { name: 'West Bengal', code: '19' },
  { name: 'Jharkhand', code: '20' },
  { name: 'Odisha', code: '21' },
  { name: 'Chhattisgarh', code: '22' },
  { name: 'Madhya Pradesh', code: '23' },
  { name: 'Gujarat', code: '24' },
  { name: 'Dadra & Nagar Haveli and Daman & Diu', code: '26' },
  { name: 'Maharashtra', code: '27' },
  { name: 'Karnataka', code: '29' },
  { name: 'Goa', code: '30' },
  { name: 'Lakshadweep', code: '31' },
  { name: 'Kerala', code: '32' },
  { name: 'Tamil Nadu', code: '33' },
  { name: 'Puducherry', code: '34' },
  { name: 'Andaman & Nicobar Islands', code: '35' },
  { name: 'Telangana', code: '36' },
  { name: 'Andhra Pradesh', code: '37' },
  { name: 'Ladakh', code: '38' }
];

export const GST_RATES = [0, 5, 12, 18, 28];

export const UNIT_OPTIONS = ['PCS', 'KG', 'GM', 'LTR', 'ML', 'MTR', 'BOX', 'SET', 'DOZ', 'BAG', 'ROLL', 'PKT'];

export const EXPENSE_CATEGORIES = [
  'Rent & Warehouse',
  'Electricity & Utilities',
  'Transport & Freight',
  'Staff Salaries',
  'Packaging & Supplies',
  'Maintenance & Repairs',
  'Office & Stationery',
  'Telephone & Internet',
  'Bank Charges',
  'Miscellaneous'
];

export const DEFAULT_BUSINESS_CONFIG: BusinessConfig = {
  businessId: 'jp_traders',
  businessName: 'JP Traders',
  country: 'India',
  registrationState: 'Andhra Pradesh',
  gstRegistrationType: 'Regular GST Registration',
  gstStateCode: '37',
  currency: 'INR',
  currencySymbol: '₹',
  billingType: 'GST Tax Invoice',
  gstin: '',
  address: '',
  phone: '',
  email: '',
  logoDataUrl: '',
  bankName: '',
  bankAccountNo: '',
  bankIfsc: '',
  bankBranch: '',
  invoiceSignatureText: 'For JP Traders',
  financialYear: '2026-27',
  invoiceSeriesPrefix: 'JPT/26-27/',
  nextInvoiceNumber: 1,
  nextPurchaseNumber: 1,
  nextCreditNoteNumber: 1,
  nextDebitNoteNumber: 1,
  nextReturnNumber: 1
};
