import React, { useEffect, useRef, useState } from 'react';
import {
  Database,
  Download,
  Shield,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  createStaffInvite,
  deleteStaffInvite,
  exportDatabaseBackup,
  fetchAuditLogs,
  restoreDatabaseBackup,
  saveBusinessConfig,
  updateStaffRoleRecord,
  type DatabaseBackupPayload,
} from '../services/firestoreService';
import type { AuditLogRecord, BusinessConfig, UserRole } from '../types/domain';
import { validateGstin } from '../utils/gst';

export const SettingsPage: React.FC = () => {
  const { business, staffRoles, staffInvites, actor, role, notify } = useApp();

  const [tab, setTab] = useState<'business' | 'team' | 'audit' | 'backup'>('business');
  const [form, setForm] = useState<BusinessConfig>(business);
  const [saving, setSaving] = useState(false);

  // Team invite
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('staff');

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  const restoreInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setForm(business);
  }, [business]);

  useEffect(() => {
    if (tab === 'audit' && role === 'admin') {
      setLoadingLogs(true);
      fetchAuditLogs()
        .then(setAuditLogs)
        .catch(() => notify('error', 'Failed to fetch audit logs.'))
        .finally(() => setLoadingLogs(false));
    }
  }, [tab, role, notify]);

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || role !== 'admin') return;
    if (form.gstin.trim()) {
      const g = validateGstin(form.gstin);
      if (!g.valid) {
        notify('error', g.error || 'Invalid GSTIN');
        return;
      }
    }
    setSaving(true);
    try {
      await saveBusinessConfig(
        {
          ...form,
          gstin: form.gstin.trim().toUpperCase(),
        },
        actor
      );
      notify('success', 'JP Traders business & GST settings saved.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 120 * 1024) {
      notify('error', 'Please select a logo image smaller than 120 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleInviteStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actor || !inviteEmail.trim()) return;
    setSaving(true);
    try {
      await createStaffInvite(
        { email: inviteEmail, displayName: inviteName, role: inviteRole },
        actor
      );
      setInviteEmail('');
      setInviteName('');
      notify('success', `Access invite created for ${inviteEmail}.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create invite.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    if (!actor) return;
    setSaving(true);
    try {
      const payload = await exportDatabaseBackup(actor);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jp_traders_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('success', 'Database backup JSON downloaded.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !actor) return;
    setSaving(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as DatabaseBackupPayload;
      const res = await restoreDatabaseBackup(parsed, actor);
      notify('success', `Restored ${res.restoredCount} records from backup.`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setSaving(false);
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Settings &amp; Administration</h1>
          <p className="text-sm text-slate-500">
            Configure JP Traders GST details, invoice numbering, team roles, audit logs, and backups
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('business')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
              tab === 'business' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Business &amp; GST
          </button>
          {role === 'admin' && (
            <>
              <button
                type="button"
                onClick={() => setTab('team')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
                  tab === 'team' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Team &amp; Roles
              </button>
              <button
                type="button"
                onClick={() => setTab('audit')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
                  tab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Audit Logs
              </button>
              <button
                type="button"
                onClick={() => setTab('backup')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md ${
                  tab === 'backup' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Backup &amp; Recovery
              </button>
            </>
          )}
        </div>
      </div>

      {tab === 'business' && (
        <form onSubmit={handleSaveBusiness} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pb-4 border-b border-slate-100 text-sm">
            <div>
              <span className="text-xs text-slate-500">Business Name</span>
              <p className="font-semibold text-slate-900">{form.businessName}</p>
            </div>
            <div>
              <span className="text-xs text-slate-500">Registration State &amp; Code</span>
              <p className="font-semibold text-slate-900">
                {form.registrationState} (Code {form.gstStateCode}) · {form.country}
              </p>
            </div>
            <div>
              <span className="text-xs text-slate-500">Registration Type &amp; Currency</span>
              <p className="font-semibold text-slate-900">
                {form.gstRegistrationType} · {form.currency} ({form.currencySymbol})
              </p>
            </div>
          </div>

          {role !== 'admin' && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-xs text-amber-800">
              Only Administrators can edit JP Traders GSTIN, address, bank details, and invoice numbering settings.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GSTIN (15-Character)</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                placeholder="Enter your official GSTIN"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="Business phone number"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                disabled={role !== 'admin'}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="Business email"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Shop / Office Address</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Enter your official shop/warehouse address in Andhra Pradesh"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bank Name</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Account Number</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={form.bankAccountNo}
                onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">IFSC Code &amp; Branch</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  disabled={role !== 'admin'}
                  value={form.bankIfsc}
                  onChange={(e) => setForm({ ...form, bankIfsc: e.target.value.toUpperCase() })}
                  placeholder="IFSC"
                  className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular uppercase disabled:bg-slate-50"
                />
                <input
                  type="text"
                  disabled={role !== 'admin'}
                  value={form.bankBranch}
                  onChange={(e) => setForm({ ...form, bankBranch: e.target.value })}
                  placeholder="Branch"
                  className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Financial Year</label>
              <input
                type="text"
                required
                disabled={role !== 'admin'}
                value={form.financialYear}
                onChange={(e) => setForm({ ...form, financialYear: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Numbering Prefix</label>
              <input
                type="text"
                required
                disabled={role !== 'admin'}
                value={form.invoiceSeriesPrefix}
                onChange={(e) => setForm({ ...form, invoiceSeriesPrefix: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Next Invoice Sequence</label>
              <input
                type="number"
                min="1"
                required
                disabled={role !== 'admin'}
                value={form.nextInvoiceNumber}
                onChange={(e) => setForm({ ...form, nextInvoiceNumber: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular disabled:bg-slate-50"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Signature Label</label>
              <input
                type="text"
                disabled={role !== 'admin'}
                value={form.invoiceSignatureText}
                onChange={(e) => setForm({ ...form, invoiceSignatureText: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Business Logo (&lt; 120 KB)</label>
              <div className="flex items-center gap-3">
                <input
                  type="file"
                  accept="image/*"
                  disabled={role !== 'admin'}
                  onChange={handleLogoUpload}
                  className="text-xs text-slate-600"
                />
                {form.logoDataUrl && role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, logoDataUrl: '' })}
                    className="text-xs text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          {role === 'admin' && (
            <div className="flex justify-end pt-4 border-t border-slate-100">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? 'Saving Settings...' : 'Save Business Configuration'}
              </button>
            </div>
          )}
        </form>
      )}

      {tab === 'team' && role === 'admin' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <form onSubmit={handleInviteStaff} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-blue-600" />
              <h2 className="text-base font-semibold text-slate-900">Authorize Staff / Admin</h2>
            </div>
            <p className="text-xs text-slate-500">
              Staff sign in with their Google account. Staff can bill sales, record purchases, and view reports; Admins also manage settings, invoice cancellations, stock adjustments, and backups.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Google Email *</label>
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="staff@example.com"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Name</label>
              <input
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Staff display name"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="staff">Staff (Billing &amp; Inventory)</option>
                <option value="admin">Administrator (Full Access)</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              Add Authorized User
            </button>
          </form>

          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
                <Shield className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-semibold text-slate-900">Active Team Accounts</h3>
              </div>
              <div className="divide-y divide-slate-100">
                {staffRoles.map((sr) => (
                  <div key={sr.id} className="px-5 py-3 flex items-center justify-between gap-4 text-sm">
                    <div>
                      <p className="font-medium text-slate-900">{sr.displayName}</p>
                      <p className="text-xs text-slate-500">{sr.email}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <select
                        value={sr.role}
                        disabled={sr.uid === actor?.uid}
                        onChange={(e) =>
                          updateStaffRoleRecord(
                            sr.uid,
                            {
                              role: e.target.value as UserRole,
                              active: sr.active,
                              email: sr.email,
                              displayName: sr.displayName,
                            },
                            actor!
                          ).then(() => notify('success', 'Role updated.'))
                        }
                        className="px-2.5 py-1 text-xs border border-slate-200 rounded bg-white"
                      >
                        <option value="admin">Admin</option>
                        <option value="staff">Staff</option>
                      </select>
                      <button
                        type="button"
                        disabled={sr.uid === actor?.uid}
                        onClick={() =>
                          updateStaffRoleRecord(
                            sr.uid,
                            {
                              role: sr.role,
                              active: !sr.active,
                              email: sr.email,
                              displayName: sr.displayName,
                            },
                            actor!
                          ).then(() => notify('info', 'Account status updated.'))
                        }
                        className={`text-xs font-medium ${
                          sr.active ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {sr.active ? 'Active' : 'Suspended'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {staffInvites.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">Pending &amp; Active Invites</h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {staffInvites.map((inv) => (
                    <div key={inv.id} className="px-5 py-3 flex items-center justify-between text-sm">
                      <div>
                        <p className="font-medium text-slate-900">{inv.email}</p>
                        <p className="text-xs text-slate-500 uppercase">{inv.role}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteStaffInvite(inv.id, actor!).then(() => notify('info', 'Invite removed.'))}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && role === 'admin' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">Security &amp; Operations Audit Trail</h2>
          </div>
          {loadingLogs ? (
            <div className="p-10 text-center text-sm text-slate-500">Loading audit logs...</div>
          ) : auditLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">No audit entries yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Actor</th>
                    <th className="px-4 py-2.5 font-medium">Role</th>
                    <th className="px-4 py-2.5 font-medium">Entity</th>
                    <th className="px-4 py-2.5 font-medium">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-4 py-2.5 font-mono-tabular text-xs font-semibold text-slate-900">
                        {log.action}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{log.actorEmail}</td>
                      <td className="px-4 py-2.5 uppercase text-xs text-slate-500">{log.actorRole}</td>
                      <td className="px-4 py-2.5 font-mono-tabular text-xs text-slate-500">
                        {log.entityType}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'backup' && role === 'admin' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <Database className="w-5 h-5 text-blue-600" />
              <h2 className="text-base font-semibold">Export Database Backup</h2>
            </div>
            <p className="text-sm text-slate-600">
              Download a complete JSON snapshot of JP Traders business config, products, customers, suppliers, invoices, purchases, returns, credit/debit notes, and stock movements.
            </p>
            <button
              type="button"
              disabled={saving}
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700"
            >
              <Download className="w-4 h-4" />
              Download Full Backup (.json)
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <Upload className="w-5 h-5 text-emerald-600" />
              <h2 className="text-base font-semibold">Restore from Backup</h2>
            </div>
            <p className="text-sm text-slate-600">
              Restore business configuration, categories, products, customers, and suppliers from a verified JP Traders JSON backup archive.
            </p>
            <input
              ref={restoreInputRef}
              type="file"
              accept=".json"
              onChange={handleRestoreFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => restoreInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200"
            >
              <Upload className="w-4 h-4" />
              Select Backup File &amp; Restore
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
