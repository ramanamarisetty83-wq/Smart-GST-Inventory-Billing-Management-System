import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  BUSINESS_ID,
  db,
  handleFirestoreError,
  isBootstrappedAdminEmail,
  OperationType,
  sanitizeDocId,
} from '../lib/firebase';
import type {
  AuditLogRecord,
  BusinessConfig,
  CategoryRecord,
  CreditNoteRecord,
  CustomerRecord,
  DebitNoteRecord,
  ExpenseRecord,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  PricingMode,
  ProductRecord,
  ProductVariantRecord,
  PurchaseItemRecord,
  PurchaseRecord,
  ReturnItemRecord,
  ReturnRecord,
  SaleItemRecord,
  SaleRecord,
  SettlementMethod,
  StaffInviteRecord,
  StaffRoleRecord,
  StockMovementRecord,
  SupplierRecord,
  SupplyType,
  UserRole,
  VariantBaseUnit,
  VariantDisplayUnit,
  VariantRateUnit,
  VariantType,
} from '../types/domain';
import { DEFAULT_BUSINESS_CONFIG } from '../types/domain';
import {
  amountInWordsINR,
  calculateInvoiceTotals,
  calculateLineItemGst,
  formatInvoiceSeq,
  round2,
} from '../utils/gst';
import {
  resolveVariantQuantities,
  STANDARD_SPICE_CATALOG,
} from '../utils/variants';

export interface ActorContext {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

function clip(value: string | undefined | null, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function clipNonEmpty(value: string | undefined | null, maxLen: number, fallback: string): string {
  const trimmed = String(value ?? '').trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : fallback.slice(0, maxLen);
}

function safeInt(value: unknown, min = 1): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.floor(num));
}

function safeStateCode(code: string | undefined | null): string {
  const cleaned = String(code ?? '').trim();
  return /^[0-9]{2}$/.test(cleaned) ? cleaned : '37';
}

export async function syncUserAndRole(user: User): Promise<{
  authorized: boolean;
  roleDoc: StaffRoleRecord | null;
}> {
  const email = (user.email || '').toLowerCase().trim();
  const displayName = user.displayName || email.split('@')[0] || 'User';
  const userRef = doc(db, 'users', user.uid);

  try {
    const existingUser = await getDoc(userRef);
    if (!existingUser.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        email,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        email,
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }

  const roleRef = doc(db, 'staff_roles', user.uid);
  try {
    const existingRole = await getDoc(roleRef);
    if (existingRole.exists()) {
      const data = existingRole.data() as Omit<StaffRoleRecord, 'id'>;
      const roleDoc: StaffRoleRecord = { id: existingRole.id, ...data };
      if (isBootstrappedAdminEmail(email) && (roleDoc.role !== 'admin' || !roleDoc.active)) {
        await updateDoc(roleRef, {
          role: 'admin',
          active: true,
          updatedAt: serverTimestamp(),
        });
        return { authorized: true, roleDoc: { ...roleDoc, role: 'admin', active: true } };
      }
      return { authorized: roleDoc.active === true, roleDoc };
    }

    if (isBootstrappedAdminEmail(email)) {
      const adminRole = {
        uid: user.uid,
        email,
        displayName,
        role: 'admin' as UserRole,
        active: true,
        updatedAt: serverTimestamp(),
      };
      await setDoc(roleRef, adminRole);
      return {
        authorized: true,
        roleDoc: { id: user.uid, ...adminRole },
      };
    }

    // Check if an admin invited this email
    const invitesQ = query(
      collection(db, 'staff_invites'),
      where('businessId', '==', BUSINESS_ID),
      where('email', '==', email),
      where('active', '==', true),
      limit(1)
    );
    const inviteSnap = await getDocs(invitesQ);
    if (!inviteSnap.empty) {
      const inviteDoc = inviteSnap.docs[0];
      const inviteData = inviteDoc.data() as Omit<StaffInviteRecord, 'id'>;
      const newRole = {
        uid: user.uid,
        email,
        displayName,
        role: inviteData.role,
        active: true,
        inviteId: inviteDoc.id,
        updatedAt: serverTimestamp(),
      };
      await setDoc(roleRef, newRole);
      return {
        authorized: true,
        roleDoc: { id: user.uid, ...newRole },
      };
    }

    return { authorized: false, roleDoc: null };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `staff_roles/${user.uid}`);
  }
}

export async function ensureBusinessConfig(actor: ActorContext): Promise<BusinessConfig> {
  const ref = doc(db, 'businesses', BUSINESS_ID);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as BusinessConfig;
    }
    if (actor.role !== 'admin') {
      return DEFAULT_BUSINESS_CONFIG;
    }
    const payload = {
      ...DEFAULT_BUSINESS_CONFIG,
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return DEFAULT_BUSINESS_CONFIG;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `businesses/${BUSINESS_ID}`);
  }
}

export async function saveBusinessConfig(
  config: BusinessConfig,
  actor: ActorContext
): Promise<void> {
  const ref = doc(db, 'businesses', BUSINESS_ID);
  const logId = makeId('audit');
  const cleanConfig: BusinessConfig = {
    businessId: BUSINESS_ID,
    businessName: clipNonEmpty(config.businessName, 150, 'JP Traders'),
    country: clipNonEmpty(config.country, 64, 'India'),
    registrationState: clipNonEmpty(config.registrationState, 80, 'Andhra Pradesh'),
    gstRegistrationType: clipNonEmpty(config.gstRegistrationType, 80, 'Regular GST Registration'),
    gstStateCode: safeStateCode(config.gstStateCode),
    currency: clipNonEmpty(config.currency, 8, 'INR'),
    currencySymbol: clipNonEmpty(config.currencySymbol, 4, '₹'),
    billingType: clipNonEmpty(config.billingType, 64, 'GST Tax Invoice'),
    gstin: clip(config.gstin, 15).toUpperCase(),
    address: clip(config.address, 500),
    phone: clip(config.phone, 30),
    email: clip(config.email, 120),
    logoDataUrl: String(config.logoDataUrl ?? '').slice(0, 200000),
    bankName: clip(config.bankName, 120),
    bankAccountNo: clip(config.bankAccountNo, 40),
    bankIfsc: clip(config.bankIfsc, 20).toUpperCase(),
    bankBranch: clip(config.bankBranch, 120),
    invoiceSignatureText: clip(config.invoiceSignatureText, 120),
    financialYear: clipNonEmpty(config.financialYear, 16, '2026-27'),
    invoiceSeriesPrefix: clipNonEmpty(config.invoiceSeriesPrefix, 30, 'JPT/26-27/'),
    nextInvoiceNumber: safeInt(config.nextInvoiceNumber, 1),
    nextPurchaseNumber: safeInt(config.nextPurchaseNumber, 1),
    nextCreditNoteNumber: safeInt(config.nextCreditNoteNumber, 1),
    nextDebitNoteNumber: safeInt(config.nextDebitNoteNumber, 1),
    nextReturnNumber: safeInt(config.nextReturnNumber, 1),
  };
  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      ...cleanConfig,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', logId), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: clipNonEmpty(actor.email, 150, 'unknown'),
      actorRole: clipNonEmpty(actor.role, 24, 'admin'),
      action: 'UPDATE_BUSINESS_SETTINGS',
      entityType: 'business',
      entityId: BUSINESS_ID,
      summary: clipNonEmpty(
        `Updated JP Traders business/GST settings (FY ${cleanConfig.financialYear}, Series ${cleanConfig.invoiceSeriesPrefix})`,
        400,
        'Updated settings'
      ),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `businesses/${BUSINESS_ID}`);
  }
}

