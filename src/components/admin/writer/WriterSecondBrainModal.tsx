import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookMarked,
  Brain,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Download,
  EyeOff,
  FilePlus2,
  FolderOpen,
  FolderSync,
  Link2,
  Loader2,
  Pin,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  SecondBrainCategory,
  SecondBrainIndexSnapshot,
} from '../../../lib/secondBrain/types';
import {
  type VaultConnectionState,
  connectLocalObsidianDirectory,
  ingestVaultFromFileList,
  ingestVaultFromZipBlob,
  isFileSystemAccessSupported,
  pullSecondBrainIndexFromCloud,
  pushSecondBrainIndexToCloud,
  resyncConnectedObsidianDirectory,
  writeMarkdownNoteToConnectedDirectory,
  writeStarterFilesToConnectedDirectory,
} from '../../../lib/secondBrain/vaultConnector';
import { buildStarterObsidianVaultZipBlob } from '../../../lib/secondBrain/starterVault';
import { auditAndSanitizeDistilledNote } from '../../../lib/secondBrain/knowledgeSanitizer';
import { resolveSessionSecondBrainMatches } from '../../../lib/aiWriterClient';
import type { WriterSession } from './types';

export type SecondBrainModalTab = 'sync' | 'inspector' | 'distill';

interface WriterSecondBrainModalProps {
  isOpen: boolean;
  initialTab?: SecondBrainModalTab;
  onClose: () => void;
  session: WriterSession;
  indexSnapshot: SecondBrainIndexSnapshot;
  connectionState: VaultConnectionState;
  onIndexUpdated: (
    snapshot: SecondBrainIndexSnapshot,
    nextState?: VaultConnectionState
  ) => void;
  onUpdateSession: (updater: (prev: WriterSession) => WriterSession) => void;
  onDistillCurrentPaper: (
    targetCategory: 'exemplar' | 'framework' | 'method' | 'playbook'
  ) => Promise<{
    suggestedVaultPath: string;
    markdownContent: string;
    title: string;
  } | null>;
  distilling: boolean;
  onToast: (msg: string) => void;
}

const CATEGORY_LABELS: Record<SecondBrainCategory, string> = {
  moc: 'MOC',
  playbook: 'Playbook',
  framework: 'Khung lý thuyết',
  method: 'Phương pháp NCKH',
  university: 'Quy chuẩn Trường',
  source_pack: 'Nguồn chuẩn',
  exemplar: 'Mẫu đúc kết',
};

const CATEGORY_BADGE_STYLES: Record<SecondBrainCategory, string> = {
  moc: 'bg-slate-100 text-slate-700 border-slate-200',
  playbook: 'bg-blue-50 text-blue-700 border-blue-200',
  framework: 'bg-blue-50 text-[#12489B] border-blue-200',
  method: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  university: 'bg-amber-50 text-amber-800 border-amber-200',
  source_pack: 'bg-violet-50 text-violet-700 border-violet-200',
  exemplar: 'bg-rose-50 text-rose-700 border-rose-200',
};

