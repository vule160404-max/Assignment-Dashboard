import {useState,useEffect,useRef} from 'react'
import {exportData, type Result} from '../../lib/surveySimulation'
const example=JSON.stringify({n:120,scale:5,seed:42,groups:[{code:'CL',means:[3.6,3.8,3.7,3.5],alpha:.78,min:.53}],quotas:{Q1:[30,50,40]}},null,2)
const fmt=(x:number)=>x.toFixed(4)
function download(name:string,text:string){
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/plain;charset=utf-8'}));a.download='SYNTHETIC-'+name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function diagnostics(r:Result){
 const rows=['SOURCE,Group,Item,TargetMean,Mean,SD,TargetAlpha,Alpha,TargetMinCITC,MinCITC,CITC,ScaleMeanIfDeleted,ScaleVarianceIfDeleted,AlphaIfDeleted']
 r.stats.forEach((g,j)=>g.items.forEach((x,i)=>{
 const t=r.spec.groups[j];rows.push(['SYNTHETIC',g.code,x.code,t.means[i],x.mean,x.sd,t.alpha,g.alpha,t.min,g.min,x.citc,x.deletedMean,x.deletedVariance,x.deletedAlpha].join(','))
 }))
 return rows.join('\r\n')
}
const btn='border border-blue-200 rounded-lg px-3 py-2 text-xs font-semibold text-blue-900 hover:bg-blue-50 disabled:opacity-50'
export function SurveySimulation(){
 const [text,setText]=useState(''),[error,fail]=useState(''),[busy,setBusy]=useState(false),[r,set]=useState<Result>()
 const ref=useRef<Worker|null>(null)
 useEffect(()=>()=>ref.current?.terminate(),[])
 function stop(){ref.current?.terminate();ref.current=null;setBusy(false)}
 function change(v:string){stop();setText(v);set(undefined);fail('')}
 function run(){
  change(text);setBusy(true)
  try{
   const worker=new Worker(new URL('../../lib/survey.worker.ts',import.meta.url),{type:'module'});ref.current=worker
   worker.onmessage=({data})=>{if(ref.current===worker){stop();set(data.result);fail(data.error||'')}}
   worker.onerror=()=>{if(ref.current===worker){stop();fail('Không thể chạy mô phỏng. Hãy tải lại trang.')}}
   worker.postMessage(text)
  }catch{stop();fail('Trình duyệt không hỗ trợ tác vụ nền.')}
 }
 return <section className="min-w-0 rounded-2xl border border-teal-200 bg-white p-5 space-y-3 text-xs text-slate-700">
 <h3 className="text-sm font-bold text-teal-900">Chạy ngược theo Mean &amp; Cronbach’s Alpha</h3>
 <p>Mô phỏng để kiểm thử, không khôi phục phiếu thật. Các nhóm được sinh độc lập. Chạy tại trình duyệt, không thay dữ liệu dự án.</p>
 <p>Nhập Markdown gồm cơ cấu mẫu, Alpha và Mean (Likert 5). Q1, Q2… và mã nhóm 1, 2… theo thứ tự trong bảng. Hoặc sửa JSON mẫu cho Likert 5/7. min là tương quan biến–tổng hiệu chỉnh thấp nhất.</p>
 <div className="flex flex-wrap gap-2"><label className={btn}>Chọn tệp .md / .json<input className="sr-only" type="file" accept=".md,.json,.txt" onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return;change('');if(f.size>500000)return fail('Tối đa 500 KB.');try{change(await f.text())}catch{fail('Không đọc được tệp.')}}}/></label><button type="button" className={btn} onClick={()=>change(example)}>Dùng mẫu JSON</button></div>
 <textarea aria-label="Bảng tổng hợp hoặc JSON" placeholder="Dán ba bảng hoặc chọn tệp…" className="w-full p-3 border rounded-lg font-mono text-xs" rows={5} value={text} onChange={e=>change(e.target.value)}/>
 <button type="button" disabled={!text.trim()} className="w-full bg-teal-800 text-white rounded-lg py-3 font-bold disabled:opacity-50" onClick={busy?stop:run}>{busy?'Dừng mô phỏng':'Chạy mô phỏng và đối chiếu'}</button>
 {error&&<p role="alert" className="text-red-700">{error}</p>}
 {r&&<div className="space-y-3 overflow-x-auto"><strong role="status">Mô phỏng · {r.rows.length} dòng × {r.headers.length} biến · Likert {r.spec.scale} · Seed {r.spec.seed}</strong>
 <p>Mục tiêu → kết quả. Kiểm tra sai lệch trước khi sử dụng. CSV có cột SOURCE đánh dấu SYNTHETIC.</p>
 {r.stats.map((g,j)=>{const t=r.spec.groups[j];const diff=t.alpha.toFixed(3)!==g.alpha.toFixed(3)||t.min.toFixed(3)!==g.min.toFixed(3)||g.items.some((x,i)=>x.mean.toFixed(2)!==t.means[i].toFixed(2))
 return <details key={g.code} className="border-t pt-2"><summary className="cursor-pointer leading-6"><b>{g.code}</b> · Mean {fmt(g.mean)} · Alpha {t.alpha} → {fmt(g.alpha)} · r nhỏ nhất {t.min} → {fmt(g.min)} · {diff?'Còn lệch':'Trong sai số làm tròn'}</summary>
 <table className="w-full text-right tabular-nums"><thead><tr><th>Biến</th><th>Mean đích</th><th>Mean</th><th>SD</th><th>r</th><th>α bỏ biến</th></tr></thead><tbody>{g.items.map((x,i)=><tr key={x.code}><td>{x.code}</td><td>{t.means[i]}</td>{[x.mean,x.sd,x.citc,x.deletedAlpha].map((a,h)=><td key={h}>{fmt(a)}</td>)}</tr>)}</tbody></table></details>})}
 <div className="flex flex-wrap gap-2"><button type="button" className={btn} onClick={()=>download('data.csv',exportData(r))}>CSV mô phỏng</button><button type="button" className={btn} onClick={()=>download('statistics.csv',diagnostics(r))}>CSV kiểm định</button><button type="button" className={btn} onClick={()=>change(JSON.stringify(r.spec,null,2))}>Sửa mục tiêu JSON</button></div></div>}
 </section>
}
