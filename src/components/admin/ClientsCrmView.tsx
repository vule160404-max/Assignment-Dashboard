import { EmptyState, SectionCard, StatusBadge, WorkspaceHeader, WorkspaceTable, WorkspaceToolbar } from './shared/AdminWorkspacePrimitives';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Plus, Search, Trash2, User, X } from 'lucide-react';
import {
  deleteClient,
  saveClient,
  syncClientDisplayNameOnOrders,
} from '../../services/firestoreService';
import { formatDateTime, formatVnd } from '../../lib/utils';
import {
  CLIENT_TIERS,
  ClientRecord,
  ClientTier,
  FIELD_LIMITS,
  OrderRecord,
} from '../../types/domain';

function splitSchoolAndMajor(raw?: string): { school: string; major: string } {
  const text = (raw || '').trim();
  if (!text) return { school: '', major: '' };
  const sep = text.includes(' · ')
    ? ' · '
    : text.includes(' / ')
      ? ' / '
      : text.includes(' - ')
        ? ' - '
        : null;
  if (!sep) return { school: text, major: '' };
  const parts = text.split(sep);
  return {
    school: (parts[0] || '').trim(),
    major: parts.slice(1).join(' · ').trim(),
  };
}

interface ClientsCrmViewProps {
  clients: ClientRecord[];
  orders: OrderRecord[];
  onToast: (msg: string) => void;
}

