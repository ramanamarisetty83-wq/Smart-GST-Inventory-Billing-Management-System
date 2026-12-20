import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  auth,
  BUSINESS_ID,
  db,
  logFirestoreError,
  logOut,
  OperationType,
  signInWithGoogle,
} from '../lib/firebase';
import {
  ensureBusinessConfig,
  syncUserAndRole,
  type ActorContext,
} from '../services/firestoreService';
import type {
  BusinessConfig,
  CategoryRecord,
  CreditNoteRecord,
  CustomerRecord,
  DebitNoteRecord,
  ExpenseRecord,
  PaymentRecord,
  ProductRecord,
  ProductVariantRecord,
  PurchaseRecord,
  ReturnRecord,
  SaleRecord,
  StaffInviteRecord,
  StaffRoleRecord,
  StockMovementRecord,
  SupplierRecord,
  UserRole,
} from '../types/domain';
import { DEFAULT_BUSINESS_CONFIG } from '../types/domain';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

interface AppContextValue {
  authReady: boolean;
  user: User | null;
  authorized: boolean;
  authError: string | null;
  role: UserRole;
  actor: ActorContext | null;
  loadingData: boolean;
  business: BusinessConfig;
  categories: CategoryRecord[];
  products: ProductRecord[];
  productVariants: ProductVariantRecord[];
  customers: CustomerRecord[];
  suppliers: SupplierRecord[];
  purchases: PurchaseRecord[];
  sales: SaleRecord[];
  stockMovements: StockMovementRecord[];
  payments: PaymentRecord[];
  returns: ReturnRecord[];
  expenses: ExpenseRecord[];
  creditNotes: CreditNoteRecord[];
  debitNotes: DebitNoteRecord[];
  staffRoles: StaffRoleRecord[];
  staffInvites: StaffInviteRecord[];
  toasts: ToastMessage[];
  notify: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;
  signIn: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [role, setRole] = useState<UserRole>('staff');
  const [loadingData, setLoadingData] = useState(false);

  const [business, setBusiness] = useState<BusinessConfig>(DEFAULT_BUSINESS_CONFIG);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [productVariants, setProductVariants] = useState<ProductVariantRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovementRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [creditNotes, setCreditNotes] = useState<CreditNoteRecord[]>([]);
  const [debitNotes, setDebitNotes] = useState<DebitNoteRecord[]>([]);
  const [staffRoles, setStaffRoles] = useState<StaffRoleRecord[]>([]);
  const [staffInvites, setStaffInvites] = useState<StaffInviteRecord[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((type: ToastMessage['type'], text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-4), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (!fbUser) {
        setAuthorized(false);
        setAuthError(null);
        setRole('staff');
        setCategories([]);
        setProducts([]);
        setProductVariants([]);
        setCustomers([]);
        setSuppliers([]);
        setPurchases([]);
        setSales([]);
        setStockMovements([]);
        setPayments([]);
        setReturns([]);
        setExpenses([]);
        setCreditNotes([]);
        setDebitNotes([]);
        setStaffRoles([]);
        setStaffInvites([]);
        setAuthReady(true);
        return;
      }
      setLoadingData(true);
      setAuthError(null);
      try {
        const res = await syncUserAndRole(fbUser);
        setAuthorized(res.authorized);
        const resolvedRole: UserRole = res.roleDoc?.role || 'staff';
        setRole(resolvedRole);
        if (res.authorized) {
          const cfg = await ensureBusinessConfig({
            uid: fbUser.uid,
            email: fbUser.email || '',
            displayName: fbUser.displayName || 'User',
            role: resolvedRole,
          });
          setBusiness(cfg);
        }
      } catch (err) {
        console.error('Auth sync error:', err);
        let message = 'Unable to verify account access with the database.';
        if (err instanceof Error) {
          try {
            const parsed = JSON.parse(err.message);
            if (parsed?.error) message = `${parsed.error} (${parsed.operationType || 'read'} on ${parsed.path || 'account'})`;
          } catch {
            message = err.message;
          }
        }
        setAuthError(message);
        setAuthorized(false);
      } finally {
        setLoadingData(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid;

  useEffect(() => {
    if (!authReady || !uid || !authorized) {
      return;
    }

    const unsubs: (() => void)[] = [];

    const subCol = <T extends { id: string }>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      maxRows = 300
    ) => {
      const q = query(
        collection(db, colName),
        where('businessId', '==', BUSINESS_ID),
        limit(maxRows)
      );
      const unsub = onSnapshot(
        q,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<T, 'id'>) })) as T[];
          setter(rows);
        },
        (err) => {
          const info = logFirestoreError(err, OperationType.LIST, colName);
          notify('error', `Unable to load ${colName.replace(/_/g, ' ')}: ${info.error}`);
        }
      );
      unsubs.push(unsub);
    };

