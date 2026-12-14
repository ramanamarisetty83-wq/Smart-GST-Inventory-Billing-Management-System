import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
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
} from '../types/domain';
import { DEFAULT_BUSINESS_CONFIG } from '../types/domain';
import {
  amountInWordsINR,
  calculateInvoiceTotals,
  calculateLineItemGst,
  formatInvoiceSeq,
  round2,
} from '../utils/gst';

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
  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      ...config,
      businessId: BUSINESS_ID,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', logId), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'UPDATE_BUSINESS_SETTINGS',
      entityType: 'business',
      entityId: BUSINESS_ID,
      summary: `Updated JP Traders business/GST settings (FY ${config.financialYear}, Series ${config.invoiceSeriesPrefix})`,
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
      displayName: updates.displayName,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'audit_logs', makeId('audit')), {
      businessId: BUSINESS_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'UPDATE_STAFF_ROLE',
      entityType: 'staff_role',
      entityId: targetUid,
      summary: `Updated ${updates.email} role=${updates.role}, active=${updates.active}`,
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
        productCode: row.productCode.trim(),
        name: row.name.trim(),
        categoryId: row.categoryId || '',
        categoryName: row.categoryName.trim() || 'General',
        barcode: row.barcode.trim(),
        hsnCode: row.hsnCode.trim() || '0000',
        unit: row.unit.trim().toUpperCase() || 'PCS',
        purchasePrice: round2(Math.max(0, row.purchasePrice)),
        sellingPrice: round2(Math.max(0, row.sellingPrice)),
        gstRate: Math.min(28, Math.max(0, Number(row.gstRate) || 0)),
        taxInclusive: Boolean(row.taxInclusive),
        openingStock: opening,
        purchasedQty: 0,
        soldQty: 0,
        salesReturnedQty: 0,
        purchaseReturnedQty: 0,
        adjustmentQty: 0,
        currentStock: opening,
        minStockLevel: round2(Math.max(0, row.minStockLevel)),
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (opening > 0) {
        batch.set(doc(db, 'stock_movements', makeId('mov')), {
          businessId: BUSINESS_ID,
          productId: id,
          productName: row.name.trim(),
          productCode: row.productCode.trim(),
          movementType: 'opening',
          quantityDelta: opening,
          previousStock: 0,
          newStock: opening,
          referenceType: 'import',
          referenceId: id,
          referenceNumber: row.productCode.trim(),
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

      // 2. Calculations
      const computedItems: PurchaseItemRecord[] = [];
      const lineCalcs = [];
      const qtyByProduct = new Map<string, number>();

      for (const line of input.items) {
        if (line.quantity <= 0) throw new Error('Quantity must be greater than zero.');
        const prod = productMap.get(line.productId)!;
        const calc = calculateLineItemGst({
          quantity: line.quantity,
          rate: line.rate,
          discountPercent: line.discountPercent,
          gstRate: line.gstRate,
          taxInclusive: false,
          supplyType: input.supplyType,
        });
        lineCalcs.push(calc);
        computedItems.push({
          businessId: BUSINESS_ID,
          purchaseId,
          productId: prod.id,
          productName: prod.name,
          hsnCode: prod.hsnCode,
          unit: prod.unit,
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
        });
        qtyByProduct.set(prod.id, round2((qtyByProduct.get(prod.id) || 0) + line.quantity));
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

      // 2. Validate stock & compute GST lines
      const qtyByProduct = new Map<string, number>();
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
        const prevAggQty = qtyByProduct.get(prod.id) || 0;
        const totalRequestedForProd = round2(prevAggQty + line.quantity);
        if (totalRequestedForProd > prod.currentStock && !(input.adminOverrideUsed && actor.role === 'admin')) {
          throw new Error(
            `Insufficient stock for "${prod.name}". Available: ${prod.currentStock} ${prod.unit}, Requested: ${totalRequestedForProd} ${prod.unit}.`
          );
        }
        qtyByProduct.set(prod.id, totalRequestedForProd);

        const calc = calculateLineItemGst({
          quantity: line.quantity,
          rate: line.rate,
          discountPercent: line.discountPercent,
          gstRate: line.gstRate,
          taxInclusive: input.pricingMode === 'inclusive',
          supplyType: input.supplyType,
        });
        lineCalcs.push(calc);
        costTotal = round2(costTotal + round2(prod.purchasePrice * line.quantity));

        computedItems.push({
          businessId: BUSINESS_ID,
          saleId,
          productId: prod.id,
          productName: prod.name,
          hsnCode: prod.hsnCode,
          unit: prod.unit,
          quantity: round2(line.quantity),
          rate: round2(line.rate),
          purchaseCost: round2(prod.purchasePrice),
          discountPercent: round2(line.discountPercent),
          discountAmount: calc.discountAmount,
          taxableValue: calc.taxableValue,
          gstRate: round2(line.gstRate),
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          totalAmount: calc.totalAmount,
        });
      }

      const totals = calculateInvoiceTotals(lineCalcs);
      const effectivePaid =
        input.paymentMethod === 'credit'
          ? round2(Math.min(totals.grandTotal, Math.max(0, input.paidAmount)))
          : round2(Math.min(totals.grandTotal, Math.max(0, input.paidAmount)));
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

      const uniquePids = Array.from(new Set(items.map((i) => i.productId)));
      const prodSnaps = await Promise.all(uniquePids.map((pid) => tx.get(doc(db, 'products', pid))));
      const prodMap = new Map<string, ProductRecord>();
      for (const s of prodSnaps) {
        if (s.exists()) {
          prodMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductRecord, 'id'>) });
        }
      }

      const qtyRestoreByProd = new Map<string, number>();
      for (const item of items) {
        qtyRestoreByProd.set(
          item.productId,
          round2((qtyRestoreByProd.get(item.productId) || 0) + item.quantity)
        );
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
    items: { productId: string; productName: string; quantity: number; rate: number; gstRate: number }[];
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

      const uniquePids = Array.from(new Set(validItems.map((i) => i.productId)));
      const prodSnaps = await Promise.all(uniquePids.map((pid) => tx.get(doc(db, 'products', pid))));
      const prodMap = new Map<string, ProductRecord>();
      for (const s of prodSnaps) {
        if (!s.exists()) throw new Error(`Product ${s.id} not found.`);
        prodMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductRecord, 'id'>) });
      }

      const calcs = [];
      const retItems: ReturnItemRecord[] = [];
      const qtyByProd = new Map<string, number>();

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
        retItems.push({
          businessId: BUSINESS_ID,
          returnId,
          productId: line.productId,
          productName: line.productName,
          quantity: round2(line.quantity),
          rate: round2(line.rate),
          gstRate: round2(line.gstRate),
          taxableValue: calc.taxableValue,
          totalAmount: calc.totalAmount,
        });
        qtyByProd.set(line.productId, round2((qtyByProd.get(line.productId) || 0) + line.quantity));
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
    items: { productId: string; productName: string; quantity: number; rate: number; gstRate: number }[];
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

      const uniquePids = Array.from(new Set(validItems.map((i) => i.productId)));
      const prodSnaps = await Promise.all(uniquePids.map((pid) => tx.get(doc(db, 'products', pid))));
      const prodMap = new Map<string, ProductRecord>();
      for (const s of prodSnaps) {
        if (!s.exists()) throw new Error(`Product ${s.id} not found.`);
        prodMap.set(s.id, { id: s.id, ...(s.data() as Omit<ProductRecord, 'id'>) });
      }

      const calcs = [];
      const retItems: ReturnItemRecord[] = [];
      const qtyByProd = new Map<string, number>();

      for (const line of validItems) {
        const prod = prodMap.get(line.productId)!;
        const aggQty = round2((qtyByProd.get(line.productId) || 0) + line.quantity);
        if (aggQty > prod.currentStock) {
          throw new Error(`Cannot return ${aggQty} of "${prod.name}". Available stock is ${prod.currentStock}.`);
        }
        qtyByProd.set(line.productId, aggQty);

        const calc = calculateLineItemGst({
          quantity: line.quantity,
          rate: line.rate,
          discountPercent: 0,
          gstRate: line.gstRate,
          taxInclusive: false,
          supplyType: purchase.supplyType,
        });
        calcs.push(calc);
        retItems.push({
          businessId: BUSINESS_ID,
          returnId,
          productId: line.productId,
          productName: line.productName,
          quantity: round2(line.quantity),
          rate: round2(line.rate),
          gstRate: round2(line.gstRate),
          taxableValue: calc.taxableValue,
          totalAmount: calc.totalAmount,
        });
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
    const { updatedAt: _u, ...rest } = payload.businessConfig;
    writeOps.push({
      col: 'businesses',
      id: BUSINESS_ID,
      data: { ...rest, businessId: BUSINESS_ID, updatedAt: serverTimestamp() },
    });
  }

  for (const cat of payload.categories || []) {
    const { id, createdAt: _c, updatedAt: _u, ...rest } = cat;
    writeOps.push({
      col: 'categories',
      id: sanitizeDocId(id),
      data: { ...rest, businessId: BUSINESS_ID, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    });
  }

  for (const prod of payload.products || []) {
    const { id, createdAt: _c, updatedAt: _u, ...rest } = prod;
    writeOps.push({
      col: 'products',
      id: sanitizeDocId(id),
      data: { ...rest, businessId: BUSINESS_ID, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    });
  }

  for (const cust of payload.customers || []) {
    const { id, createdAt: _c, updatedAt: _u, ...rest } = cust;
    writeOps.push({
      col: 'customers',
      id: sanitizeDocId(id),
      data: { ...rest, businessId: BUSINESS_ID, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    });
  }

  for (const sup of payload.suppliers || []) {
    const { id, createdAt: _c, updatedAt: _u, ...rest } = sup;
    writeOps.push({
      col: 'suppliers',
      id: sanitizeDocId(id),
      data: { ...rest, businessId: BUSINESS_ID, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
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
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'RESTORE_BACKUP',
    entityType: 'backup',
    entityId: BUSINESS_ID,
    summary: `Restored ${restoredCount} master records from backup (${payload.exportedAt})`,
    createdAt: serverTimestamp(),
  });

  return { restoredCount };
}

export async function fetchAuditLogs(): Promise<AuditLogRecord[]> {
  try {
    const q = query(
      collection(db, 'audit_logs'),
      where('businessId', '==', BUSINESS_ID),
      orderBy('createdAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogRecord, 'id'>) }));
  } catch (error) {
    // Fallback without composite index if needed
    const q = query(
      collection(db, 'audit_logs'),
      where('businessId', '==', BUSINESS_ID),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLogRecord, 'id'>) }));
  }
}