export function WriterSecondBrainModal({
  isOpen,
  initialTab = 'sync',
  onClose,
  session,
  indexSnapshot,
  connectionState,
  onIndexUpdated,
  onUpdateSession,
  onDistillCurrentPaper,
  distilling,
  onToast,
}: WriterSecondBrainModalProps) {
  const [activeTab, setActiveTab] = useState<SecondBrainModalTab>(initialTab);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | SecondBrainCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [simulatedTarget, setSimulatedTarget] = useState<string>('outline');

  // Distill tab state
  const [distillCategory, setDistillCategory] = useState<
    'exemplar' | 'framework' | 'method' | 'playbook'
  >('exemplar');
  const [distilledPath, setDistilledPath] = useState('');
  const [distilledMarkdown, setDistilledMarkdown] = useState('');
  const [autoPushAfterSave, setAutoPushAfterSave] = useState(true);

  const distillPurityReport = useMemo(() => {
    if (!distilledMarkdown.trim()) return null;
    return auditAndSanitizeDistilledNote(distilledMarkdown);
  }, [distilledMarkdown]);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  const sbConfig = session.secondBrain || {
    enabled: true,
    pinnedNoteIds: [],
    mutedNoteIds: [],
  };

  const liveSimulation = useMemo(() => {
    if (simulatedTarget === 'outline') {
      return resolveSessionSecondBrainMatches(
        session,
        'outline',
        undefined,
        indexSnapshot
      );
    }
    const targetSec = (session.outline || []).find(
      (s) => s.id === simulatedTarget
    );
    const cue = targetSec
      ? `${targetSec.title}\n${targetSec.guidanceNotes || ''}`
      : undefined;
    return resolveSessionSecondBrainMatches(
      session,
      'body',
      cue,
      indexSnapshot
    );
  }, [session, simulatedTarget, indexSnapshot]);

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return indexSnapshot.notes.filter((note) => {
      if (categoryFilter !== 'all' && note.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        note.title,
        note.vaultPath,
        ...note.aliases,
        ...note.subjects,
        ...note.keywords,
        ...note.tags,
        ...note.universities,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [indexSnapshot.notes, categoryFilter, searchQuery]);

  if (!isOpen) return null;

  const fsaSupported = isFileSystemAccessSupported();

  const handleConnectLocalVault = async () => {
    setBusyAction('connect');
    try {
      const { snapshot, handleName } = await connectLocalObsidianDirectory(
        indexSnapshot
      );
      onIndexUpdated(snapshot, 'connected');
      onToast(
        `Đã kết nối Obsidian Vault "${handleName}" (${snapshot.noteCount} ghi chú, ${snapshot.chunkCount} phân đoạn).`
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        onToast(
          err instanceof Error
            ? err.message
            : 'Không thể kết nối thư mục Obsidian.'
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleResyncLocalVault = async (requestPerm = true) => {
    setBusyAction('resync');
    try {
      const res = await resyncConnectedObsidianDirectory(indexSnapshot, {
        requestPermission: requestPerm,
      });
      if (res.state === 'connected' && res.snapshot) {
        onIndexUpdated(res.snapshot, 'connected');
        onToast(
          `Đã đồng bộ lại Vault "${res.snapshot.vaultName}" (${res.snapshot.noteCount} ghi chú).`
        );
      } else if (res.state === 'needs_permission') {
        onToast('Cần cấp lại quyền đọc/ghi cho thư mục Obsidian.');
      } else {
        onToast('Chưa có thư mục Obsidian nào được kết nối.');
      }
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Lỗi khi đồng bộ lại Obsidian Vault.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleFolderFallbackChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusyAction('folder_import');
    try {
      const arr = Array.from(files).map((f) => ({
        name: f.name,
        webkitRelativePath: (f as File & { webkitRelativePath?: string })
          .webkitRelativePath,
        text: () => f.text(),
        lastModified: f.lastModified,
      }));
      const snapshot = await ingestVaultFromFileList(arr, indexSnapshot);
      onIndexUpdated(snapshot, 'connected');
      onToast(
        `Đã nhập thư mục "${snapshot.vaultName}" (${snapshot.noteCount} ghi chú).`
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Lỗi khi nhập thư mục Markdown.'
      );
    } finally {
      setBusyAction(null);
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleZipFallbackChange = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setBusyAction('zip_import');
    try {
      const vaultName = file.name.replace(/\.zip$/i, '') || 'ObsidianZipVault';
      const snapshot = await ingestVaultFromZipBlob(
        file,
        vaultName,
        indexSnapshot
      );
      onIndexUpdated(snapshot, 'connected');
      onToast(
        `Đã giải nén gói Vault "${snapshot.vaultName}" (${snapshot.noteCount} ghi chú).`
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Lỗi khi giải nén gói Vault .ZIP.'
      );
    } finally {
      setBusyAction(null);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const handleWriteStarterToLocal = async () => {
    setBusyAction('write_starter');
    try {
      const res = await writeStarterFilesToConnectedDirectory();
      if (res.snapshot) {
        onIndexUpdated(res.snapshot, 'connected');
      }
      onToast(`Đã ghi ${res.writtenCount} tệp Vault mẫu vào thư mục Obsidian.`);
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Không thể ghi Vault mẫu vào thư mục cục bộ.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadStarterZip = async () => {
    setBusyAction('download_starter');
    try {
      const blob = await buildStarterObsidianVaultZipBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'AssignMart-SecondBrain-Starter.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onToast('Đã tải xuống gói AssignMart-SecondBrain-Starter.zip.');
    } catch {
      onToast('Không thể tạo file ZIP Vault mẫu.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePushCloud = async () => {
    setBusyAction('cloud_push');
    try {
      const res = await pushSecondBrainIndexToCloud(indexSnapshot);
      if (res.ok) {
        onToast(
          `Đã đẩy chỉ mục (${indexSnapshot.noteCount} ghi chú) lên Cloudflare R2.`
        );
      } else {
        onToast(res.error || 'Đẩy chỉ mục lên Cloud R2 thất bại.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handlePullCloud = async () => {
    setBusyAction('cloud_pull');
    try {
      const res = await pullSecondBrainIndexFromCloud();
      if (res.ok && res.snapshot) {
        onIndexUpdated(res.snapshot, 'cloud_mirror');
        onToast(
          `Đã tải chỉ mục "${res.snapshot.vaultName}" (${res.snapshot.noteCount} ghi chú) từ Cloud R2.`
        );
      } else if (res.ok) {
        onToast('Cloud R2 hiện chưa có bản chỉ mục nào được lưu.');
      } else {
        onToast(res.error || 'Tải chỉ mục từ Cloud R2 thất bại.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const togglePinNote = (noteId: string) => {
    onUpdateSession((prev) => {
      const curr = prev.secondBrain || {
        enabled: true,
        pinnedNoteIds: [],
        mutedNoteIds: [],
      };
      const isPinned = curr.pinnedNoteIds.includes(noteId);
      const nextPinned = isPinned
        ? curr.pinnedNoteIds.filter((id) => id !== noteId)
        : [...curr.pinnedNoteIds, noteId];
      const nextMuted = curr.mutedNoteIds.filter((id) => id !== noteId);
      return {
        ...prev,
        secondBrain: {
          ...curr,
          pinnedNoteIds: nextPinned,
          mutedNoteIds: nextMuted,
        },
      };
    });
  };

  const toggleMuteNote = (noteId: string) => {
    onUpdateSession((prev) => {
      const curr = prev.secondBrain || {
        enabled: true,
        pinnedNoteIds: [],
        mutedNoteIds: [],
      };
      const isMuted = curr.mutedNoteIds.includes(noteId);
      const nextMuted = isMuted
        ? curr.mutedNoteIds.filter((id) => id !== noteId)
        : [...curr.mutedNoteIds, noteId];
      const nextPinned = curr.pinnedNoteIds.filter((id) => id !== noteId);
      return {
        ...prev,
        secondBrain: {
          ...curr,
          pinnedNoteIds: nextPinned,
          mutedNoteIds: nextMuted,
        },
      };
    });
  };

  const handleRunDistill = async () => {
    const res = await onDistillCurrentPaper(distillCategory);
    if (res) {
      setDistilledPath(res.suggestedVaultPath);
      setDistilledMarkdown(res.markdownContent);
    }
  };

  const handleSaveDistilledNote = async () => {
    if (!distilledPath.trim() || !distilledMarkdown.trim()) {
      onToast('Vui lòng tạo hoặc nhập đường dẫn và nội dung Markdown trước khi lưu.');
      return;
    }
    const check = auditAndSanitizeDistilledNote(distilledMarkdown);
    if (!check.ok) {
      onToast(`Chưa thể lưu vì còn dữ liệu bài làm cụ thể hoặc thiếu YAML: ${check.errors[0]}`);
      return;
    }
    setBusyAction('save_distill');
    try {
      const { savedToDisk, updatedSnapshot } =
        await writeMarkdownNoteToConnectedDirectory(
          distilledPath.trim(),
          check.sanitizedMarkdown
        );
      onIndexUpdated(updatedSnapshot);
      if (autoPushAfterSave) {
        const cloudRes = await pushSecondBrainIndexToCloud(updatedSnapshot);
        if (!cloudRes.ok) {
          onToast(
            savedToDisk
              ? `Đã lưu thẳng vào Obsidian Vault (Cloud R2 báo: ${cloudRes.error}).`
              : `Đã tải tệp .md về máy (Cloud R2 báo: ${cloudRes.error}).`
          );
          return;
        }
      }
      onToast(
        savedToDisk
          ? `Đã lưu thẳng "${distilledPath}" vào Obsidian Vault & cập nhật chỉ mục.`
          : `Đã tải tệp .md về máy & cập nhật chỉ mục cục bộ.`
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Không thể lưu ghi chú đúc kết.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const statusBadge =
    connectionState === 'connected'
      ? { label: 'Đã kết nối Local Vault', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
      : connectionState === 'needs_permission'
      ? { label: 'Cần cấp lại quyền đọc/ghi', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
      : connectionState === 'cloud_mirror'
      ? { label: 'Đang dùng bản đồng bộ Cloud R2', cls: 'bg-blue-50 text-[#12489B] border-blue-200' }
      : { label: 'Đang dùng Starter Vault tích hợp', cls: 'bg-zinc-100 text-zinc-700 border-zinc-200' };

  return createPortal(
    <div className="modal-backdrop fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#0B2559] to-[#12489B] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <Brain className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-bold truncate">
                Bộ não thứ 2 — Obsidian Academic Second Brain
              </h2>
              <p className="text-[11.5px] text-white/75 truncate">
                Vault: {indexSnapshot.vaultName} · {indexSnapshot.noteCount} ghi chú ·{' '}
                {indexSnapshot.chunkCount} phân đoạn H2
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="px-5 pt-3 bg-zinc-50 border-b border-zinc-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {(
            [
              { id: 'sync', label: '1. Kết nối Obsidian & Cloud R2', icon: FolderSync },
              {
                id: 'inspector',
                label: `2. Kho tri thức & Khớp Đề Tài (${liveSimulation.matchedNoteIds.length})`,
                icon: Search,
              },
              { id: 'distill', label: '3. Đúc kết lưu về Obsidian', icon: FilePlus2 },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3.5 py-2 text-[12px] font-semibold rounded-t-lg border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  active
                    ? 'border-[#12489B] text-[#0B2559] bg-white'
                    : 'border-transparent text-zinc-600 hover:text-[#12489B]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* TAB 1: SYNC */}
          {activeTab === 'sync' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 text-[11px] font-semibold rounded-full border ${statusBadge.cls}`}
                    >
                      {statusBadge.label}
                    </span>
                    <span className="text-[11.5px] text-zinc-500">
                      Cập nhật:{' '}
                      {new Date(indexSnapshot.syncedAt).toLocaleString('vi-VN')}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-zinc-700">
                    Mọi ghi chú hợp lệ trong Vault (trừ <code>.obsidian/</code>,{' '}
                    <code>_templates/</code>, <code>draft</code>) được băm theo H2 và truy
                    xuất tự động theo đề tài + từng mục dàn ý.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right px-3 py-1.5 rounded-lg bg-white border border-zinc-200">
                    <div className="text-[10.5px] text-zinc-500">Ghi chú / Chunks</div>
                    <div className="text-[14px] font-bold text-[#0B2559]">
                      {indexSnapshot.noteCount} / {indexSnapshot.chunkCount}
                    </div>
                  </div>
                </div>
              </div>

              {connectionState === 'needs_permission' && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-amber-900 text-[12.5px]">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>
                      Trình duyệt vừa khởi động lại — nhấn cấp lại quyền đọc/ghi 1 chạm để
                      tiếp tục đồng bộ 2 chiều với thư mục Obsidian cục bộ.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleResyncLocalVault(true)}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Cấp quyền & Đồng bộ lại</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Local Obsidian Desktop Connection */}
                <div className="rounded-xl border border-zinc-200 p-4 space-y-3 bg-white">
                  <div className="flex items-center gap-2 text-[#0B2559] font-bold text-[13.5px]">
                    <FolderOpen className="w-4 h-4 text-[#12489B]" />
                    <span>Kết nối Thư mục Obsidian trên máy (2 chiều)</span>
                  </div>
                  <p className="text-[12px] text-zinc-600 leading-relaxed">
                    Dùng File System Access API (Chrome / Edge): đọc trực tiếp các file{' '}
                    <code>.md</code> và cho phép lưu thẳng ghi chú đúc kết ngược về Obsidian
                    mà không cần cài plugin trung gian.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!fsaSupported || busyAction !== null}
                      onClick={() => void handleConnectLocalVault()}
                      className="px-3.5 py-2 rounded-xl bg-[#12489B] hover:bg-[#0B2559] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {busyAction === 'connect' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FolderOpen className="w-3.5 h-3.5" />
                      )}
                      <span>Kết nối Thư mục Obsidian Vault</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleResyncLocalVault(true)}
                      className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {busyAction === 'resync' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Đồng bộ lại thay đổi</span>
                    </button>
                  </div>

                  {/* Fallback for Safari / Firefox */}
                  <div className="pt-2 border-t border-zinc-100 space-y-2">
                    <div className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wide">
                      Phương án dự phòng (Safari / Firefox / Mobile)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        ref={folderInputRef}
                        type="file"
                        multiple
                        // @ts-expect-error webkitdirectory is non-standard HTML attribute supported by browsers
                        webkitdirectory=""
                        className="hidden"
                        onChange={(e) => void handleFolderFallbackChange(e.target.files)}
                      />
                      <input
                        ref={zipInputRef}
                        type="file"
                        accept=".zip"
                        className="hidden"
                        onChange={(e) => void handleZipFallbackChange(e.target.files)}
                      />
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => folderInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 text-[11.5px] font-semibold text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#12489B]" />
                        <span>Nhập thư mục (.md)</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => zipInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 text-[11.5px] font-semibold text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-1.5"
                      >
                        <Archive className="w-3.5 h-3.5 text-[#12489B]" />
                        <span>Nhập gói Vault (.ZIP)</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Cloud R2 Mirror & Starter Vault */}
                <div className="space-y-4">
                  <div className="rounded-xl border border-zinc-200 p-4 space-y-3 bg-white">
                    <div className="flex items-center gap-2 text-[#0B2559] font-bold text-[13.5px]">
                      <CloudUpload className="w-4 h-4 text-[#12489B]" />
                      <span>Đồng bộ đa thiết bị qua Cloud R2</span>
                    </div>
                    <p className="text-[12px] text-zinc-600 leading-relaxed">
                      Lưu bản chỉ mục JSON lên Cloudflare R2 (
                      <code>second-brain/global-vault-index.json</code>) để cả nhóm hoặc máy
                      khác tự động sử dụng chung Bộ não Obsidian mà không cần mở Obsidian cục bộ.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handlePushCloud()}
                        className="px-3.5 py-2 rounded-xl bg-[#0B2559] hover:bg-[#12489B] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {busyAction === 'cloud_push' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CloudUpload className="w-3.5 h-3.5" />
                        )}
                        <span>Đẩy chỉ mục lên Cloud R2</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handlePullCloud()}
                        className="px-3 py-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {busyAction === 'cloud_pull' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CloudDownload className="w-3.5 h-3.5" />
                        )}
                        <span>Tải chỉ mục từ Cloud R2</span>
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-zinc-200 p-4 space-y-2.5 bg-white">
                    <div className="flex items-center gap-2 text-[#0B2559] font-bold text-[13px]">
                      <BookMarked className="w-4 h-4 text-[#12489B]" />
                      <span>Khởi tạo Bộ Vault Học thuật Mẫu (13 ghi chú + 3 Templates)</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={connectionState !== 'connected' || busyAction !== null}
                        onClick={() => void handleWriteStarterToLocal()}
                        className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-[#12489B] hover:bg-blue-100 text-[11.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>Ghi cấu trúc Vault mẫu vào thư mục Obsidian</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleDownloadStarterZip()}
                        className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[11.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Tải Vault mẫu (.ZIP)</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: INSPECTOR & BROWSER */}
          {activeTab === 'inspector' && (
            <div className="space-y-4">
              {/* Toggle & Simulation Bar */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[12.5px] font-semibold text-[#0B2559]">
                  <input
                    type="checkbox"
                    checked={sbConfig.enabled !== false}
                    onChange={(e) =>
                      onUpdateSession((prev) => ({
                        ...prev,
                        secondBrain: {
                          enabled: e.target.checked,
                          pinnedNoteIds: prev.secondBrain?.pinnedNoteIds || [],
                          mutedNoteIds: prev.secondBrain?.mutedNoteIds || [],
                        },
                      }))
                    }
                    className="rounded border-zinc-300 text-[#12489B] focus:ring-[#12489B]"
                  />
                  <span>Tự động nạp Bộ não Obsidian vào bài viết này</span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] font-semibold text-zinc-600">
                    Mô phỏng truy xuất cho:
                  </span>
                  <select
                    value={simulatedTarget}
                    onChange={(e) => setSimulatedTarget(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-zinc-300 bg-white text-[12px] font-medium text-slate-800 max-w-xs"
                  >
                    <option value="outline">Toàn đề tài (Pha lập Dàn ý)</option>
                    {(session.outline || []).map((sec, idx) => (
                      <option key={sec.id} value={sec.id}>
                        Mục {idx + 1}: {sec.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Live Match Preview */}
              <div className="rounded-xl border border-zinc-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[13px] font-bold text-[#0B2559]">
                    Kết quả khớp thực tế ({liveSimulation.matchedChunks.length} chunks từ{' '}
                    {liveSimulation.matchedNoteIds.length} ghi chú ·{' '}
                    {liveSimulation.usedChars.toLocaleString('vi-VN')} ký tự)
                  </div>
                  {simulatedTarget !== 'outline' && (
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Vai trò mục: {liveSimulation.detectedSectionRole}
                    </span>
                  )}
                </div>

                {liveSimulation.matchedChunks.length === 0 ? (
                  <p className="text-[12px] text-zinc-500 italic">
                    Chưa có ghi chú nào vượt ngưỡng liên quan cho đề tài/mục này (hoặc Bộ não
                    Obsidian đang tắt). Bạn có thể Ghim bắt buộc (Pin) ghi chú mong muốn bên
                    dưới.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {liveSimulation.matchedChunks.map((chunk) => (
                      <div
                        key={chunk.chunkId}
                        className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5 space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                                CATEGORY_BADGE_STYLES[chunk.category]
                              }`}
                            >
                              {CATEGORY_LABELS[chunk.category]}
                            </span>
                            <span className="text-[12px] font-bold text-slate-800 truncate">
                              {chunk.noteTitle} — {chunk.heading}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono font-semibold text-[#12489B]">
                            score {chunk.score.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-zinc-500">
                          {chunk.viaWikilinkFrom && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 font-medium">
                              <Link2 className="w-3 h-3" />
                              1-hop từ {chunk.viaWikilinkFrom}
                            </span>
                          )}
                          <span>{chunk.matchReasons.join(' · ')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {liveSimulation.verifiedCitations.length > 0 && (
                  <div className="pt-2 border-t border-zinc-100 space-y-1">
                    <div className="text-[11px] font-bold text-violet-700 uppercase tracking-wide">
                      Trích dẫn học thuật xác thực ([OB1]..[OB
                      {liveSimulation.verifiedCitations.length}])
                    </div>
                    <ul className="space-y-1 text-[11.5px] text-zinc-700">
                      {liveSimulation.verifiedCitations.map((cit, idx) => (
                        <li key={cit} className="leading-snug">
                          <span className="font-mono font-bold text-violet-700 mr-1.5">
                            [OB{idx + 1}]
                          </span>
                          {cit}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Vault Notes Browser with Pin / Mute */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {(['all', 'playbook', 'framework', 'method', 'university', 'source_pack', 'exemplar', 'moc'] as const).map(
                      (cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setCategoryFilter(cat)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                            categoryFilter === cat
                              ? 'bg-[#12489B] text-white border-[#12489B]'
                              : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                          }`}
                        >
                          {cat === 'all' ? 'Tất cả' : CATEGORY_LABELS[cat]}
                        </button>
                      )
                    )}
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm ghi chú, từ khóa, môn học..."
                      className="w-full pl-8 pr-3 py-1.5 text-[12px] rounded-lg border border-zinc-200 focus:outline-none focus:border-[#12489B]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                  {filteredNotes.map((note) => {
                    const isPinned = sbConfig.pinnedNoteIds.includes(note.id);
                    const isMuted = sbConfig.mutedNoteIds.includes(note.id);
                    const isMatched = liveSimulation.matchedNoteIds.includes(note.id);
                    return (
                      <div
                        key={note.id}
                        className={`rounded-xl border p-3 flex flex-col justify-between gap-2 ${
                          isPinned
                            ? 'border-[#12489B] bg-blue-50/40'
                            : isMuted
                            ? 'border-zinc-200 bg-zinc-50 opacity-60'
                            : isMatched
                            ? 'border-emerald-200 bg-emerald-50/20'
                            : 'border-zinc-200 bg-white'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                                CATEGORY_BADGE_STYLES[note.category]
                              }`}
                            >
                              {CATEGORY_LABELS[note.category]}
                            </span>
                            {isMatched && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                                <CheckCircle2 className="w-3 h-3" />
                                Khớp
                              </span>
                            )}
                          </div>
                          <div className="text-[12.5px] font-bold text-slate-900 leading-snug">
                            {note.title}
                          </div>
                          <div className="text-[10.5px] text-zinc-500 truncate">
                            {note.vaultPath} · {note.chunks.length} H2 ·{' '}
                            {note.outgoingLinks.length} links
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 pt-1 border-t border-zinc-100">
                          <button
                            type="button"
                            onClick={() => togglePinNote(note.id)}
                            className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 border ${
                              isPinned
                                ? 'bg-[#12489B] text-white border-[#12489B]'
                                : 'bg-white text-zinc-700 border-zinc-200 hover:bg-blue-50 hover:text-[#12489B]'
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                            <span>{isPinned ? 'Đang ghim' : 'Ghim bắt buộc'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleMuteNote(note.id)}
                            className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-semibold inline-flex items-center justify-center gap-1 border ${
                              isMuted
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'bg-white text-zinc-600 border-zinc-200 hover:bg-rose-50 hover:text-rose-700'
                            }`}
                          >
                            <EyeOff className="w-3 h-3" />
                            <span>{isMuted ? 'Đang ẩn' : 'Bỏ qua bài này'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: DISTILL TO VAULT */}
          {activeTab === 'distill' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-3">
                <div className="text-[13px] font-bold text-[#0B2559]">
                  Đúc kết Kỹ năng & Phương pháp làm bài (Không lưu dữ liệu ca cụ thể)
                </div>
                <p className="text-[12px] text-zinc-600">
                  AI chỉ trích xuất <strong>kỹ năng phân tích, cách lập luận, ngưỡng kiểm định, bẫy chấm điểm &amp; khung bảng mẫu</strong> — lọc sạch tên sinh viên, mã đơn, tên công ty giả định, số liệu bài cụ thể và nguồn blog thiếu năm xuất bản.
                </p>

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={distillCategory}
                    onChange={(e) =>
                      setDistillCategory(
                        e.target.value as 'exemplar' | 'framework' | 'method' | 'playbook'
                      )
                    }
                    className="px-3 py-2 rounded-xl border border-zinc-300 bg-white text-[12px] font-semibold text-slate-800"
                  >
                    <option value="exemplar">06_Distilled_Exemplars (Mẫu lập luận & Bảng)</option>
                    <option value="framework">02_Theories_Frameworks (Khung lý thuyết)</option>
                    <option value="method">03_Research_Methods (Phương pháp NCKH)</option>
                    <option value="playbook">01_Writing_Playbooks (Playbook cấu trúc)</option>
                  </select>

                  <button
                    type="button"
                    disabled={distilling || busyAction !== null}
                    onClick={() => void handleRunDistill()}
                    className="px-4 py-2 rounded-xl bg-[#12489B] hover:bg-[#0B2559] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {distilling ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4 text-amber-300" />
                    )}
                    <span>
                      {distilling
                        ? 'AI đang đúc kết ghi chú...'
                        : 'AI Đúc kết tinh hoa từ bài đang mở'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11.5px] font-semibold text-zinc-700 mb-1">
                    Đường dẫn file trong Obsidian Vault
                  </label>
                  <input
                    type="text"
                    value={distilledPath}
                    onChange={(e) => setDistilledPath(e.target.value)}
                    placeholder="06_Distilled_Exemplars/Exemplar_Ten_De_Tai.md"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-[12.5px] font-mono focus:outline-none focus:border-[#12489B]"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] font-semibold text-zinc-700 mb-1">
                    Nội dung Markdown (YAML Frontmatter + [[wikilinks]])
                  </label>
                  <textarea
                    rows={12}
                    value={distilledMarkdown}
                    onChange={(e) => setDistilledMarkdown(e.target.value)}
                    placeholder="Nhấn nút 'AI Đúc kết tinh hoa từ bài đang mở' ở trên hoặc tự soạn ghi chú Markdown chuẩn YAML tại đây..."
                    className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-[12px] font-mono leading-relaxed focus:outline-none focus:border-[#12489B]"
                  />
                </div>
                {distillPurityReport && (
                  <div
                    className={`rounded-xl border p-3 text-[11.5px] space-y-1 ${
                      distillPurityReport.ok
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                        : 'border-rose-200 bg-rose-50/80 text-rose-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span>
                        {distillPurityReport.ok
                          ? 'Đạt chuẩn Tri thức thuần túy (chỉ chứa kỹ năng & cách làm bài, không lộ dữ liệu ca cụ thể).'
                          : `Phát hiện ${distillPurityReport.errors.length} điểm cần lọc trước khi lưu:`}
                      </span>
                      {distillPurityReport.sanitizedMarkdown !== distilledMarkdown.trim() && (
                        <button
                          type="button"
                          onClick={() => setDistilledMarkdown(distillPurityReport.sanitizedMarkdown)}
                          className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 text-[11px] font-semibold"
                        >
                          Khử mã đơn / ký hiệu nội bộ
                        </button>
                      )}
                    </div>
                    {distillPurityReport.errors.map((err) => (
                      <div key={err}>• {err}</div>
                    ))}
                    {distillPurityReport.warnings.map((warn) => (
                      <div key={warn} className="text-amber-800">
                        ! {warn}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-[12px] text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPushAfterSave}
                      onChange={(e) => setAutoPushAfterSave(e.target.checked)}
                      className="rounded border-zinc-300 text-[#12489B]"
                    />
                    <span>Tự động đẩy chỉ mục mới lên Cloud R2 sau khi lưu</span>
                  </label>
                  <button
                    type="button"
                    disabled={
                      busyAction !== null ||
                      !distilledPath.trim() ||
                      !distilledMarkdown.trim() ||
                      (distillPurityReport !== null && !distillPurityReport.ok)
                    }
                    onClick={() => void handleSaveDistilledNote()}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {busyAction === 'save_distill' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FilePlus2 className="w-4 h-4" />
                    )}
                    <span>
                      {connectionState === 'connected'
                        ? 'Lưu thẳng vào Obsidian Vault'
                        : 'Tải file .md & Cập nhật chỉ mục'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