export async function createStaffInvite(
  input: { email: string; displayName: string; role: UserRole },
  actor: ActorContext
): Promise<void> {
  const email = input.email.trim().toLowerCase();
  const id = sanitizeDocId(`inv_${email}`);
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'staff_invites', id), {
      businessId: BUSINESS_ID,
      email,
      displayName: input.displayName.trim() || email.split('@')[0],
      role: input.role,
      active: true,
      invitedBy: actor.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'INVITE_STAFF',
      entityType: 'staff_invite',
      entityId: id,
      summary: `Invited ${email} with role ${input.role}`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staff_invites/${id}`);
  }
}

export async function updateStaffRoleRecord(
  targetUid: string,
  updates: { role: UserRole; active: boolean; email: string; displayName: string },
  actor: ActorContext
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'staff_roles', targetUid), {
      role: updates.role,
      active: updates.active,
      displayName: clipNonEmpty(updates.displayName, 120, updates.email || 'User'),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: clipNonEmpty(actor.email, 150, 'unknown'),
      actorRole: clipNonEmpty(actor.role, 24, 'admin'),
      action: 'UPDATE_STAFF_ROLE',
      entityType: 'staff_role',
      entityId: targetUid,
      summary: clipNonEmpty(`Updated ${updates.email} role=${updates.role}, active=${updates.active}`, 400, 'Updated staff role'),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `staff_roles/${targetUid}`);
  }
}

export async function deleteStaffInvite(inviteId: string, actor: ActorContext): Promise<void> {
  try {
    await deleteDoc(doc(db, 'staff_invites', inviteId));
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'REVOKE_INVITE',
      entityType: 'staff_invite',
      entityId: inviteId,
      summary: `Revoked staff invite ${inviteId}`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `staff_invites/${inviteId}`);
  }
}

// --- Categories ---
export async function saveCategory(
  input: { id?: string; name: string; description: string; active: boolean },
  actor: ActorContext
): Promise<string> {
  const id = input.id || makeId('cat');
  const ref = doc(db, 'categories', id);
  try {
    if (input.id) {
      await updateDoc(ref, {
        name: input.name.trim(),
        description: input.description.trim(),
        active: input.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        businessId: BUSINESS_ID,
        name: input.name.trim(),
        description: input.description.trim(),
        active: input.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: input.id ? 'UPDATE_CATEGORY' : 'CREATE_CATEGORY',
      entityType: 'category',
      entityId: id,
      summary: `${input.id ? 'Updated' : 'Created'} category "${input.name.trim()}"`,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `categories/${id}`);
  }
}

// --- Products ---
export interface ProductInput {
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
  minStockLevel: number;
  active: boolean;
}

export async function createProduct(input: ProductInput, actor: ActorContext): Promise<string> {
  const id = makeId('prod');
  const openingStock = round2(Math.max(0, input.openingStock));
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'products', id), {
      businessId: BUSINESS_ID,
      productCode: input.productCode.trim(),
      name: input.name.trim(),
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim() || 'General',
      barcode: input.barcode.trim(),
      hsnCode: input.hsnCode.trim() || '0000',
      unit: input.unit.trim().toUpperCase() || 'PCS',
      purchasePrice: round2(Math.max(0, input.purchasePrice)),
      sellingPrice: round2(Math.max(0, input.sellingPrice)),
      gstRate: Math.min(28, Math.max(0, Number(input.gstRate) || 0)),
      taxInclusive: Boolean(input.taxInclusive),
      openingStock,
      purchasedQty: 0,
      soldQty: 0,
      salesReturnedQty: 0,
      purchaseReturnedQty: 0,
      adjustmentQty: 0,
      currentStock: openingStock,
      minStockLevel: round2(Math.max(0, input.minStockLevel)),
      active: input.active,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (openingStock > 0) {
      batch.set(doc(db, 'stock_movements', makeId('mov')), {
        businessId: BUSINESS_ID,
        productId: id,
        productName: input.name.trim(),
        productCode: input.productCode.trim(),
        movementType: 'opening',
        quantityDelta: openingStock,
        previousStock: 0,
        newStock: openingStock,
        referenceType: 'product',
        referenceId: id,
        referenceNumber: input.productCode.trim(),
        reason: 'Opening stock balance',
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'CREATE_PRODUCT',
      entityType: 'product',
      entityId: id,
      summary: `Created product ${input.productCode} - ${input.name} (Opening: ${openingStock})`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `products/${id}`);
  }
}

export async function updateProduct(
  productId: string,
  input: Omit<ProductInput, 'openingStock'>,
  actor: ActorContext
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'products', productId), {
      productCode: input.productCode.trim(),
      name: input.name.trim(),
      categoryId: input.categoryId,
      categoryName: input.categoryName.trim() || 'General',
      barcode: input.barcode.trim(),
      hsnCode: input.hsnCode.trim() || '0000',
      unit: input.unit.trim().toUpperCase() || 'PCS',
      purchasePrice: round2(Math.max(0, input.purchasePrice)),
      sellingPrice: round2(Math.max(0, input.sellingPrice)),
      gstRate: Math.min(28, Math.max(0, Number(input.gstRate) || 0)),
      taxInclusive: Boolean(input.taxInclusive),
      minStockLevel: round2(Math.max(0, input.minStockLevel)),
      active: input.active,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'UPDATE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      summary: `Updated product ${input.productCode} - ${input.name}`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

export async function deleteProduct(productId: string, name: string, actor: ActorContext): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', productId));
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'DELETE_PRODUCT',
      entityType: 'product',
      entityId: productId,
      summary: `Deleted product ${name}`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

export async function importProductsBatch(
  rows: ProductInput[],
  actor: ActorContext
): Promise<number> {
  let count = 0;
  // Process in chunks of 120 products (up to ~240 writes per batch)
  for (let i = 0; i < rows.length; i += 120) {
    const chunk = rows.slice(i, i + 120);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const id = makeId('prod');
      const opening = round2(Math.max(0, row.openingStock));
      batch.set(doc(db, 'products', id), {
        businessId: BUSINESS_ID,
        productCode: clipNonEmpty(row.productCode, 40, `JPT-${id.slice(-4)}`),
        name: clipNonEmpty(row.name, 200, 'Unnamed Product'),
        categoryId: clip(row.categoryId, 128),
        categoryName: clipNonEmpty(row.categoryName, 100, 'General'),
        barcode: clip(row.barcode, 64),
        hsnCode: clipNonEmpty(row.hsnCode, 16, '0000'),
        unit: clipNonEmpty(row.unit, 24, 'PCS').toUpperCase(),
        purchasePrice: round2(Math.max(0, Number(row.purchasePrice) || 0)),
        sellingPrice: round2(Math.max(0, Number(row.sellingPrice) || 0)),
        gstRate: Math.min(28, Math.max(0, Number(row.gstRate) || 0)),
        taxInclusive: Boolean(row.taxInclusive),
        openingStock: opening,
        purchasedQty: 0,
        soldQty: 0,
        salesReturnedQty: 0,
        purchaseReturnedQty: 0,
        adjustmentQty: 0,
        currentStock: opening,
        minStockLevel: round2(Math.max(0, Number(row.minStockLevel) || 0)),
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (opening > 0) {
        batch.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: id,
          productName: clipNonEmpty(row.name, 200, 'Unnamed Product'),
          productCode: clipNonEmpty(row.productCode, 40, `JPT-${id.slice(-4)}`),
          movementType: 'opening',
          quantityDelta: opening,
          previousStock: 0,
          newStock: opening,
          referenceType: 'import',
          referenceId: id,
          referenceNumber: clip(row.productCode, 80),
          reason: 'Excel/CSV import opening stock',
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }
      count++;
    }
    await batch.commit();
  }

  await setDoc(doc(db, 'audit_logs', makeId('audit')), {
    businessId: BUSINESS_ID,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'IMPORT_PRODUCTS',
    entityType: 'product',
    entityId: 'batch',
    summary: `Imported ${count} products via spreadsheet`,
    createdAt: serverTimestamp(),
  });
  return count;
}

// --- Product Variants & Standard 12-Product Catalog ---
export interface ProductVariantInput {
  id?: string;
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
  minStockLevel: number;
  active: boolean;
}

export async function saveProductVariant(
  input: ProductVariantInput,
  actor: ActorContext
): Promise<string> {
  const cleanSku = clipNonEmpty(input.sku, 64, '').toUpperCase();
  if (!cleanSku) throw new Error('SKU / Unique Product Code is required.');
  if (!input.productId) throw new Error('Please select a parent product.');
  if (!input.variantName.trim()) throw new Error('Variant name is required.');

  const id = input.id ? sanitizeDocId(input.id) : makeId('var');

  try {
    // Check SKU uniqueness across this business
    const dupSnap = await getDocs(
      query(
        collection(db, 'product_variants'),
        where('businessId', '==', BUSINESS_ID),
        where('sku', '==', cleanSku),
        limit(5)
      )
    );
    const conflict = dupSnap.docs.find((d) => d.id !== id);
    if (conflict) {
      throw new Error(`SKU "${cleanSku}" is already used by another variant.`);
    }

    const purchasePrice = round2(Math.max(0, Number(input.purchasePrice) || 0));
    const sellingPrice = round2(Math.max(0, Number(input.sellingPrice) || 0));
    const minStockLevel = round2(Math.max(0, Number(input.minStockLevel) || 0));
    const sizeValue = round2(Math.max(0, Number(input.sizeValue) || 0));
    const weightInGrams = round2(Math.max(0, Number(input.weightInGrams) || 0));

    const batch = writeBatch(db);

    if (input.id) {
      batch.update(doc(db, 'product_variants', id), {
        productId: clipNonEmpty(input.productId, 128, ''),
        productName: clipNonEmpty(input.productName, 200, 'Product'),
        sku: cleanSku,
        variantName: clipNonEmpty(input.variantName, 100, 'Variant'),
        variantType: input.variantType,
        sizeValue,
        displayUnit: input.displayUnit,
        baseUnit: input.baseUnit,
        rateUnit: input.rateUnit,
        weightInGrams,
        isLoose: Boolean(input.isLoose),
        priceLocked: Boolean(input.priceLocked),
        purchasePrice,
        sellingPrice,
        minStockLevel,
        active: Boolean(input.active),
        updatedAt: serverTimestamp(),
      });
    } else {
      const openingStock = round2(Math.max(0, Number(input.openingStock) || 0));
      batch.set(doc(db, 'product_variants', id), {
        businessId: BUSINESS_ID,
        productId: clipNonEmpty(input.productId, 128, ''),
        productName: clipNonEmpty(input.productName, 200, 'Product'),
        sku: cleanSku,
        variantName: clipNonEmpty(input.variantName, 100, 'Variant'),
        variantType: input.variantType,
        sizeValue,
        displayUnit: input.displayUnit,
        baseUnit: input.baseUnit,
        rateUnit: input.rateUnit,
        weightInGrams,
        isLoose: Boolean(input.isLoose),
        priceLocked: Boolean(input.priceLocked),
        purchasePrice,
        sellingPrice,
        openingStock,
        purchasedQty: 0,
        soldQty: 0,
        salesReturnedQty: 0,
        purchaseReturnedQty: 0,
        adjustmentQty: 0,
        currentStock: openingStock,
        minStockLevel,
        active: Boolean(input.active),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (openingStock > 0) {
        batch.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: input.productId,
          productName: clipNonEmpty(`${input.productName} - ${input.variantName}`, 200, 'Variant'),
          productCode: clipNonEmpty(cleanSku, 40, 'VAR'),
          variantId: id,
          variantName: clipNonEmpty(input.variantName, 100, 'Variant'),
          unit: input.baseUnit,
          movementType: 'opening',
          quantityDelta: openingStock,
          previousStock: 0,
          newStock: openingStock,
          referenceType: 'variant',
          referenceId: id,
          referenceNumber: clip(cleanSku, 80),
          reason: `Opening stock (${input.variantName})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }
    }

    if (actor.role === 'admin') {
      batch.update(doc(db, 'products', input.productId), {
        hasVariants: true,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: clipNonEmpty(actor.email, 150, 'unknown'),
      actorRole: clipNonEmpty(actor.role, 24, 'admin'),
      action: input.id ? 'UPDATE_VARIANT' : 'CREATE_VARIANT',
      entityType: 'product_variant',
      entityId: id,
      summary: clipNonEmpty(
        `${input.id ? 'Updated' : 'Created'} variant ${input.productName} — ${input.variantName} (${cleanSku})`,
        400,
        'Saved variant'
      ),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return id;
  } catch (error) {
    if (error instanceof Error && (error.message.includes('SKU') || error.message.includes('required') || error.message.includes('select'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `product_variants/${id}`);
  }
}

export async function deleteProductVariant(
  variantId: string,
  label: string,
  actor: ActorContext
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'product_variants', variantId));
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: clipNonEmpty(actor.email, 150, 'unknown'),
      actorRole: clipNonEmpty(actor.role, 24, 'admin'),
      action: 'DELETE_VARIANT',
      entityType: 'product_variant',
      entityId: variantId,
      summary: clipNonEmpty(`Deleted variant ${label}`, 400, 'Deleted variant'),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `product_variants/${variantId}`);
  }
}

/**
 * Idempotently seeds the 12 required products and their exact variants using deterministic IDs.
 * Never creates duplicates and never overwrites existing prices or stock balances.
 */
