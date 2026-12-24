import { useState, useRef } from 'react';
import type { GeneratedDataChart } from '../../lib/dataLabCharts';
import { buildPrompt } from '../../lib/surveyPrompts';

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
    <section className="mx-auto max-w-3xl space-y-5 p-5 text-slate-800 dark:text-slate-100">
      <h2 className="text-xl font-semibold">Prompt mô phỏng dữ liệu khảo sát</h2>
      <p>Sao chép prompt và gửi cùng bảng hỏi, kết quả SPSS cho GPT hoặc Gemini. File Excel mô phỏng dùng để thử phân tích, không thể thay thế phiếu khảo sát gốc.</p>
      <label className="block">Yêu cầu riêng (tùy chọn)
        <textarea className="mt-2 block w-full rounded-lg border bg-transparent p-3" rows={3} value={context} onChange={e=>{setContext(e.target.value);setStatus('')}} placeholder="Ví dụ, giữ nguyên mã biến trong bảng hỏi và đối chiếu theo từng nhóm." />
      </label>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" className="rounded-lg bg-blue-700 px-4 py-2 text-white" onClick={copy}>Sao chép prompt</button>
        <a className="underline" download="Prompt-mo-phong.txt" href={'data:text/plain;charset=utf-8,'+encodeURIComponent(text)}>Tải TXT</a>
        <span role="status" className="text-sm">{status}</span>
      </div>
      <textarea aria-label="Nội dung prompt" className="w-full rounded-lg border bg-transparent p-4 text-sm leading-6" rows={15} ref={preview} readOnly value={text} />
    </section>
  );
}
