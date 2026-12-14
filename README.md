# JP Traders — GST Inventory, Billing & Business Management System

Production-ready GST-compliant inventory, purchasing, billing, tax invoicing, and financial reporting web application configured for **JP Traders** (Andhra Pradesh, GST State Code **37**, INR ₹).

## Key Modules
- **Dashboard**: Real-time KPIs (today's sales/purchases, monthly revenue, stock levels, low/out-of-stock alerts, receivables/payables) and interactive Recharts visualizations.
- **Products & Catalog**: SKU/Product master, HSN codes, barcode lookup, configurable per-product GST rates (0%, 5%, 12%, 18%, 28%), tax-inclusive/exclusive pricing, and Excel/CSV import & export.
- **Inventory & Stock Ledger**: Exact stock balance tracking (`Opening + Purchases + Sales Returns - Sales - Purchase Returns ± Adjustments`), valuation, physical stock verification, and admin stock adjustments.
- **Purchases & Returns**: Multi-item supplier purchases with automatic Input GST (CGST+SGST / IGST), supplier payable tracking, and purchase returns with Debit Notes.
- **Sales & POS Billing**: Barcode scanning, place-of-supply GST determination, stock-locked atomic transactions preventing overselling (with Admin-only override), duplicate invoice number prevention, sales returns with Credit Notes, and Admin invoice cancellation.
- **GST Billing & PDFs**: Rule 46 CGST compliant A4 Tax Invoices and 80mm Thermal Receipts with print, duplicate print tracking, and PDF download.
- **Customers & Suppliers**: Registered (GSTIN validated) and unregistered party directories, purchase history, and payment settlement recording.
- **Reports & Analytics**: Daily/Weekly/Monthly/Annual sales, purchases, product-wise sales, stock & low-stock, Profit & Margin (distinguishing revenue, gross margin, accounting profit, and cash collected), outstanding receivables/payables, and GST reconciliation summaries (PDF & Excel exports).
- **Expenses & Settings**: Operating expense tracking, editable JP Traders business/GST settings, role-based access control (Admin / Staff), audit logs, and full JSON backup & recovery.

## Local Development & Verification

```bash
npm install
npm run lint
npm run build
npx tsx src/utils/gst.test.ts
npx eslint firestore.rules
```