    unsubs.push(
      onSnapshot(
        doc(db, 'businesses', BUSINESS_ID),
        (snap) => {
          if (snap.exists()) {
            setBusiness(snap.data() as BusinessConfig);
          }
        },
        (err) => {
          const info = logFirestoreError(err, OperationType.GET, `businesses/${BUSINESS_ID}`);
          notify('error', `Unable to load business settings: ${info.error}`);
        }
      )
    );

    subCol<CategoryRecord>('categories', setCategories, 100);
    subCol<ProductRecord>('products', setProducts, 500);
    subCol<ProductVariantRecord>('product_variants', setProductVariants, 500);
    subCol<CustomerRecord>('customers', setCustomers, 300);
    subCol<SupplierRecord>('suppliers', setSuppliers, 200);
    subCol<PurchaseRecord>('purchases', setPurchases, 300);
    subCol<SaleRecord>('sales', setSales, 400);
    subCol<StockMovementRecord>('stock_movements', setStockMovements, 400);
    subCol<PaymentRecord>('payments', setPayments, 300);
    subCol<ReturnRecord>('returns', setReturns, 200);
    subCol<ExpenseRecord>('expenses', setExpenses, 300);
    subCol<CreditNoteRecord>('credit_notes', setCreditNotes, 200);
    subCol<DebitNoteRecord>('debit_notes', setDebitNotes, 200);

    if (role === 'admin') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'staff_roles'), limit(100)),
          (snap) => {
            setStaffRoles(
              snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffRoleRecord, 'id'>) }))
            );
          },
          (err) => {
            const info = logFirestoreError(err, OperationType.LIST, 'staff_roles');
            notify('error', `Unable to load staff roles: ${info.error}`);
          }
        )
      );
      subCol<StaffInviteRecord>('staff_invites', setStaffInvites, 100);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, uid, authorized, role, notify]);

  const actor = useMemo<ActorContext | null>(() => {
    if (!user || !authorized) return null;
    return {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || user.email || 'User',
      role,
    };
  }, [user, authorized, role]);

  const signIn = useCallback(async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sign-in failed.');
    }
  }, [notify]);

  const signOutUser = useCallback(async () => {
    await logOut();
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      authReady,
      user,
      authorized,
      authError,
      role,
      actor,
      loadingData,
      business,
      categories,
      products,
      productVariants,
      customers,
      suppliers,
      purchases,
      sales,
      stockMovements,
      payments,
      returns,
      expenses,
      creditNotes,
      debitNotes,
      staffRoles,
      staffInvites,
      toasts,
      notify,
      dismissToast,
      signIn,
      signOutUser,
    }),
    [
      authReady,
      user,
      authorized,
      authError,
      role,
      actor,
      loadingData,
      business,
      categories,
      products,
      productVariants,
      customers,
      suppliers,
      purchases,
      sales,
      stockMovements,
      payments,
      returns,
      expenses,
      creditNotes,
      debitNotes,
      staffRoles,
      staffInvites,
      toasts,
      notify,
      dismissToast,
      signIn,
      signOutUser,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}
