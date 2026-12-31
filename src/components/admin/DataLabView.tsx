import { useState, useRef } from 'react';
import type { GeneratedDataChart } from '../../lib/dataLabCharts';
import { buildPrompt } from '../../lib/surveyPrompts';
import { SectionCard, WorkspaceColumns, WorkspaceHeader } from './shared/AdminWorkspacePrimitives';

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
    <section className="space-y-4 text-slate-800">
      <WorkspaceHeader title="Prompt mô phỏng dữ liệu khảo sát" actions={<><a className="btn-press rounded-lg px-3 py-2 text-xs font-semibold text-[#12489B] transition-colors duration-150 hover:bg-[#EBF2FE]" download="Prompt-mo-phong.txt" href={'data:text/plain;charset=utf-8,'+encodeURIComponent(text)}>Tải TXT</a><button type="button" className="btn-press rounded-lg bg-[#12489B] px-3 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#0B2559]" onClick={copy}>Sao chép prompt</button></>} />
      <WorkspaceColumns aside={<SectionCard title="Tùy chỉnh prompt"><label className="block text-xs font-semibold" htmlFor="survey-prompt-context">Yêu cầu riêng (tùy chọn)</label><textarea id="survey-prompt-context" className="mt-2 block w-full rounded-lg border border-[#DCE5FA] p-3 text-sm" rows={4} value={context} onChange={e=>{setContext(e.target.value);setStatus('')}} placeholder="Ví dụ, giữ nguyên mã biến trong bảng hỏi và đối chiếu theo từng nhóm." /><p className="mt-3 text-xs leading-relaxed text-slate-600">Gửi prompt cùng bảng hỏi và kết quả SPSS cho GPT hoặc Gemini. File Excel mô phỏng dùng để thử phân tích, không thể thay thế phiếu khảo sát gốc.</p></SectionCard>}>
        <SectionCard title="Nội dung prompt" actions={<span role="status" className="text-xs text-[#12489B]">{status}</span>}><textarea aria-label="Nội dung prompt" className="min-h-96 w-full rounded-lg border border-[#DCE5FA] bg-[#F5F8FE] p-3 font-mono text-xs leading-6" rows={17} ref={preview} readOnly value={text} /></SectionCard>
      </WorkspaceColumns>
    </section>
  );
}
