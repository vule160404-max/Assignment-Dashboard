import { Check, Copy, Download } from 'lucide-react';
import { useState, useRef } from 'react';
import type { GeneratedDataChart } from '../../lib/dataLabCharts';
import { buildPrompt } from '../../lib/surveyPrompts';
import { SectionCard, WorkspaceHeader } from './shared/AdminWorkspacePrimitives';

export interface DataLabAiWriterPayload {
  reportTitle: string;
  reportText: string;
  charts: GeneratedDataChart[];
}

export function DataLabView() {
  const [context, setContext] = useState('');
  const [status, setStatus] = useState('');
  const preview = useRef<HTMLTextAreaElement>(null);
  const text = buildPrompt(context);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      if (preview.current?.value === text) setStatus('Đã sao chép prompt.');
    } catch {
      preview.current?.focus();
      preview.current?.select();
      setStatus('Đã chọn nội dung. Nhấn Ctrl+C hoặc chọn Sao chép.');
    }
  }
  return (
    <section className="space-y-5 text-slate-800 tabular-nums">
      <WorkspaceHeader
        title="Prompt mô phỏng dữ liệu khảo sát"
        actions={
          <>
            <a
              className="btn-press inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium hover:bg-slate-50"
              download="Prompt-mo-phong.txt"
              href={'data:text/plain;charset=utf-8,' + encodeURIComponent(text)}
            >
              <Download className="size-4" /> Tải .txt
            </a>
            <button
              type="button"
              className="btn-press inline-flex items-center gap-2 rounded-lg bg-[#12489B] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B2559]"
              onClick={copy}
            >
              {status === 'Đã sao chép prompt.' ? <Check className="size-4" /> : <Copy className="size-4" />}
              Sao chép prompt
            </button>
          </>
        }
      />
      <SectionCard contentClassName="grid min-w-0 divide-y divide-slate-100 lg:grid-cols-[minmax(15rem,30%)_minmax(0,1fr)] lg:divide-x lg:divide-y-0">
        <div className="min-w-0 p-4 sm:p-6">
          <label className="block text-sm font-semibold" htmlFor="survey-prompt-context">
            Yêu cầu riêng <span className="font-normal text-slate-500">(tùy chọn)</span>
          </label>
          <textarea
            id="survey-prompt-context"
            className="mt-3 block w-full resize-y rounded-lg border border-slate-200 p-3 text-sm leading-6 focus:border-[#12489B] focus:outline-none focus:ring-2 focus:ring-blue-50"
            rows={4}
            value={context}
            onChange={(e) => { setContext(e.target.value); setStatus(''); }}
            placeholder="Ví dụ, giữ nguyên mã biến và đối chiếu theo từng nhóm."
          />
          <p className="mt-3 text-xs leading-5 text-slate-500">Gửi kèm bảng hỏi và kết quả SPSS. Dữ liệu mô phỏng chỉ dùng để thử phân tích.</p>
          <p role="status" className="mt-3 text-xs font-medium text-[#12489B]">{status}</p>
        </div>
        <div className="min-w-0 p-4 sm:p-6">
          <label htmlFor="survey-prompt-preview" className="text-sm font-semibold">Nội dung prompt</label>
          <textarea
            id="survey-prompt-preview"
            className="mt-3 block h-[52dvh] min-h-64 w-full resize-y rounded-lg bg-slate-50 p-4 text-sm leading-6 text-slate-700 focus-visible:outline-[#12489B]"
            ref={preview}
            readOnly
            value={text}
          />
        </div>
      </SectionCard>
    </section>
  );
}