export async function seedStandardVariantCatalog(
  actor: ActorContext
): Promise<{ productsAdded: number; variantsAdded: number; skipped: number }> {
  let productsAdded = 0;
  let variantsAdded = 0;
  let skipped = 0;

  try {
    const existingProdsSnap = await getDocs(
      query(collection(db, 'products'), where('businessId', '==', BUSINESS_ID), limit(500))
    );
    const existingVarsSnap = await getDocs(
      query(collection(db, 'product_variants'), where('businessId', '==', BUSINESS_ID), limit(500))
    );
    const existingCatsSnap = await getDocs(
      query(collection(db, 'categories'), where('businessId', '==', BUSINESS_ID), limit(100))
    );

    const existingProdIds = new Set(existingProdsSnap.docs.map((d) => d.id));
    const existingProdNames = new Map<string, string>();
    existingProdsSnap.docs.forEach((d) => {
      const name = String(d.data().name || '').trim().toLowerCase();
      if (name) existingProdNames.set(name, d.id);
    });
    const existingVarIds = new Set(existingVarsSnap.docs.map((d) => d.id));
    const existingSkus = new Set(
      existingVarsSnap.docs.map((d) => String(d.data().sku || '').trim().toUpperCase())
    );
    const existingCatNames = new Map<string, string>();
    existingCatsSnap.docs.forEach((d) => {
      existingCatNames.set(String(d.data().name || '').trim().toLowerCase(), d.id);
    });

    const batch = writeBatch(db);
    let writeCount = 0;

    // Seed needed categories
    const catNames = Array.from(new Set(STANDARD_SPICE_CATALOG.map((p) => p.categoryName)));
    for (const cName of catNames) {
      const key = cName.toLowerCase();
      if (!existingCatNames.has(key)) {
        const catId = sanitizeDocId(`cat_${key.replace(/[^a-z0-9]+/g, '_')}`);
        batch.set(doc(db, 'categories', catId), {
          businessId: BUSINESS_ID,
          name: cName,
          description: `${cName} master category`,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        existingCatNames.set(key, catId);
        writeCount++;
      }
    }

    for (const p of STANDARD_SPICE_CATALOG) {
      const existingByName = existingProdNames.get(p.name.toLowerCase());
      const resolvedProdId = existingProdIds.has(p.id) ? p.id : existingByName || p.id;
      const catId = existingCatNames.get(p.categoryName.toLowerCase()) || '';

      if (!existingProdIds.has(resolvedProdId) && !existingByName) {
        batch.set(doc(db, 'products', resolvedProdId), {
          businessId: BUSINESS_ID,
          productCode: p.productCode,
          name: p.name,
          categoryId: catId,
          categoryName: p.categoryName,
          barcode: '',
          hsnCode: p.hsnCode,
          unit: p.unit,
          purchasePrice: 0,
          sellingPrice: 0,
          gstRate: p.gstRate,
          taxInclusive: false,
          openingStock: 0,
          purchasedQty: 0,
          soldQty: 0,
          salesReturnedQty: 0,
          purchaseReturnedQty: 0,
          adjustmentQty: 0,
          currentStock: 0,
          minStockLevel: 0,
          active: true,
          hasVariants: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        existingProdIds.add(resolvedProdId);
        productsAdded++;
        writeCount++;
      }

      for (const v of p.variants) {
        if (existingVarIds.has(v.id) || existingSkus.has(v.sku.toUpperCase())) {
          skipped++;
          continue;
        }
        batch.set(doc(db, 'product_variants', v.id), {
          businessId: BUSINESS_ID,
          productId: resolvedProdId,
          productName: p.name,
          sku: v.sku,
          variantName: v.variantName,
          variantType: v.variantType,
          sizeValue: v.sizeValue,
          displayUnit: v.displayUnit,
          baseUnit: v.baseUnit,
          rateUnit: v.rateUnit,
          weightInGrams: v.weightInGrams,
          isLoose: v.isLoose,
          priceLocked: v.priceLocked,
          purchasePrice: 0,
          sellingPrice: v.sellingPrice,
          openingStock: 0,
          purchasedQty: 0,
          soldQty: 0,
          salesReturnedQty: 0,
          purchaseReturnedQty: 0,
          adjustmentQty: 0,
          currentStock: 0,
          minStockLevel: 0,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        existingVarIds.add(v.id);
        existingSkus.add(v.sku.toUpperCase());
        variantsAdded++;
        writeCount++;
      }
    }

    if (writeCount > 0) {
      batch.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: clipNonEmpty(actor.email, 150, 'unknown'),
        actorRole: clipNonEmpty(actor.role, 24, 'admin'),
        action: 'SEED_STANDARD_CATALOG',
        entityType: 'product_variant',
        entityId: 'standard_12',
        summary: clipNonEmpty(
          `Loaded standard catalog: ${productsAdded} products, ${variantsAdded} variants (${skipped} already present)`,
          400,
          'Loaded standard catalog'
        ),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    }

    return { productsAdded, variantsAdded, skipped };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'product_variants');
  }
}

// --- Customers & Suppliers ---
export async function saveCustomer(
  input: {
    id?: string;
    name: string;
    phone: string;
    email: string;
    address: string;
    gstin: string;
    state: string;
    stateCode: string;
    customerType: 'registered' | 'unregistered';
    active: boolean;
  },
  actor: ActorContext
): Promise<string> {
  const id = input.id || makeId('cust');
  try {
    if (input.id) {
      await updateDoc(doc(db, 'customers', id), {
        name: input.name.trim(),
        phone: input.phone.trim(),
        email: input.email.trim(),
        address: input.address.trim(),
        gstin: input.gstin.trim().toUpperCase(),
        state: input.state,
        stateCode: input.stateCode,
        customerType: input.customerType,
        active: input.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'customers', id), {
        businessId: BUSINESS_ID,
        name: input.name.trim(),
        phone: input.phone.trim(),
        email: input.email.trim(),
        address: input.address.trim(),
        gstin: input.gstin.trim().toUpperCase(),
        state: input.state,
        stateCode: input.stateCode,
        customerType: input.customerType,
        totalPurchases: 0,
        pendingBalance: 0,
        active: input.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: input.id ? 'UPDATE_CUSTOMER' : 'CREATE_CUSTOMER',
      entityType: 'customer',
      entityId: id,
      summary: `${input.id ? 'Updated' : 'Created'} customer "${input.name.trim()}"`,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `customers/${id}`);
  }
}

export async function saveSupplier(
  input: {
    id?: string;
    name: string;
    contactNumber: string;
    email: string;
    address: string;
    gstin: string;
    state: string;
    stateCode: string;
    active: boolean;
  },
  actor: ActorContext
): Promise<string> {
  const id = input.id || makeId('sup');
  try {
    if (input.id) {
      await updateDoc(doc(db, 'suppliers', id), {
        name: input.name.trim(),
        contactNumber: input.contactNumber.trim(),
        email: input.email.trim(),
        address: input.address.trim(),
        gstin: input.gstin.trim().toUpperCase(),
        state: input.state,
        stateCode: input.stateCode,
        active: input.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'suppliers', id), {
        businessId: BUSINESS_ID,
        name: input.name.trim(),
        contactNumber: input.contactNumber.trim(),
        email: input.email.trim(),
        address: input.address.trim(),
        gstin: input.gstin.trim().toUpperCase(),
        state: input.state,
        stateCode: input.stateCode,
        totalPurchases: 0,
        outstandingBalance: 0,
        active: input.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: input.id ? 'UPDATE_SUPPLIER' : 'CREATE_SUPPLIER',
      entityType: 'supplier',
      entityId: id,
      summary: `${input.id ? 'Updated' : 'Created'} supplier "${input.name.trim()}"`,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `suppliers/${id}`);
  }
}

// --- Atomic Purchase Transaction ---
export interface PurchaseLineDraft {
  productId: string;
  variantId?: string;
  billingUnit?: VariantDisplayUnit;
  quantity: number;
  rate: number;
  discountPercent: number;
  gstRate: number;
}

export async function recordPurchaseTransaction(
  input: {
    supplierId: string;
    supplierInvoiceNo: string;
    purchaseDate: string;
    supplyType: SupplyType;
    paidAmount: number;
    paymentMethod: SettlementMethod;
    notes: string;
    items: PurchaseLineDraft[];
  },
  actor: ActorContext
): Promise<string> {
  if (input.items.length === 0) {
    throw new Error('At least one product line item is required for a purchase.');
  }

  const purchaseId = makeId('pur');
  const bizRef = doc(db, 'businesses', BUSINESS_ID);
  const supRef = doc(db, 'suppliers', input.supplierId);

  try {
    await runTransaction(db, async (tx) => {
      // 1. Reads before writes
      const bizSnap = await tx.get(bizRef);
      if (!bizSnap.exists()) throw new Error('Business settings not initialized.');
      const biz = bizSnap.data() as BusinessConfig;

      const supSnap = await tx.get(supRef);
      if (!supSnap.exists()) throw new Error('Selected supplier not found.');
      const supplier = supSnap.data() as SupplierRecord;

      const purchaseNumber = `PUR/${biz.financialYear}/${String(biz.nextPurchaseNumber).padStart(4, '0')}`;
      const lockId = sanitizeDocId(`purchase_${purchaseNumber}`);
      const lockRef = doc(db, 'invoice_locks', lockId);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        throw new Error(`Duplicate purchase number "${purchaseNumber}". Please retry.`);
      }

      const uniqueProductIds = Array.from(new Set(input.items.map((i) => i.productId)));
      const productSnaps = await Promise.all(
        uniqueProductIds.map((pid) => tx.get(doc(db, 'products', pid)))
      );
      const productMap = new Map<string, ProductRecord>();
      for (const snap of productSnaps) {
        if (!snap.exists()) {
          throw new Error(`Product ${snap.id} does not exist.`);
        }
        productMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<ProductRecord, 'id'>) });
      }

      const uniqueVariantIds = Array.from(
        new Set(input.items.map((i) => i.variantId).filter((v): v is string => Boolean(v)))
      );
      const variantSnaps = await Promise.all(
        uniqueVariantIds.map((vid) => tx.get(doc(db, 'product_variants', vid)))
      );
      const variantMap = new Map<string, ProductVariantRecord>();
      for (const snap of variantSnaps) {
        if (!snap.exists()) {
          throw new Error(`Product variant ${snap.id} does not exist.`);
        }
        variantMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<ProductVariantRecord, 'id'>) });
      }

      // 2. Calculations
      const computedItems: PurchaseItemRecord[] = [];
      const lineCalcs = [];
      const qtyByProduct = new Map<string, number>();
      const qtyByVariant = new Map<string, number>();

      for (const line of input.items) {
        if (line.quantity <= 0) throw new Error('Quantity must be greater than zero.');
        const prod = productMap.get(line.productId)!;
        const variant = line.variantId ? variantMap.get(line.variantId) : undefined;
        const billingUnit = line.billingUnit || variant?.displayUnit;
        const resolved = variant
          ? resolveVariantQuantities({
              quantity: line.quantity,
              billingUnit: billingUnit || variant.displayUnit,
              baseUnit: variant.baseUnit,
              rateUnit: variant.rateUnit,
            })
          : { baseQty: round2(line.quantity), rateQty: round2(line.quantity) };

        const calc = calculateLineItemGst({
          quantity: resolved.rateQty,
          rate: line.rate,
          discountPercent: line.discountPercent,
          gstRate: line.gstRate,
          taxInclusive: false,
          supplyType: input.supplyType,
        });
        lineCalcs.push(calc);
        const itemDoc: PurchaseItemRecord = {
          businessId: BUSINESS_ID,
          purchaseId,
          productId: prod.id,
          productName: prod.name,
          hsnCode: prod.hsnCode,
          unit: variant ? (billingUnit || variant.displayUnit) : prod.unit,
          quantity: round2(line.quantity),
          rate: round2(line.rate),
          discountPercent: round2(line.discountPercent),
          discountAmount: calc.discountAmount,
          taxableValue: calc.taxableValue,
          gstRate: round2(line.gstRate),
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          totalAmount: calc.totalAmount,
        };
        if (variant) {
          itemDoc.variantId = variant.id;
          itemDoc.variantName = variant.variantName;
          itemDoc.sku = variant.sku;
          itemDoc.baseUnit = variant.baseUnit;
          itemDoc.billingUnit = billingUnit || variant.displayUnit;
          itemDoc.baseQty = resolved.baseQty;
          qtyByVariant.set(variant.id, round2((qtyByVariant.get(variant.id) || 0) + resolved.baseQty));
        } else {
          qtyByProduct.set(prod.id, round2((qtyByProduct.get(prod.id) || 0) + resolved.baseQty));
        }
        computedItems.push(itemDoc);
      }

      const totals = calculateInvoiceTotals(lineCalcs);
      const paidAmount = round2(Math.min(totals.grandTotal, Math.max(0, input.paidAmount)));
      const balanceDue = round2(Math.max(0, totals.grandTotal - paidAmount));
      const paymentStatus: PaymentStatus =
        balanceDue <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';

      // 3. Writes
      tx.set(lockRef, {
        businessId: BUSINESS_ID,
        documentType: 'purchase',
        documentNumber: purchaseNumber,
        referenceId: purchaseId,
        createdAt: serverTimestamp(),
      });

      tx.update(bizRef, {
        nextPurchaseNumber: biz.nextPurchaseNumber + 1,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'purchases', purchaseId), {
        businessId: BUSINESS_ID,
        purchaseNumber,
        supplierId: input.supplierId,
        supplierName: supplier.name,
        supplierGstin: supplier.gstin || '',
        supplierState: supplier.state,
        supplierStateCode: supplier.stateCode,
        supplierInvoiceNo: input.supplierInvoiceNo.trim(),
        purchaseDate: input.purchaseDate,
        supplyType: input.supplyType,
        itemCount: computedItems.length,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxableValue: totals.taxableValue,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        paidAmount,
        balanceDue,
        paymentStatus,
        status: 'active',
        notes: input.notes.trim(),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (let idx = 0; idx < computedItems.length; idx++) {
        tx.set(doc(db, 'purchases', purchaseId, 'items', `item_${idx + 1}`), computedItems[idx]);
      }

      for (const [pid, addQty] of qtyByProduct.entries()) {
        const prod = productMap.get(pid)!;
        const prevStock = prod.currentStock;
        const newStock = round2(prevStock + addQty);
        tx.update(doc(db, 'products', pid), {
          purchasedQty: round2((prod.purchasedQty || 0) + addQty),
          currentStock: newStock,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: pid,
          productName: prod.name,
          productCode: prod.productCode,
          movementType: 'purchase',
          quantityDelta: addQty,
          previousStock: prevStock,
          newStock,
          referenceType: 'purchase',
          referenceId: purchaseId,
          referenceNumber: purchaseNumber,
          reason: `Purchase from ${supplier.name} (Bill ${input.supplierInvoiceNo.trim()})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const [vid, addQty] of qtyByVariant.entries()) {
        const variant = variantMap.get(vid)!;
        const prevStock = variant.currentStock;
        const newStock = round2(prevStock + addQty);
        tx.update(doc(db, 'product_variants', vid), {
          purchasedQty: round2((variant.purchasedQty || 0) + addQty),
          currentStock: newStock,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: variant.productId,
          productName: clipNonEmpty(`${variant.productName} - ${variant.variantName}`, 200, variant.productName),
          productCode: clipNonEmpty(variant.sku, 40, 'VAR'),
          variantId: variant.id,
          variantName: clipNonEmpty(variant.variantName, 100, 'Variant'),
          unit: variant.baseUnit,
          movementType: 'purchase',
          quantityDelta: addQty,
          previousStock: prevStock,
          newStock,
          referenceType: 'purchase',
          referenceId: purchaseId,
          referenceNumber: purchaseNumber,
          reason: `Purchase from ${supplier.name} (Bill ${input.supplierInvoiceNo.trim()})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.update(supRef, {
        totalPurchases: round2((supplier.totalPurchases || 0) + totals.grandTotal),
        outstandingBalance: round2((supplier.outstandingBalance || 0) + balanceDue),
        updatedAt: serverTimestamp(),
      });

      if (paidAmount > 0) {
        tx.set(doc(db, 'payments', makeId('pay')), {
          businessId: BUSINESS_ID,
          partyType: 'supplier',
          partyId: input.supplierId,
          partyName: supplier.name,
          referenceType: 'purchase',
          referenceId: purchaseId,
          referenceNumber: purchaseNumber,
          amount: paidAmount,
          paymentMethod: input.paymentMethod,
          paymentDate: input.purchaseDate,
          notes: `Payment during purchase ${purchaseNumber}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'CREATE_PURCHASE',
        entityType: 'purchase',
        entityId: purchaseId,
        summary: `Recorded purchase ${purchaseNumber} (${supplier.name}) Total ₹${totals.grandTotal}`,
        createdAt: serverTimestamp(),
      });
    });

    return purchaseId;
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `purchases/${purchaseId}`);
  }
}

// --- Atomic Sale & GST Tax Invoice Transaction ---
export interface SaleLineDraft {
  productId: string;
  variantId?: string;
  billingUnit?: VariantDisplayUnit;
  quantity: number;
  rate: number;
  discountPercent: number;
  gstRate: number;
}

export async function recordSaleTransaction(
  input: {
    customInvoiceNumber?: string;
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
    paymentMethod: PaymentMethod;
    paidAmount: number;
    adminOverrideUsed: boolean;
    items: SaleLineDraft[];
  },
  actor: ActorContext
): Promise<{ saleId: string; invoiceNumber: string }> {
  if (input.items.length === 0) {
    throw new Error('At least one product is required to generate an invoice.');
  }
  if (input.adminOverrideUsed && actor.role !== 'admin') {
    throw new Error('Only administrators can approve negative-stock sales overrides.');
  }

  const saleId = makeId('sale');
  const bizRef = doc(db, 'businesses', BUSINESS_ID);
  let createdInvoiceNumber = '';

  try {
    await runTransaction(db, async (tx) => {
      // 1. Reads before writes
      const bizSnap = await tx.get(bizRef);
      if (!bizSnap.exists()) throw new Error('Business settings not initialized.');
      const biz = bizSnap.data() as BusinessConfig;

      const usingCustomNo = Boolean(input.customInvoiceNumber && input.customInvoiceNumber.trim());
      createdInvoiceNumber = usingCustomNo
        ? input.customInvoiceNumber!.trim()
        : formatInvoiceSeq(biz.invoiceSeriesPrefix, biz.nextInvoiceNumber);

      const lockId = sanitizeDocId(`sale_${createdInvoiceNumber}`);
      const lockRef = doc(db, 'invoice_locks', lockId);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        throw new Error(`Duplicate invoice number "${createdInvoiceNumber}" is not allowed.`);
      }

      const custRef = input.customerId ? doc(db, 'customers', input.customerId) : null;
      const custSnap = custRef ? await tx.get(custRef) : null;
      const customer = custSnap?.exists() ? (custSnap.data() as CustomerRecord) : null;

      const uniqueProductIds = Array.from(new Set(input.items.map((i) => i.productId)));
      const productSnaps = await Promise.all(
        uniqueProductIds.map((pid) => tx.get(doc(db, 'products', pid)))
      );
      const productMap = new Map<string, ProductRecord>();
      for (const snap of productSnaps) {
        if (!snap.exists()) {
          throw new Error(`Product ${snap.id} not found.`);
        }
        productMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<ProductRecord, 'id'>) });
      }

      const uniqueVariantIds = Array.from(
        new Set(input.items.map((i) => i.variantId).filter((v): v is string => Boolean(v)))
      );
      const variantSnaps = await Promise.all(
        uniqueVariantIds.map((vid) => tx.get(doc(db, 'product_variants', vid)))
      );
      const variantMap = new Map<string, ProductVariantRecord>();
      for (const snap of variantSnaps) {
        if (!snap.exists()) {
          throw new Error(`Product variant ${snap.id} not found.`);
        }
        variantMap.set(snap.id, { id: snap.id, ...(snap.data() as Omit<ProductVariantRecord, 'id'>) });
      }

      // 2. Validate stock & compute GST lines
      const qtyByProduct = new Map<string, number>();
      const qtyByVariant = new Map<string, number>();
      const computedItems: SaleItemRecord[] = [];
      const lineCalcs = [];
      let costTotal = 0;

      for (const line of input.items) {
        if (line.quantity <= 0) {
          throw new Error('Item quantity must be greater than zero.');
        }
        const prod = productMap.get(line.productId)!;
        if (!prod.active) {
          throw new Error(`Product "${prod.name}" is inactive and cannot be billed.`);
        }
        const variant = line.variantId ? variantMap.get(line.variantId) : undefined;
        if (variant && !variant.active) {
          throw new Error(`Variant "${prod.name} - ${variant.variantName}" is inactive and cannot be billed.`);
        }

        const billingUnit = line.billingUnit || variant?.displayUnit;
        const resolved = variant
          ? resolveVariantQuantities({
              quantity: line.quantity,
              billingUnit: billingUnit || variant.displayUnit,
              baseUnit: variant.baseUnit,
              rateUnit: variant.rateUnit,
            })
          : { baseQty: round2(line.quantity), rateQty: round2(line.quantity) };

        if (variant) {
          const prevAgg = qtyByVariant.get(variant.id) || 0;
          const totalReq = round2(prevAgg + resolved.baseQty);
          if (totalReq > variant.currentStock && !(input.adminOverrideUsed && actor.role === 'admin')) {
            throw new Error(
              `Insufficient stock for "${prod.name} (${variant.variantName})". Available: ${variant.currentStock} ${variant.baseUnit}, Requested: ${totalReq} ${variant.baseUnit}.`
            );
          }
          qtyByVariant.set(variant.id, totalReq);
        } else {
          const prevAggQty = qtyByProduct.get(prod.id) || 0;
          const totalRequestedForProd = round2(prevAggQty + resolved.baseQty);
          if (totalRequestedForProd > prod.currentStock && !(input.adminOverrideUsed && actor.role === 'admin')) {
            throw new Error(
              `Insufficient stock for "${prod.name}". Available: ${prod.currentStock} ${prod.unit}, Requested: ${totalRequestedForProd} ${prod.unit}.`
            );
          }
          qtyByProduct.set(prod.id, totalRequestedForProd);
        }

        // Enforce fixed selling price for locked variants (e.g. Camphor ₹5 Packet) for non-admins
        const effectiveRate =
          variant && variant.priceLocked && actor.role !== 'admin'
            ? variant.sellingPrice
            : line.rate;

        const calc = calculateLineItemGst({
          quantity: resolved.rateQty,
          rate: effectiveRate,
          discountPercent: line.discountPercent,
          gstRate: line.gstRate,
          taxInclusive: input.pricingMode === 'inclusive',
          supplyType: input.supplyType,
        });
        lineCalcs.push(calc);
        const unitCost = variant ? variant.purchasePrice : prod.purchasePrice;
        costTotal = round2(costTotal + round2(unitCost * resolved.rateQty));

        const saleItemDoc: SaleItemRecord = {
          businessId: BUSINESS_ID,
          saleId,
          productId: prod.id,
          productName: variant ? `${prod.name} (${variant.variantName})` : prod.name,
          hsnCode: prod.hsnCode,
          unit: variant ? (billingUnit || variant.displayUnit) : prod.unit,
          quantity: round2(line.quantity),
          rate: round2(effectiveRate),
          purchaseCost: round2(unitCost),
          discountPercent: round2(line.discountPercent),
          discountAmount: calc.discountAmount,
          taxableValue: calc.taxableValue,
          gstRate: round2(line.gstRate),
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          totalAmount: calc.totalAmount,
        };
        if (variant) {
          saleItemDoc.variantId = variant.id;
          saleItemDoc.variantName = variant.variantName;
          saleItemDoc.sku = variant.sku;
          saleItemDoc.baseUnit = variant.baseUnit;
          saleItemDoc.billingUnit = billingUnit || variant.displayUnit;
          saleItemDoc.baseQty = resolved.baseQty;
        }
        computedItems.push(saleItemDoc);
      }

      const totals = calculateInvoiceTotals(lineCalcs);
      const effectivePaid = round2(Math.min(totals.grandTotal, Math.max(0, input.paidAmount)));
      const balanceDue = round2(Math.max(0, totals.grandTotal - effectivePaid));
      const paymentStatus: PaymentStatus =
        balanceDue <= 0 ? 'paid' : effectivePaid > 0 ? 'partial' : 'unpaid';

      // 3. Writes
      tx.set(lockRef, {
        businessId: BUSINESS_ID,
        documentType: 'sale',
        documentNumber: createdInvoiceNumber,
        referenceId: saleId,
        createdAt: serverTimestamp(),
      });

      if (!usingCustomNo) {
        tx.update(bizRef, {
          nextInvoiceNumber: biz.nextInvoiceNumber + 1,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'sales', saleId), {
        businessId: BUSINESS_ID,
        invoiceNumber: createdInvoiceNumber,
        invoiceDate: input.invoiceDate,
        customerId: input.customerId || '',
        customerName: input.customerName.trim() || 'Walk-in Customer',
        customerPhone: input.customerPhone.trim(),
        customerAddress: input.customerAddress.trim(),
        customerGstin: input.customerGstin.trim().toUpperCase(),
        placeOfSupplyState: input.placeOfSupplyState,
        placeOfSupplyCode: input.placeOfSupplyCode,
        supplyType: input.supplyType,
        pricingMode: input.pricingMode,
        itemCount: computedItems.length,
        subtotal: totals.subtotal,
        discountTotal: totals.discountTotal,
        taxableValue: totals.taxableValue,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        roundOff: totals.roundOff,
        grandTotal: totals.grandTotal,
        costTotal,
        amountInWords: amountInWordsINR(totals.grandTotal),
        paidAmount: effectivePaid,
        balanceDue,
        paymentMethod: input.paymentMethod,
        paymentStatus,
        status: 'finalized',
        cancellationReason: '',
        adminOverrideUsed: Boolean(input.adminOverrideUsed),
        printCount: 0,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (let idx = 0; idx < computedItems.length; idx++) {
        tx.set(doc(db, 'sales', saleId, 'items', `item_${idx + 1}`), computedItems[idx]);
      }

      for (const [pid, qtyOut] of qtyByProduct.entries()) {
        const prod = productMap.get(pid)!;
        const prevStock = prod.currentStock;
        const newStock = round2(prevStock - qtyOut);
        tx.update(doc(db, 'products', pid), {
          soldQty: round2((prod.soldQty || 0) + qtyOut),
          currentStock: newStock,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: pid,
          productName: prod.name,
          productCode: prod.productCode,
          movementType: 'sale',
          quantityDelta: -qtyOut,
          previousStock: prevStock,
          newStock,
          referenceType: 'sale',
          referenceId: saleId,
          referenceNumber: createdInvoiceNumber,
          reason: `Tax Invoice ${createdInvoiceNumber}${input.adminOverrideUsed ? ' (Admin Override)' : ''}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const [vid, qtyOut] of qtyByVariant.entries()) {
        const variant = variantMap.get(vid)!;
        const prevStock = variant.currentStock;
        const newStock = round2(prevStock - qtyOut);
        tx.update(doc(db, 'product_variants', vid), {
          soldQty: round2((variant.soldQty || 0) + qtyOut),
          currentStock: newStock,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: variant.productId,
          productName: clipNonEmpty(`${variant.productName} - ${variant.variantName}`, 200, variant.productName),
          productCode: clipNonEmpty(variant.sku, 40, 'VAR'),
          variantId: variant.id,
          variantName: clipNonEmpty(variant.variantName, 100, 'Variant'),
          unit: variant.baseUnit,
          movementType: 'sale',
          quantityDelta: -qtyOut,
          previousStock: prevStock,
          newStock,
          referenceType: 'sale',
          referenceId: saleId,
          referenceNumber: createdInvoiceNumber,
          reason: `Tax Invoice ${createdInvoiceNumber}${input.adminOverrideUsed ? ' (Admin Override)' : ''}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      if (custRef && customer) {
        tx.update(custRef, {
          totalPurchases: round2((customer.totalPurchases || 0) + totals.grandTotal),
          pendingBalance: round2((customer.pendingBalance || 0) + balanceDue),
          updatedAt: serverTimestamp(),
        });
      }

      if (effectivePaid > 0) {
        const payMethod: SettlementMethod =
          input.paymentMethod === 'credit' ? 'cash' : input.paymentMethod;
        tx.set(doc(db, 'payments', makeId('pay')), {
          businessId: BUSINESS_ID,
          partyType: 'customer',
          partyId: input.customerId || 'walk_in',
          partyName: input.customerName.trim() || 'Walk-in Customer',
          referenceType: 'sale',
          referenceId: saleId,
          referenceNumber: createdInvoiceNumber,
          amount: effectivePaid,
          paymentMethod: payMethod,
          paymentDate: input.invoiceDate,
          notes: `Payment on invoice ${createdInvoiceNumber}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'CREATE_SALE_INVOICE',
        entityType: 'sale',
        entityId: saleId,
        summary: `Issued ${input.supplyType.toUpperCase()} invoice ${createdInvoiceNumber} for ${input.customerName} (₹${totals.grandTotal})`,
        createdAt: serverTimestamp(),
      });
    });

    return { saleId, invoiceNumber: createdInvoiceNumber };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Insufficient stock') ||
        error.message.includes('Duplicate invoice') ||
        error.message.includes('Only administrators') ||
        error.message.includes('inactive'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `sales/${saleId}`);
  }
}

export async function getSaleItems(saleId: string): Promise<SaleItemRecord[]> {
  try {
    const q = query(
      collection(db, 'sales', saleId, 'items'),
      where('businessId', '==', BUSINESS_ID)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SaleItemRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `sales/${saleId}/items`);
  }
}

export async function getPurchaseItems(purchaseId: string): Promise<PurchaseItemRecord[]> {
  try {
    const q = query(
      collection(db, 'purchases', purchaseId, 'items'),
      where('businessId', '==', BUSINESS_ID)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PurchaseItemRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `purchases/${purchaseId}/items`);
  }
}

export async function incrementPrintCount(saleId: string, currentCount: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'sales', saleId), {
      printCount: (currentCount || 0) + 1,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `sales/${saleId}`);
  }
}

export async function cancelSaleInvoiceTransaction(
  saleId: string,
  reason: string,
  actor: ActorContext
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new Error('Only administrators can cancel finalized GST invoices.');
  }
  const itemsSnap = await getDocs(
    query(collection(db, 'sales', saleId, 'items'), where('businessId', '==', BUSINESS_ID))
  );
  const items = itemsSnap.docs.map((d) => d.data() as SaleItemRecord);

  try {
    await runTransaction(db, async (tx) => {
      const saleRef = doc(db, 'sales', saleId);
      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) throw new Error('Invoice not found.');
      const sale = saleSnap.data() as SaleRecord;
      if (sale.status === 'cancelled') throw new Error('Invoice is already cancelled.');

      const custRef = sale.customerId ? doc(db, 'customers', sale.customerId) : null;
      const custSnap = custRef ? await tx.get(custRef) : null;
      const customer = custSnap?.exists() ? (custSnap.data() as CustomerRecord) : null;

      const uniquePids = Array.from(new Set(items.filter((i) => !i.variantId).map((i) => i.productId)));
      const prodSnaps = await Promise.all(uniquePids.map((pid) => tx.get(doc(db, 'products', pid))));
      const prodMap = new Map<string, ProductRecord>();
      for (const s of prodSnaps) {
        if (s.exists()) {
          prodMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductRecord, 'id'>) });
        }
      }

      const uniqueVids = Array.from(
        new Set(items.map((i) => i.variantId).filter((v): v is string => Boolean(v)))
      );
      const varSnaps = await Promise.all(uniqueVids.map((vid) => tx.get(doc(db, 'product_variants', vid))));
      const varMap = new Map<string, ProductVariantRecord>();
      for (const s of varSnaps) {
        if (s.exists()) {
          varMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductVariantRecord, 'id'>) });
        }
      }

      const qtyRestoreByProd = new Map<string, number>();
      const qtyRestoreByVar = new Map<string, number>();
      for (const item of items) {
        if (item.variantId) {
          const qty = item.baseQty ?? item.quantity;
          qtyRestoreByVar.set(item.variantId, round2((qtyRestoreByVar.get(item.variantId) || 0) + qty));
        } else {
          qtyRestoreByProd.set(
            item.productId,
            round2((qtyRestoreByProd.get(item.productId) || 0) + item.quantity)
          );
        }
      }

      tx.update(saleRef, {
        status: 'cancelled',
        cancellationReason: reason.trim() || 'Cancelled by administrator',
        updatedAt: serverTimestamp(),
      });

      for (const [pid, qty] of qtyRestoreByProd.entries()) {
        const prod = prodMap.get(pid);
        if (!prod) continue;
        const prev = prod.currentStock;
        const next = round2(prev + qty);
        tx.update(doc(db, 'products', pid), {
          soldQty: round2(Math.max(0, (prod.soldQty || 0) - qty)),
          currentStock: next,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: pid,
          productName: prod.name,
          productCode: prod.productCode,
          movementType: 'sale_cancel',
          quantityDelta: qty,
          previousStock: prev,
          newStock: next,
          referenceType: 'sale_cancel',
          referenceId: saleId,
          referenceNumber: sale.invoiceNumber,
          reason: `Invoice ${sale.invoiceNumber} cancelled: ${reason.trim()}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const [vid, qty] of qtyRestoreByVar.entries()) {
        const variant = varMap.get(vid);
        if (!variant) continue;
        const prev = variant.currentStock;
        const next = round2(prev + qty);
        tx.update(doc(db, 'product_variants', vid), {
          soldQty: round2(Math.max(0, (variant.soldQty || 0) - qty)),
          currentStock: next,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: variant.productId,
          productName: clipNonEmpty(`${variant.productName} - ${variant.variantName}`, 200, variant.productName),
          productCode: clipNonEmpty(variant.sku, 40, 'VAR'),
          variantId: variant.id,
          variantName: clipNonEmpty(variant.variantName, 100, 'Variant'),
          unit: variant.baseUnit,
          movementType: 'sale_cancel',
          quantityDelta: qty,
          previousStock: prev,
          newStock: next,
          referenceType: 'sale_cancel',
          referenceId: saleId,
          referenceNumber: sale.invoiceNumber,
          reason: `Invoice ${sale.invoiceNumber} cancelled: ${reason.trim()}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      if (custRef && customer) {
        tx.update(custRef, {
          totalPurchases: round2(Math.max(0, (customer.totalPurchases || 0) - sale.grandTotal)),
          pendingBalance: round2(Math.max(0, (customer.pendingBalance || 0) - sale.balanceDue)),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'CANCEL_INVOICE',
        entityType: 'sale',
        entityId: saleId,
        summary: `Cancelled invoice ${sale.invoiceNumber}: ${reason.trim()}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `sales/${saleId}`);
  }
}

// --- Sales Returns & Credit Notes ---
export async function recordSalesReturnTransaction(
  input: {
    saleId: string;
    returnDate: string;
    reason: string;
    items: {
      productId: string;
      productName: string;
      variantId?: string;
      variantName?: string;
      baseQty?: number;
      quantity: number;
      rate: number;
      gstRate: number;
    }[];
  },
  actor: ActorContext
): Promise<{ returnId: string; creditNoteNumber: string }> {
  const validItems = input.items.filter((i) => i.quantity > 0);
  if (validItems.length === 0) throw new Error('Enter at least one returned item quantity > 0.');

  const returnId = makeId('ret');
  const noteId = makeId('cn');
  const bizRef = doc(db, 'businesses', BUSINESS_ID);
  const saleRef = doc(db, 'sales', input.saleId);
  let noteNumber = '';

  try {
    await runTransaction(db, async (tx) => {
      const bizSnap = await tx.get(bizRef);
      if (!bizSnap.exists()) throw new Error('Business config missing.');
      const biz = bizSnap.data() as BusinessConfig;

      const saleSnap = await tx.get(saleRef);
      if (!saleSnap.exists()) throw new Error('Referenced invoice not found.');
      const sale = saleSnap.data() as SaleRecord;
      if (sale.status === 'cancelled') throw new Error('Cannot record a return on a cancelled invoice.');

      const returnNumber = `SR/${biz.financialYear}/${String(biz.nextReturnNumber).padStart(4, '0')}`;
      noteNumber = `CN/${biz.financialYear}/${String(biz.nextCreditNoteNumber).padStart(4, '0')}`;

      const retLockRef = doc(db, 'invoice_locks', sanitizeDocId(`return_${returnNumber}`));
      const cnLockRef = doc(db, 'invoice_locks', sanitizeDocId(`credit_note_${noteNumber}`));
      const [retLockSnap, cnLockSnap] = await Promise.all([tx.get(retLockRef), tx.get(cnLockRef)]);
      if (retLockSnap.exists() || cnLockSnap.exists()) {
        throw new Error('Sequence lock collision. Please retry.');
      }

      const custRef = sale.customerId ? doc(db, 'customers', sale.customerId) : null;
      const custSnap = custRef ? await tx.get(custRef) : null;
      const customer = custSnap?.exists() ? (custSnap.data() as CustomerRecord) : null;

      const uniquePids = Array.from(new Set(validItems.filter((i) => !i.variantId).map((i) => i.productId)));
      const prodSnaps = await Promise.all(uniquePids.map((pid) => tx.get(doc(db, 'products', pid))));
      const prodMap = new Map<string, ProductRecord>();
      for (const s of prodSnaps) {
        if (!s.exists()) throw new Error(`Product ${s.id} not found.`);
        prodMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductRecord, 'id'>) });
      }

      const uniqueVids = Array.from(
        new Set(validItems.map((i) => i.variantId).filter((v): v is string => Boolean(v)))
      );
      const varSnaps = await Promise.all(uniqueVids.map((vid) => tx.get(doc(db, 'product_variants', vid))));
      const varMap = new Map<string, ProductVariantRecord>();
      for (const s of varSnaps) {
        if (!s.exists()) throw new Error(`Variant ${s.id} not found.`);
        varMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductVariantRecord, 'id'>) });
      }

      const calcs = [];
      const retItems: ReturnItemRecord[] = [];
      const qtyByProd = new Map<string, number>();
      const qtyByVar = new Map<string, number>();

      for (const line of validItems) {
        const calc = calculateLineItemGst({
          quantity: line.quantity,
          rate: line.rate,
          discountPercent: 0,
          gstRate: line.gstRate,
          taxInclusive: sale.pricingMode === 'inclusive',
          supplyType: sale.supplyType,
        });
        calcs.push(calc);
        const rItem: ReturnItemRecord = {
          businessId: BUSINESS_ID,
          returnId,
          productId: line.productId,
          productName: line.productName,
          quantity: round2(line.quantity),
          rate: round2(line.rate),
          gstRate: round2(line.gstRate),
          taxableValue: calc.taxableValue,
          totalAmount: calc.totalAmount,
        };
        if (line.variantId) {
          const baseQty = round2(line.baseQty ?? line.quantity);
          rItem.variantId = line.variantId;
          rItem.variantName = clip(line.variantName, 100);
          rItem.baseQty = baseQty;
          qtyByVar.set(line.variantId, round2((qtyByVar.get(line.variantId) || 0) + baseQty));
        } else {
          qtyByProd.set(line.productId, round2((qtyByProd.get(line.productId) || 0) + line.quantity));
        }
        retItems.push(rItem);
      }

      const totals = calculateInvoiceTotals(calcs);

      tx.set(retLockRef, {
        businessId: BUSINESS_ID,
        documentType: 'return',
        documentNumber: returnNumber,
        referenceId: returnId,
        createdAt: serverTimestamp(),
      });
      tx.set(cnLockRef, {
        businessId: BUSINESS_ID,
        documentType: 'credit_note',
        documentNumber: noteNumber,
        referenceId: noteId,
        createdAt: serverTimestamp(),
      });

      tx.update(bizRef, {
        nextReturnNumber: biz.nextReturnNumber + 1,
        nextCreditNoteNumber: biz.nextCreditNoteNumber + 1,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'returns', returnId), {
        businessId: BUSINESS_ID,
        returnNumber,
        returnType: 'sales_return',
        referenceId: input.saleId,
        referenceNumber: sale.invoiceNumber,
        partyId: sale.customerId || '',
        partyName: sale.customerName,
        returnDate: input.returnDate,
        supplyType: sale.supplyType,
        taxableValue: totals.taxableValue,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        totalAmount: totals.grandTotal,
        reason: input.reason.trim() || 'Sales return',
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      for (let idx = 0; idx < retItems.length; idx++) {
        tx.set(doc(db, 'returns', returnId, 'items', `item_${idx + 1}`), retItems[idx]);
      }

      tx.set(doc(db, 'credit_notes', noteId), {
        businessId: BUSINESS_ID,
        noteNumber,
        noteDate: input.returnDate,
        saleId: input.saleId,
        invoiceNumber: sale.invoiceNumber,
        customerId: sale.customerId || '',
        customerName: sale.customerName,
        customerGstin: sale.customerGstin || '',
        placeOfSupplyCode: sale.placeOfSupplyCode,
        supplyType: sale.supplyType,
        taxableValue: totals.taxableValue,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        totalAmount: totals.grandTotal,
        reason: input.reason.trim() || `Sales return against ${sale.invoiceNumber}`,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      for (const [pid, qtyIn] of qtyByProd.entries()) {
        const prod = prodMap.get(pid)!;
        const prev = prod.currentStock;
        const next = round2(prev + qtyIn);
        tx.update(doc(db, 'products', pid), {
          salesReturnedQty: round2((prod.salesReturnedQty || 0) + qtyIn),
          currentStock: next,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: pid,
          productName: prod.name,
          productCode: prod.productCode,
          movementType: 'sales_return',
          quantityDelta: qtyIn,
          previousStock: prev,
          newStock: next,
          referenceType: 'sales_return',
          referenceId: returnId,
          referenceNumber: returnNumber,
          reason: `Sales Return ${returnNumber} / ${noteNumber} (${sale.invoiceNumber})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const [vid, qtyIn] of qtyByVar.entries()) {
        const variant = varMap.get(vid)!;
        const prev = variant.currentStock;
        const next = round2(prev + qtyIn);
        tx.update(doc(db, 'product_variants', vid), {
          salesReturnedQty: round2((variant.salesReturnedQty || 0) + qtyIn),
          currentStock: next,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: variant.productId,
          productName: clipNonEmpty(`${variant.productName} - ${variant.variantName}`, 200, variant.productName),
          productCode: clipNonEmpty(variant.sku, 40, 'VAR'),
          variantId: variant.id,
          variantName: clipNonEmpty(variant.variantName, 100, 'Variant'),
          unit: variant.baseUnit,
          movementType: 'sales_return',
          quantityDelta: qtyIn,
          previousStock: prev,
          newStock: next,
          referenceType: 'sales_return',
          referenceId: returnId,
          referenceNumber: returnNumber,
          reason: `Sales Return ${returnNumber} / ${noteNumber} (${sale.invoiceNumber})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      if (custRef && customer) {
        tx.update(custRef, {
          pendingBalance: round2((customer.pendingBalance || 0) - totals.grandTotal),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'SALES_RETURN_CREDIT_NOTE',
        entityType: 'credit_note',
        entityId: noteId,
        summary: `Issued Credit Note ${noteNumber} for ${sale.invoiceNumber} (₹${totals.grandTotal})`,
        createdAt: serverTimestamp(),
      });
    });

    return { returnId, creditNoteNumber: noteNumber };
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) throw error;
    handleFirestoreError(error, OperationType.CREATE, `returns/${returnId}`);
  }
}

// --- Purchase Returns & Debit Notes ---
export async function recordPurchaseReturnTransaction(
  input: {
    purchaseId: string;
    returnDate: string;
    reason: string;
    items: {
      productId: string;
      productName: string;
      variantId?: string;
      variantName?: string;
      baseQty?: number;
      quantity: number;
      rate: number;
      gstRate: number;
    }[];
  },
  actor: ActorContext
): Promise<{ returnId: string; debitNoteNumber: string }> {
  const validItems = input.items.filter((i) => i.quantity > 0);
  if (validItems.length === 0) throw new Error('Enter at least one return quantity > 0.');

  const returnId = makeId('pret');
  const noteId = makeId('dn');
  const bizRef = doc(db, 'businesses', BUSINESS_ID);
  const purRef = doc(db, 'purchases', input.purchaseId);
  let noteNumber = '';

  try {
    await runTransaction(db, async (tx) => {
      const bizSnap = await tx.get(bizRef);
      if (!bizSnap.exists()) throw new Error('Business config missing.');
      const biz = bizSnap.data() as BusinessConfig;

      const purSnap = await tx.get(purRef);
      if (!purSnap.exists()) throw new Error('Referenced purchase not found.');
      const purchase = purSnap.data() as PurchaseRecord;

      const returnNumber = `PR/${biz.financialYear}/${String(biz.nextReturnNumber).padStart(4, '0')}`;
      noteNumber = `DN/${biz.financialYear}/${String(biz.nextDebitNoteNumber).padStart(4, '0')}`;

      const retLockRef = doc(db, 'invoice_locks', sanitizeDocId(`return_${returnNumber}`));
      const dnLockRef = doc(db, 'invoice_locks', sanitizeDocId(`debit_note_${noteNumber}`));
      const [retLockSnap, dnLockSnap] = await Promise.all([tx.get(retLockRef), tx.get(dnLockRef)]);
      if (retLockSnap.exists() || dnLockSnap.exists()) {
        throw new Error('Sequence lock collision. Please retry.');
      }

      const supRef = doc(db, 'suppliers', purchase.supplierId);
      const supSnap = await tx.get(supRef);
      const supplier = supSnap.exists() ? (supSnap.data() as SupplierRecord) : null;

      const uniquePids = Array.from(new Set(validItems.filter((i) => !i.variantId).map((i) => i.productId)));
      const prodSnaps = await Promise.all(uniquePids.map((pid) => tx.get(doc(db, 'products', pid))));
      const prodMap = new Map<string, ProductRecord>();
      for (const s of prodSnaps) {
        if (!s.exists()) throw new Error(`Product ${s.id} not found.`);
        prodMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductRecord, 'id'>) });
      }

      const uniqueVids = Array.from(
        new Set(validItems.map((i) => i.variantId).filter((v): v is string => Boolean(v)))
      );
      const varSnaps = await Promise.all(uniqueVids.map((vid) => tx.get(doc(db, 'product_variants', vid))));
      const varMap = new Map<string, ProductVariantRecord>();
      for (const s of varSnaps) {
        if (!s.exists()) throw new Error(`Variant ${s.id} not found.`);
        varMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductVariantRecord, 'id'>) });
      }

      const calcs = [];
      const retItems: ReturnItemRecord[] = [];
      const qtyByProd = new Map<string, number>();
      const qtyByVar = new Map<string, number>();

      for (const line of validItems) {
        if (line.variantId) {
          const variant = varMap.get(line.variantId)!;
          const baseQty = round2(line.baseQty ?? line.quantity);
          const agg = round2((qtyByVar.get(line.variantId) || 0) + baseQty);
          if (agg > variant.currentStock) {
            throw new Error(
              `Cannot return ${agg} ${variant.baseUnit} of "${variant.productName} (${variant.variantName})". Available stock is ${variant.currentStock} ${variant.baseUnit}.`
            );
          }
          qtyByVar.set(line.variantId, agg);
        } else {
          const prod = prodMap.get(line.productId)!;
          const aggQty = round2((qtyByProd.get(line.productId) || 0) + line.quantity);
          if (aggQty > prod.currentStock) {
            throw new Error(`Cannot return ${aggQty} of "${prod.name}". Available stock is ${prod.currentStock}.`);
          }
          qtyByProd.set(line.productId, aggQty);
        }

        const calc = calculateLineItemGst({
          quantity: line.quantity,
          rate: line.rate,
          discountPercent: 0,
          gstRate: line.gstRate,
          taxInclusive: false,
          supplyType: purchase.supplyType,
        });
        calcs.push(calc);
        const rItem: ReturnItemRecord = {
          businessId: BUSINESS_ID,
          returnId,
          productId: line.productId,
          productName: line.productName,
          quantity: round2(line.quantity),
          rate: round2(line.rate),
          gstRate: round2(line.gstRate),
          taxableValue: calc.taxableValue,
          totalAmount: calc.totalAmount,
        };
        if (line.variantId) {
          rItem.variantId = line.variantId;
          rItem.variantName = clip(line.variantName, 100);
          rItem.baseQty = round2(line.baseQty ?? line.quantity);
        }
        retItems.push(rItem);
      }

      const totals = calculateInvoiceTotals(calcs);

      tx.set(retLockRef, {
        businessId: BUSINESS_ID,
        documentType: 'return',
        documentNumber: returnNumber,
        referenceId: returnId,
        createdAt: serverTimestamp(),
      });
      tx.set(dnLockRef, {
        businessId: BUSINESS_ID,
        documentType: 'debit_note',
        documentNumber: noteNumber,
        referenceId: noteId,
        createdAt: serverTimestamp(),
      });

      tx.update(bizRef, {
        nextReturnNumber: biz.nextReturnNumber + 1,
        nextDebitNoteNumber: biz.nextDebitNoteNumber + 1,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'returns', returnId), {
        businessId: BUSINESS_ID,
        returnNumber,
        returnType: 'purchase_return',
        referenceId: input.purchaseId,
        referenceNumber: purchase.purchaseNumber,
        partyId: purchase.supplierId,
        partyName: purchase.supplierName,
        returnDate: input.returnDate,
        supplyType: purchase.supplyType,
        taxableValue: totals.taxableValue,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        totalAmount: totals.grandTotal,
        reason: input.reason.trim() || 'Purchase return',
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      for (let idx = 0; idx < retItems.length; idx++) {
        tx.set(doc(db, 'returns', returnId, 'items', `item_${idx + 1}`), retItems[idx]);
      }

      tx.set(doc(db, 'debit_notes', noteId), {
        businessId: BUSINESS_ID,
        noteNumber,
        noteDate: input.returnDate,
        purchaseId: input.purchaseId,
        purchaseNumber: purchase.purchaseNumber,
        supplierId: purchase.supplierId,
        supplierName: purchase.supplierName,
        supplierGstin: purchase.supplierGstin || '',
        supplyType: purchase.supplyType,
        taxableValue: totals.taxableValue,
        cgstTotal: totals.cgstTotal,
        sgstTotal: totals.sgstTotal,
        igstTotal: totals.igstTotal,
        totalAmount: totals.grandTotal,
        reason: input.reason.trim() || `Purchase return against ${purchase.purchaseNumber}`,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      for (const [pid, qtyOut] of qtyByProd.entries()) {
        const prod = prodMap.get(pid)!;
        const prev = prod.currentStock;
        const next = round2(prev - qtyOut);
        tx.update(doc(db, 'products', pid), {
          purchaseReturnedQty: round2((prod.purchaseReturnedQty || 0) + qtyOut),
          currentStock: next,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: pid,
          productName: prod.name,
          productCode: prod.productCode,
          movementType: 'purchase_return',
          quantityDelta: -qtyOut,
          previousStock: prev,
          newStock: next,
          referenceType: 'purchase_return',
          referenceId: returnId,
          referenceNumber: returnNumber,
          reason: `Purchase Return ${returnNumber} / ${noteNumber}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      for (const [vid, qtyOut] of qtyByVar.entries()) {
        const variant = varMap.get(vid)!;
        const prev = variant.currentStock;
        const next = round2(prev - qtyOut);
        tx.update(doc(db, 'product_variants', vid), {
          purchaseReturnedQty: round2((variant.purchaseReturnedQty || 0) + qtyOut),
          currentStock: next,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: variant.productId,
          productName: clipNonEmpty(`${variant.productName} - ${variant.variantName}`, 200, variant.productName),
          productCode: clipNonEmpty(variant.sku, 40, 'VAR'),
          variantId: variant.id,
          variantName: clipNonEmpty(variant.variantName, 100, 'Variant'),
          unit: variant.baseUnit,
          movementType: 'purchase_return',
          quantityDelta: -qtyOut,
          previousStock: prev,
          newStock: next,
          referenceType: 'purchase_return',
          referenceId: returnId,
          referenceNumber: returnNumber,
          reason: `Purchase Return ${returnNumber} / ${noteNumber}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
      }

      if (supplier) {
        tx.update(supRef, {
          outstandingBalance: round2((supplier.outstandingBalance || 0) - totals.grandTotal),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'PURCHASE_RETURN_DEBIT_NOTE',
        entityType: 'debit_note',
        entityId: noteId,
        summary: `Issued Debit Note ${noteNumber} for ${purchase.purchaseNumber} (₹${totals.grandTotal})`,
        createdAt: serverTimestamp(),
      });
    });

    return { returnId, debitNoteNumber: noteNumber };
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) throw error;
    handleFirestoreError(error, OperationType.CREATE, `returns/${returnId}`);
  }
}

// --- Stock Adjustment / Physical Verification (Admin only) ---
export async function recordStockAdjustmentTransaction(
  input: {
    productId: string;
    mode: 'adjustment' | 'verification';
    quantityDelta?: number;
    physicalCount?: number;
    reason: string;
  },
  actor: ActorContext
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new Error('Only administrators can perform stock adjustments or physical stock verifications.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const prodRef = doc(db, 'products', input.productId);
      const snap = await tx.get(prodRef);
      if (!snap.exists()) throw new Error('Product not found.');
      const prod = snap.data() as ProductRecord;
      const prev = prod.currentStock;
      const delta =
        input.mode === 'verification'
          ? round2((input.physicalCount ?? prev) - prev)
          : round2(input.quantityDelta ?? 0);
      const next = round2(prev + delta);

      tx.update(prodRef, {
        adjustmentQty: round2((prod.adjustmentQty || 0) + delta),
        currentStock: next,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'stock_movements', makeId('mov')), {
        businessId: BUSINESS_ID,
        productId: input.productId,
        productName: prod.name,
        productCode: prod.productCode,
        movementType: input.mode,
        quantityDelta: delta,
        previousStock: prev,
        newStock: next,
        referenceType: input.mode,
        referenceId: input.productId,
        referenceNumber: prod.productCode,
        reason: input.reason.trim() || (input.mode === 'verification' ? 'Physical stock verification' : 'Manual stock adjustment'),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: input.mode === 'verification' ? 'PHYSICAL_STOCK_VERIFY' : 'STOCK_ADJUSTMENT',
        entityType: 'product',
        entityId: input.productId,
        summary: `${input.mode === 'verification' ? 'Verified' : 'Adjusted'} ${prod.name}: ${prev} -> ${next} (${delta >= 0 ? '+' : ''}${delta})`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `products/${input.productId}`);
  }
}

export async function recordVariantStockAdjustmentTransaction(
  input: {
    variantId: string;
    mode: 'adjustment' | 'verification';
    quantityDelta?: number;
    physicalCount?: number;
    reason: string;
  },
  actor: ActorContext
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new Error('Only administrators can perform stock adjustments or physical stock verifications.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const varRef = doc(db, 'product_variants', input.variantId);
      const snap = await tx.get(varRef);
      if (!snap.exists()) throw new Error('Product variant not found.');
      const variant = snap.data() as ProductVariantRecord;
      const prev = variant.currentStock;
      const delta =
        input.mode === 'verification'
          ? round2((input.physicalCount ?? prev) - prev)
          : round2(input.quantityDelta ?? 0);
      const next = round2(prev + delta);

      tx.update(varRef, {
        adjustmentQty: round2((variant.adjustmentQty || 0) + delta),
        currentStock: next,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'stock_movements', makeId('mov')), {
        businessId: BUSINESS_ID,
        productId: variant.productId,
        productName: clipNonEmpty(`${variant.productName} - ${variant.variantName}`, 200, variant.productName),
        productCode: clipNonEmpty(variant.sku, 40, 'VAR'),
        variantId: input.variantId,
        variantName: clipNonEmpty(variant.variantName, 100, 'Variant'),
        unit: variant.baseUnit,
        movementType: input.mode,
        quantityDelta: delta,
        previousStock: prev,
        newStock: next,
        referenceType: input.mode,
        referenceId: input.variantId,
        referenceNumber: clip(variant.sku, 80),
        reason: input.reason.trim() || (input.mode === 'verification' ? 'Physical stock verification' : 'Manual stock adjustment'),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: input.mode === 'verification' ? 'PHYSICAL_VARIANT_VERIFY' : 'VARIANT_STOCK_ADJUSTMENT',
        entityType: 'product_variant',
        entityId: input.variantId,
        summary: clipNonEmpty(
          `${input.mode === 'verification' ? 'Verified' : 'Adjusted'} ${variant.productName} (${variant.variantName}): ${prev} -> ${next} ${variant.baseUnit}`,
          400,
          'Adjusted variant stock'
        ),
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) throw error;
    handleFirestoreError(error, OperationType.UPDATE, `product_variants/${input.variantId}`);
  }
}

// --- Payments ---
export async function recordPaymentTransaction(
  input: {
    partyType: 'customer' | 'supplier';
    partyId: string;
    referenceType: 'sale' | 'purchase' | 'settlement';
    referenceId?: string;
    referenceNumber?: string;
    amount: number;
    paymentMethod: SettlementMethod;
    paymentDate: string;
    notes: string;
  },
  actor: ActorContext
): Promise<void> {
  const amount = round2(input.amount);
  if (amount <= 0) throw new Error('Payment amount must be greater than zero.');

  try {
    await runTransaction(db, async (tx) => {
      const partyRef = doc(
        db,
        input.partyType === 'customer' ? 'customers' : 'suppliers',
        input.partyId
      );
      const partySnap = await tx.get(partyRef);
      if (!partySnap.exists()) throw new Error('Party record not found.');

      let docRef = null;
      let docSnap = null;
      if (input.referenceId && (input.referenceType === 'sale' || input.referenceType === 'purchase')) {
        docRef = doc(db, input.referenceType === 'sale' ? 'sales' : 'purchases', input.referenceId);
        docSnap = await tx.get(docRef);
      }

      let partyName = '';
      if (input.partyType === 'customer') {
        const cust = partySnap.data() as CustomerRecord;
        partyName = cust.name;
        tx.update(partyRef, {
          pendingBalance: round2((cust.pendingBalance || 0) - amount),
          updatedAt: serverTimestamp(),
        });
      } else {
        const sup = partySnap.data() as SupplierRecord;
        partyName = sup.name;
        tx.update(partyRef, {
          outstandingBalance: round2((sup.outstandingBalance || 0) - amount),
          updatedAt: serverTimestamp(),
        });
      }

      if (docRef && docSnap?.exists()) {
        const data = docSnap.data() as SaleRecord | PurchaseRecord;
        const newPaid = round2((data.paidAmount || 0) + amount);
        const newBal = round2(Math.max(0, (data.grandTotal || 0) - newPaid));
        const status: PaymentStatus = newBal <= 0 ? 'paid' : 'partial';
        tx.update(docRef, {
          paidAmount: newPaid,
          balanceDue: newBal,
          paymentStatus: status,
          updatedAt: serverTimestamp(),
        });
      }

      const payId = makeId('pay');
      tx.set(doc(db, 'payments', payId), {
        businessId: BUSINESS_ID,
        partyType: input.partyType,
        partyId: input.partyId,
        partyName,
        referenceType: input.referenceType,
        referenceId: input.referenceId || '',
        referenceNumber: input.referenceNumber || '',
        amount,
        paymentMethod: input.paymentMethod,
        paymentDate: input.paymentDate,
        notes: input.notes.trim(),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'audit_logs', makeId('audit')), {
        businessId: BUSINESS_ID,
        actorUid: actor.uid,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: 'RECORD_PAYMENT',
        entityType: 'payment',
        entityId: payId,
        summary: `Recorded ${input.partyType} payment ₹${amount} for ${partyName}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) throw error;
    handleFirestoreError(error, OperationType.WRITE, 'payments');
  }
}

// --- Expenses ---
export async function saveExpense(
  input: {
    id?: string;
    expenseDate: string;
    category: string;
    description: string;
    vendorName: string;
    amount: number;
    gstAmount: number;
    paymentMethod: SettlementMethod;
    referenceNo: string;
  },
  actor: ActorContext
): Promise<string> {
  const id = input.id || makeId('exp');
  try {
    if (input.id) {
      await updateDoc(doc(db, 'expenses', id), {
        expenseDate: input.expenseDate,
        category: input.category,
        description: input.description.trim(),
        vendorName: input.vendorName.trim(),
        amount: round2(input.amount),
        gstAmount: round2(input.gstAmount),
        paymentMethod: input.paymentMethod,
        referenceNo: input.referenceNo.trim(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'expenses', id), {
        businessId: BUSINESS_ID,
        expenseDate: input.expenseDate,
        category: input.category,
        description: input.description.trim(),
        vendorName: input.vendorName.trim(),
        amount: round2(input.amount),
        gstAmount: round2(input.gstAmount),
        paymentMethod: input.paymentMethod,
        referenceNo: input.referenceNo.trim(),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `expenses/${id}`);
  }
}

export async function deleteExpense(expenseId: string, actor: ActorContext): Promise<void> {
  try {
    await deleteDoc(doc(db, 'expenses', expenseId));
    await setDoc(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'DELETE_EXPENSE',
      entityType: 'expense',
      entityId: expenseId,
      summary: `Deleted expense ${expenseId}`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expenses/${expenseId}`);
  }
}

// --- Database Backup & Recovery (Admin Only) ---
export interface DatabaseBackupPayload {
  version: string;
  exportedAt: string;
  businessId: string;
  businessConfig: BusinessConfig | null;
  categories: CategoryRecord[];
  products: ProductRecord[];
  productVariants?: ProductVariantRecord[];
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  expenses: ExpenseRecord[];
  sales: SaleRecord[];
  purchases: PurchaseRecord[];
  returns: ReturnRecord[];
  creditNotes: CreditNoteRecord[];
  debitNotes: DebitNoteRecord[];
  payments: PaymentRecord[];
  stockMovements: StockMovementRecord[];
}

export async function exportDatabaseBackup(actor: ActorContext): Promise<DatabaseBackupPayload> {
  if (actor.role !== 'admin') {
    throw new Error('Only administrators can export database backups.');
  }

  const fetchCol = async <T>(name: string): Promise<T[]> => {
    const snap = await getDocs(
      query(collection(db, name), where('businessId', '==', BUSINESS_ID), limit(1000))
    );
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
  };

  const bizSnap = await getDoc(doc(db, 'businesses', BUSINESS_ID));

  const payload: DatabaseBackupPayload = {
    version: '1.0',
    exportedAt: new Date().toISOString(),
    businessId: BUSINESS_ID,
    businessConfig: bizSnap.exists() ? (bizSnap.data() as BusinessConfig) : null,
    categories: await fetchCol<CategoryRecord>('categories'),
    products: await fetchCol<ProductRecord>('products'),
    productVariants: await fetchCol<ProductVariantRecord>('product_variants'),
    customers: await fetchCol<CustomerRecord>('customers'),
    suppliers: await fetchCol<SupplierRecord>('suppliers'),
    expenses: await fetchCol<ExpenseRecord>('expenses'),
    sales: await fetchCol<SaleRecord>('sales'),
    purchases: await fetchCol<PurchaseRecord>('purchases'),
    returns: await fetchCol<ReturnRecord>('returns'),
    creditNotes: await fetchCol<CreditNoteRecord>('credit_notes'),
    debitNotes: await fetchCol<DebitNoteRecord>('debit_notes'),
    payments: await fetchCol<PaymentRecord>('payments'),
    stockMovements: await fetchCol<StockMovementRecord>('stock_movements'),
  };

  await setDoc(doc(db, 'audit_logs', makeId('audit')), {
    businessId: BUSINESS_ID,
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'EXPORT_BACKUP',
    entityType: 'backup',
    entityId: BUSINESS_ID,
    summary: `Exported database backup (${payload.products.length} products, ${payload.sales.length} invoices)`,
    createdAt: serverTimestamp(),
  });

  return payload;
}

export async function restoreDatabaseBackup(
  payload: DatabaseBackupPayload,
  actor: ActorContext
): Promise<{ restoredCount: number }> {
  if (actor.role !== 'admin') {
    throw new Error('Only administrators can restore database backups.');
  }
  if (!payload || payload.businessId !== BUSINESS_ID || !Array.isArray(payload.products)) {
    throw new Error('Invalid JP Traders backup file format.');
  }

  let restoredCount = 0;
  const writeOps: { col: string; id: string; data: Record<string, unknown> }[] = [];

  if (payload.businessConfig) {
    const c = payload.businessConfig;
    writeOps.push({
      col: 'businesses',
      id: BUSINESS_ID,
      data: {
        businessId: BUSINESS_ID,
        businessName: clipNonEmpty(c.businessName, 150, 'JP Traders'),
        country: clipNonEmpty(c.country, 64, 'India'),
        registrationState: clipNonEmpty(c.registrationState, 80, 'Andhra Pradesh'),
        gstRegistrationType: clipNonEmpty(c.gstRegistrationType, 80, 'Regular GST Registration'),
        gstStateCode: safeStateCode(c.gstStateCode),
        currency: clipNonEmpty(c.currency, 8, 'INR'),
        currencySymbol: clipNonEmpty(c.currencySymbol, 4, '₹'),
        billingType: clipNonEmpty(c.billingType, 64, 'GST Tax Invoice'),
        gstin: clip(c.gstin, 15).toUpperCase(),
        address: clip(c.address, 500),
        phone: clip(c.phone, 30),
        email: clip(c.email, 120),
        logoDataUrl: String(c.logoDataUrl ?? '').slice(0, 200000),
        bankName: clip(c.bankName, 120),
        bankAccountNo: clip(c.bankAccountNo, 40),
        bankIfsc: clip(c.bankIfsc, 20).toUpperCase(),
        bankBranch: clip(c.bankBranch, 120),
        invoiceSignatureText: clip(c.invoiceSignatureText, 120),
        financialYear: clipNonEmpty(c.financialYear, 16, '2026-27'),
        invoiceSeriesPrefix: clipNonEmpty(c.invoiceSeriesPrefix, 30, 'JPT/26-27/'),
        nextInvoiceNumber: safeInt(c.nextInvoiceNumber, 1),
        nextPurchaseNumber: safeInt(c.nextPurchaseNumber, 1),
        nextCreditNoteNumber: safeInt(c.nextCreditNoteNumber, 1),
        nextDebitNoteNumber: safeInt(c.nextDebitNoteNumber, 1),
        nextReturnNumber: safeInt(c.nextReturnNumber, 1),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const cat of payload.categories || []) {
    const id = sanitizeDocId(cat.id);
    const existing = await getDoc(doc(db, 'categories', id));
    const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();
    writeOps.push({
      col: 'categories',
      id,
      data: {
        businessId: BUSINESS_ID,
        name: clipNonEmpty(cat.name, 100, 'General'),
        description: clip(cat.description, 300),
        active: Boolean(cat.active ?? true),
        createdAt,
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const prod of payload.products || []) {
    const id = sanitizeDocId(prod.id);
    const existing = await getDoc(doc(db, 'products', id));
    const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();
    writeOps.push({
      col: 'products',
      id,
      data: {
        businessId: BUSINESS_ID,
        productCode: clipNonEmpty(prod.productCode, 40, id.slice(0, 40)),
        name: clipNonEmpty(prod.name, 200, 'Unnamed Product'),
        categoryId: clip(prod.categoryId, 128),
        categoryName: clipNonEmpty(prod.categoryName, 100, 'General'),
        barcode: clip(prod.barcode, 64),
        hsnCode: clipNonEmpty(prod.hsnCode, 16, '0000'),
        unit: clipNonEmpty(prod.unit, 24, 'PCS').toUpperCase(),
        purchasePrice: round2(Math.max(0, Number(prod.purchasePrice) || 0)),
        sellingPrice: round2(Math.max(0, Number(prod.sellingPrice) || 0)),
        gstRate: Math.min(28, Math.max(0, Number(prod.gstRate) || 0)),
        taxInclusive: Boolean(prod.taxInclusive),
        openingStock: round2(Math.max(0, Number(prod.openingStock) || 0)),
        purchasedQty: round2(Math.max(0, Number(prod.purchasedQty) || 0)),
        soldQty: round2(Math.max(0, Number(prod.soldQty) || 0)),
        salesReturnedQty: round2(Math.max(0, Number(prod.salesReturnedQty) || 0)),
        purchaseReturnedQty: round2(Math.max(0, Number(prod.purchaseReturnedQty) || 0)),
        adjustmentQty: round2(Number(prod.adjustmentQty) || 0),
        currentStock: round2(Number(prod.currentStock) || 0),
        minStockLevel: round2(Math.max(0, Number(prod.minStockLevel) || 0)),
        active: Boolean(prod.active ?? true),
        hasVariants: Boolean(prod.hasVariants),
        createdAt,
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const v of payload.productVariants || []) {
    const id = sanitizeDocId(v.id);
    const existing = await getDoc(doc(db, 'product_variants', id));
    const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();
    writeOps.push({
      col: 'product_variants',
      id,
      data: {
        businessId: BUSINESS_ID,
        productId: clipNonEmpty(v.productId, 128, 'prod_unknown'),
        productName: clipNonEmpty(v.productName, 200, 'Product'),
        sku: clipNonEmpty(v.sku, 64, id.slice(0, 64)),
        variantName: clipNonEmpty(v.variantName, 100, 'Variant'),
        variantType: v.variantType === 'loose' || v.variantType === 'grade' ? v.variantType : 'packet',
        sizeValue: round2(Math.max(0, Number(v.sizeValue) || 0)),
        displayUnit: (['g', 'kg', 'mm', 'packet'].includes(v.displayUnit) ? v.displayUnit : 'packet') as VariantDisplayUnit,
        baseUnit: (['g', 'packet', 'mm'].includes(v.baseUnit) ? v.baseUnit : 'packet') as VariantBaseUnit,
        rateUnit: (['packet', 'kg', 'g'].includes(v.rateUnit) ? v.rateUnit : 'packet') as VariantRateUnit,
        weightInGrams: round2(Math.max(0, Number(v.weightInGrams) || 0)),
        isLoose: Boolean(v.isLoose),
        priceLocked: Boolean(v.priceLocked),
        purchasePrice: round2(Math.max(0, Number(v.purchasePrice) || 0)),
        sellingPrice: round2(Math.max(0, Number(v.sellingPrice) || 0)),
        openingStock: round2(Math.max(0, Number(v.openingStock) || 0)),
        purchasedQty: round2(Math.max(0, Number(v.purchasedQty) || 0)),
        soldQty: round2(Math.max(0, Number(v.soldQty) || 0)),
        salesReturnedQty: round2(Math.max(0, Number(v.salesReturnedQty) || 0)),
        purchaseReturnedQty: round2(Math.max(0, Number(v.purchaseReturnedQty) || 0)),
        adjustmentQty: round2(Number(v.adjustmentQty) || 0),
        currentStock: round2(Number(v.currentStock) || 0),
        minStockLevel: round2(Math.max(0, Number(v.minStockLevel) || 0)),
        active: Boolean(v.active ?? true),
        createdAt,
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const cust of payload.customers || []) {
    const id = sanitizeDocId(cust.id);
    const existing = await getDoc(doc(db, 'customers', id));
    const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();
    writeOps.push({
      col: 'customers',
      id,
      data: {
        businessId: BUSINESS_ID,
        name: clipNonEmpty(cust.name, 150, 'Customer'),
        phone: clip(cust.phone, 30),
        email: clip(cust.email, 150),
        address: clip(cust.address, 400),
        gstin: clip(cust.gstin, 15).toUpperCase(),
        state: clipNonEmpty(cust.state, 80, 'Andhra Pradesh'),
        stateCode: safeStateCode(cust.stateCode),
        customerType: cust.customerType === 'registered' ? 'registered' : 'unregistered',
        totalPurchases: round2(Math.max(0, Number(cust.totalPurchases) || 0)),
        pendingBalance: round2(Number(cust.pendingBalance) || 0),
        active: Boolean(cust.active ?? true),
        createdAt,
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const sup of payload.suppliers || []) {
    const id = sanitizeDocId(sup.id);
    const existing = await getDoc(doc(db, 'suppliers', id));
    const createdAt = existing.exists() ? existing.data().createdAt : serverTimestamp();
    writeOps.push({
      col: 'suppliers',
      id,
      data: {
        businessId: BUSINESS_ID,
        name: clipNonEmpty(sup.name, 150, 'Supplier'),
        contactNumber: clip(sup.contactNumber, 30),
        email: clip(sup.email, 150),
        address: clip(sup.address, 400),
        gstin: clip(sup.gstin, 15).toUpperCase(),
        state: clipNonEmpty(sup.state, 80, 'Andhra Pradesh'),
        stateCode: safeStateCode(sup.stateCode),
        totalPurchases: round2(Math.max(0, Number(sup.totalPurchases) || 0)),
        outstandingBalance: round2(Number(sup.outstandingBalance) || 0),
        active: Boolean(sup.active ?? true),
        createdAt,
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (let i = 0; i < writeOps.length; i += 350) {
    const chunk = writeOps.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.set(doc(db, op.col, op.id), op.data);
      restoredCount++;
    }
    await batch.commit();
  }

  await setDoc(doc(db, 'audit_logs', makeId('audit')), {
    businessId: BUSINESS_ID,
    actorUid: actor.uid,
    actorEmail: clipNonEmpty(actor.email, 150, 'unknown'),
    actorRole: clipNonEmpty(actor.role, 24, 'admin'),
    action: 'RESTORE_BACKUP',
    entityType: 'backup',
    entityId: BUSINESS_ID,
    summary: clipNonEmpty(`Restored ${restoredCount} master records from backup (${payload.exportedAt})`, 400, 'Restored backup'),
    createdAt: serverTimestamp(),
  });

  return { restoredCount };
}

export async function fetchAuditLogs(): Promise<AuditLogRecord[]> {
  try {
    const q = query(
      collection(db, 'audit_logs'),
      where('businessId', '==', BUSINESS_ID),
      limit(100)
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogRecord, 'id'>) }));
    return rows.sort((a, b) => {
      const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return bSec - aSec;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'audit_logs');
  }
}