export function ClientsCrmView({
  clients,
  orders,
  onToast,
}: ClientsCrmViewProps) {
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | ClientTier>('all');
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ClientRecord | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [zaloNumber, setZaloNumber] = useState('');
  const [socialLink, setSocialLink] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const [majorName, setMajorName] = useState('');
  const [tier, setTier] = useState<ClientTier>('new');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [clientToDelete, setClientToDelete] = useState<ClientRecord | null>(null);
  const [deletingClient, setDeletingClient] = useState(false);

  useEffect(() => {
    if (!showForm && !clientToDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (clientToDelete && !deletingClient) {
        setClientToDelete(null);
      } else if (showForm && !saving) {
        setShowForm(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showForm, saving, clientToDelete, deletingClient]);

  const openNew = () => {
    setEditing(null);
    setDisplayName('');
    setZaloNumber('');
    setSocialLink('');
    setSchoolName('');
    setMajorName('');
    setTier('new');
    setNotes('');
    setShowForm(true);
  };

  const openEdit = (c: ClientRecord) => {
    const parsed = splitSchoolAndMajor(c.schoolMajor);
    setEditing(c);
    setDisplayName(c.displayName);
    setZaloNumber(c.zaloNumber || '');
    setSocialLink(c.socialLink || '');
    setSchoolName(parsed.school);
    setMajorName(parsed.major);
    setTier(c.tier);
    setNotes(c.notes || '');
    setShowForm(true);
  };

  const clientStats = useMemo(() => {
    const map = new Map<
      string,
      { count: number; totalSpent: number; debt: number }
    >();
    for (const o of orders) {
      if (o.orderStatus === 'cancelled') continue;
      const cur = map.get(o.clientId) || { count: 0, totalSpent: 0, debt: 0 };
      cur.count += 1;
      cur.totalSpent += o.paidAmount;
      cur.debt += Math.max(0, o.totalAmount - o.paidAmount);
      map.set(o.clientId, cur);
    }
    return map;
  }, [orders]);

  const filtered = useMemo(() => {
    return clients.filter((c) => {
      if (tierFilter !== 'all' && c.tier !== tierFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.displayName.toLowerCase().includes(q) ||
        (c.zaloNumber || '').toLowerCase().includes(q) ||
        (c.socialLink || '').toLowerCase().includes(q) ||
        (c.schoolMajor || '').toLowerCase().includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
      );
    });
  }, [clients, tierFilter, search]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setSaving(true);
    try {
      const combinedSchoolMajor = [schoolName.trim(), majorName.trim()]
        .filter(Boolean)
        .join(' · ')
        .slice(0, FIELD_LIMITS.schoolMax);
      const trimmedDisplayName = displayName.trim();
      await saveClient(
        {
          displayName: trimmedDisplayName,
          zaloNumber: zaloNumber.trim(),
          socialLink: socialLink.trim(),
          schoolMajor: combinedSchoolMajor,
          tier,
          notes: notes.trim(),
        },
        editing?.id,
        editing?.createdAt
      );
      if (editing && editing.displayName.trim() !== trimmedDisplayName) {
        try {
          await syncClientDisplayNameOnOrders(editing.id, trimmedDisplayName, orders);
        } catch {
          onToast('Đã lưu hồ sơ khách, nhưng chưa đồng bộ kịp tên trên các đơn cũ.');
          setShowForm(false);
          return;
        }
      }
      onToast(editing ? 'Đã cập nhật hồ sơ khách.' : 'Đã thêm khách hàng mới.');
      setShowForm(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Lưu khách hàng thất bại.');
    } finally {
      setSaving(false);
    }
  };

  const requestDeleteClient = (c: ClientRecord) => {
    const linkedOrdersCount = orders.filter((o) => o.clientId === c.id).length;
    if (linkedOrdersCount > 0) {
      onToast(
        `Khách hàng "${c.displayName}" đang có ${linkedOrdersCount} đơn hàng liên kết, không thể xóa.`
      );
      return;
    }
    setClientToDelete(c);
  };

  const confirmDeleteClient = async () => {
    if (!clientToDelete) return;
    const linkedOrdersCount = orders.filter(
      (o) => o.clientId === clientToDelete.id
    ).length;
    if (linkedOrdersCount > 0) {
      onToast(
        `Khách hàng "${clientToDelete.displayName}" đang có ${linkedOrdersCount} đơn hàng liên kết, không thể xóa.`
      );
      setClientToDelete(null);
      return;
    }
    setDeletingClient(true);
    try {
      await deleteClient(clientToDelete.id);
      onToast(`Đã xóa khách ${clientToDelete.displayName}`);
      setClientToDelete(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Xóa thất bại.');
    } finally {
      setDeletingClient(false);
    }
  };

  return (
    <div className="min-w-0 space-y-5 tabular-nums">
      <WorkspaceHeader title="Khách hàng"
        description="Tra cứu liên hệ, lịch sử đơn hàng và công nợ của từng khách."
        actions={<><button
          type="button"
          onClick={openNew}
          className="btn-press inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Thêm khách hàng
        </button></>}
      />

      <WorkspaceToolbar label="Tìm kiếm và lọc khách hàng">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Tìm khách hàng"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên, số Zalo, trường học..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
          />
        </div>

        <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
          {(['all', 'new', 'vip', 'watchlist'] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={tierFilter === key}
              onClick={() => setTierFilter(key)}
              className={`btn-press px-3 py-2 text-xs font-medium rounded-md whitespace-nowrap ${
                tierFilter === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {key === 'all'
                ? 'Tất cả'
                : CLIENT_TIERS.find((t) => t.key === key)?.label}
            </button>
          ))}
        </div>
      </WorkspaceToolbar>

      <SectionCard className="overflow-hidden" contentClassName="">
        {filtered.length === 0 ? (
          <EmptyState
            icon={User}
            title={clients.length ? 'Không tìm thấy khách hàng' : 'Chưa có khách hàng'}
            description={clients.length ? 'Thử đổi từ khóa hoặc chọn tất cả nhóm khách.' : 'Chọn “Thêm khách hàng” để lưu hồ sơ đầu tiên.'}
          />
        ) : (
          <WorkspaceTable label="Danh sách khách hàng" className="block lg:table">
              <thead className="hidden lg:table-header-group">
                <tr className="whitespace-nowrap border-b border-slate-100 bg-slate-50/70 text-xs text-slate-600 [&>th]:px-4 [&>th]:py-3 [&>th]:font-medium">
                  <th>Khách hàng</th>
                  <th>Trường và ngành</th>
                  <th>Phân loại</th>
                  <th className="text-right">Lịch sử đơn</th>
                  <th className="text-right">Đã thu</th>
                  <th className="text-right">Công nợ</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="block divide-y divide-slate-100 lg:table-row-group">
                {filtered.map((c) => {
                  const st = clientStats.get(c.id) || { count: 0, totalSpent: 0, debt: 0 };
                  const { school, major } = splitSchoolAndMajor(c.schoolMajor);
                  const tierLabel = CLIENT_TIERS.find((t) => t.key === c.tier)?.label || c.tier;
                  const expanded = historyId === c.id;
                  return (
                    <Fragment key={c.id}>
                      <tr className="grid grid-cols-2 items-center gap-x-3 gap-y-2 p-4 hover:bg-slate-50/50 lg:table-row lg:[&>td]:px-4 lg:[&>td]:py-3">
                        <td className="col-span-2 min-w-0 lg:max-w-56">
                          <div className="font-medium text-slate-900 [overflow-wrap:anywhere]">{c.displayName}</div>
                          <div className="mt-0.5 text-xs text-slate-600 [overflow-wrap:anywhere]">
                            {c.zaloNumber || c.socialLink || 'Chưa có liên hệ'}
                          </div>
                        </td>
                        <td className="col-span-2 text-xs text-slate-600 [overflow-wrap:anywhere]">
                          <div className="font-medium text-slate-800">{school || '—'}</div>
                          {major && <div className="mt-0.5">{major}</div>}
                        </td>
                        <td>
                          <StatusBadge tone={c.tier === 'vip' ? 'success' : c.tier === 'watchlist' ? 'warning' : 'neutral'}>
                            {tierLabel}
                          </StatusBadge>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            disabled={!st.count}
                            aria-expanded={expanded}
                            aria-label={`${expanded ? 'Ẩn' : 'Xem'} lịch sử đơn của ${c.displayName}`}
                            onClick={() => setHistoryId(expanded ? null : c.id)}
                            className="min-h-9 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-[#12489B] hover:bg-slate-100 disabled:text-slate-500"
                          >
                            {expanded ? 'Ẩn lịch sử' : `${st.count} đơn`}
                          </button>
                        </td>
                        <td className="text-sm text-slate-800 [overflow-wrap:anywhere] lg:whitespace-nowrap lg:text-right">
                          <span className="block text-xs text-slate-500 lg:hidden">Đã thu</span>
                          {formatVnd(st.totalSpent)}
                        </td>
                        <td className={`text-right text-sm [overflow-wrap:anywhere] lg:whitespace-nowrap ${st.debt > 0 ? 'text-rose-700' : 'text-slate-600'}`}>
                          <span className="block text-xs text-slate-500 lg:hidden">Công nợ</span>
                          {formatVnd(st.debt)}
                        </td>
                        <td className="col-span-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button type="button" onClick={() => openEdit(c)} aria-label={`Sửa hồ sơ ${c.displayName}`}
                              className="btn-press min-h-10 rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-100">
                              Sửa
                            </button>
                            <button type="button" onClick={() => requestDeleteClient(c)} aria-label={`Xóa hồ sơ ${c.displayName}`}
                              className="btn-press inline-flex size-10 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700">
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="block bg-slate-50/70 lg:table-row">
                          <td colSpan={7} className="block px-4 py-3 lg:table-cell">
                            <h3 className="text-xs font-semibold text-slate-700">Lịch sử đơn theo hạn giao</h3>
                            <ul className="mt-2 max-h-56 divide-y divide-slate-200/70 overflow-y-auto">
                              {orders
                                .filter((o) => o.clientId === c.id && o.orderStatus !== 'cancelled')
                                .sort((a, b) => b.deadlineAt - a.deadlineAt)
                                .map((o) => (
                                  <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-xs">
                                    <span className="font-medium text-slate-800">#{o.orderCode}</span>
                                    <span className="min-w-0 flex-auto break-words text-slate-700">{o.subject}</span>
                                    <span className="text-slate-500">{formatDateTime(o.deadlineAt)}</span>
                                    <span className="font-medium text-slate-800">{formatVnd(o.totalAmount)}</span>
                                  </li>
                                ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
          </WorkspaceTable>
        )}
      </SectionCard>

      {/* Modal Form */}
      {showForm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="crm-editor-title"
          onClick={() => {
            if (!saving) setShowForm(false);
          }}
          className="modal-backdrop fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white border border-slate-200 rounded-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-[0_24px_60px_rgb(15,23,42,0.2)]"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 id="crm-editor-title" className="text-base font-bold text-slate-900">
                {editing ? 'Chỉnh sửa khách hàng' : 'Thêm khách hàng mới'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                aria-label="Đóng"
                className="btn-press p-2.5 text-slate-600 hover:text-slate-900 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Tên / Nickname *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.clientNameMax}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Số Zalo
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.zaloMax}
                    value={zaloNumber}
                    onChange={(e) => setZaloNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Phân loại
                  </label>
                  <select
                    value={tier}
                    onChange={(e) => setTier(e.target.value as ClientTier)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                  >
                    {CLIENT_TIERS.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Link MXH (Facebook / IG)
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.socialLinkMax}
                  value={socialLink}
                  onChange={(e) => setSocialLink(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Trường học
                </label>
                <input
                  type="text"
                  maxLength={80}
                  placeholder="VD: Đại học Ngoại thương (FTU)"
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Tên ngành / Chuyên ngành
                </label>
                <input
                  type="text"
                  maxLength={76}
                  placeholder="VD: Kinh tế đối ngoại / International Business"
                  value={majorName}
                  onChange={(e) => setMajorName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Ghi chú về khách
                </label>
                <textarea
                  rows={2}
                  maxLength={FIELD_LIMITS.clientNotesMax}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="btn-press px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-press px-4 py-2 text-xs font-medium bg-[#12489B] text-white rounded-lg hover:bg-[#0B2559] disabled:opacity-45"
              >
                {saving ? 'Đang lưu...' : 'Lưu khách hàng'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Delete Client Two-Step Confirmation Modal */}
      {clientToDelete && (() => {
        const linkedCount = orders.filter((o) => o.clientId === clientToDelete.id).length;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Xác nhận xóa khách hàng"
            className="modal-backdrop fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => {
              if (!deletingClient) setClientToDelete(null);
            }}
          >
            <div
              className="modal-panel bg-white border border-red-200 rounded-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto p-4 sm:p-6 space-y-4 shadow-[0_24px_60px_rgb(15,23,42,0.22)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-red-100 text-[#DC2626] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Xác nhận xóa hồ sơ khách hàng
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Thao tác này sẽ xóa vĩnh viễn hồ sơ khách hàng khỏi danh sách CRM.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Khách hàng:</span>
                  <span className="font-bold text-slate-900">{clientToDelete.displayName}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Số đơn hàng liên kết:</span>
                  <span className="font-mono tabular-nums font-bold text-slate-800">{linkedCount} đơn</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deletingClient}
                  onClick={() => setClientToDelete(null)}
                  className="btn-press px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-zinc-200 rounded-xl disabled:opacity-50"
                >
                  Hủy bỏ
                </button>
                <button
                  type="button"
                  disabled={deletingClient}
                  onClick={() => void confirmDeleteClient()}
                  className="btn-press px-4 py-2 text-xs font-bold text-white bg-[#DC2626] hover:bg-red-700 rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{deletingClient ? 'Đang xóa...' : 'Xác nhận xóa'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
