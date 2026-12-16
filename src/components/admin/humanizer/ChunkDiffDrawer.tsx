import { useEffect, useState } from 'react';
import { ArrowRight, Check, Pencil, RefreshCw, RotateCcw } from 'lucide-react';
import {
  HumanizeChunk,
  computeWordDiff,
  countWords,
} from '../../../lib/wordHumanizer';
import { ChunkResult } from './types';

interface ChunkDiffDrawerProps {
  chunk: HumanizeChunk;
  result: ChunkResult;
  totalChunks: number;
  isRunning: boolean;
  onRetryChunk: (chunkId: string) => void;
  onRevertChunk?: (chunkId: string) => void;
  onSaveManualEdit?: (chunkId: string, nextText: string) => void;
  onClose: () => void;
}

export function ChunkDiffDrawer({
  chunk,
  result,
  totalChunks,
  isRunning,
  onRetryChunk,
  onRevertChunk,
  onSaveManualEdit,
  onClose,
}: ChunkDiffDrawerProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(result.outputText);

  useEffect(() => {
    setEditing(false);
    setDraft(result.outputText);
  }, [chunk.id, result.outputText]);

  return (
    <div className="surface-enter max-w-[780px] mx-auto bg-white border border-zinc-200 rounded-xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-bold text-slate-900 flex items-center gap-2">
          <span>
            Đối chiếu thay đổi · Đoạn {chunk.chunkOrder}/{totalChunks}
          </span>
          <ArrowRight className="w-3.5 h-3.5 text-zinc-400" />
          <span className="font-mono text-zinc-500">
            {countWords(chunk.text)}w → {countWords(editing ? draft : result.outputText)}w
          </span>
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {!isRunning && onSaveManualEdit && !editing && (
            <button
              type="button"
              onClick={() => {
                setDraft(result.outputText);
                setEditing(true);
              }}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-zinc-100 text-slate-700 hover:bg-zinc-200 rounded-md"
            >
              <Pencil className="w-3 h-3" />
              <span>Sửa tay</span>
            </button>
          )}
          {!isRunning && onRevertChunk && result.outputText !== chunk.text && (
            <button
              type="button"
              onClick={() => onRevertChunk(chunk.id)}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-800 hover:bg-amber-100 rounded-md border border-amber-200"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Hoàn tác bản gốc</span>
            </button>
          )}
          {!isRunning && (
            <button
              type="button"
              onClick={() => onRetryChunk(chunk.id)}
              className="btn-press inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-blue-50 text-[#12489B] hover:bg-blue-100 rounded-md"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Chạy lại đoạn này</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="btn-press px-2 py-1 text-xs font-medium text-zinc-500 hover:text-slate-900"
          >
            Đóng
          </button>
        </div>
      </div>

      {editing ? (
        <div className="space-y-2.5">
          <textarea
            rows={5}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-full text-sm leading-relaxed bg-white border border-blue-300 rounded-lg p-3 focus:outline-none focus:ring-2 focus:ring-[#12489B]/20 focus:border-[#12489B]"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setDraft(result.outputText);
                setEditing(false);
              }}
              className="btn-press px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-slate-900"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={() => {
                const cleaned = draft.trim();
                if (!cleaned) return;
                onSaveManualEdit?.(chunk.id, cleaned);
                setEditing(false);
              }}
              className="btn-press inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-[#12489B] text-white hover:bg-[#0B2559] rounded-lg disabled:opacity-45"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Lưu chỉnh sửa</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="text-sm leading-relaxed bg-zinc-50 border border-zinc-200 rounded-lg p-3.5">
          {computeWordDiff(chunk.text, result.outputText).map((part, i) => {
            if (part.type === 'removed') {
              return (
                <del
                  key={i}
                  className="bg-red-100/80 text-[#DC2626] px-1 rounded mx-0.5"
                >
                  {part.value}
                </del>
              );
            }
            if (part.type === 'added') {
              return (
                <ins
                  key={i}
                  className="no-underline bg-emerald-100/90 text-[#16A34A] font-medium px-1 rounded mx-0.5"
                >
                  {part.value}
                </ins>
              );
            }
            return (
              <span key={i} className="text-slate-800 mx-0.5">
                {part.value}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
