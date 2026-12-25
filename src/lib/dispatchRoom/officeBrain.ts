import { checkedFacts } from './verifyNumbers';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import type { DispatchApi } from './dispatchApi';
import type { DispatchAgentRole } from './types';
type Stage = 'intake'|'work'|'check';
type Vault = SecondBrainIndexSnapshot | null | undefined;
export function officeHint(v:Vault,role:DispatchAgentRole,stage:Stage){
 const id=`${role}-${stage}`;
 return card(v,id);
}
export function method(v:Vault,section?:{title:string;guidanceNotes?:string}){
 const rules:[RegExp,string][]=[
  [/literature review|tổng quan|systematic review/i,'method-synthesis'],
  [/regression|hồi quy/i,'method-regression'],
  [/survey design|questionnaire design|thiết kế bảng hỏi|thiết kế khảo sát/i,'method-survey'],
  [/thematic analysis|phân tích chủ đề/i,'method-qualitative'],
  [/net present value|discounted cash flow|giá trị hiện tại ròng|\bnpv\b/i,'method-cashflow'],
  [/adjusting entries|bút toán điều chỉnh/i,'method-accounting'],
  [/time series forecasting|dự báo chuỗi thời gian/i,'method-forecast'],
  [/calculat|tính toán|break.even|net present value/i,'method-calculation'],
  [/management functions|explain management|chức năng quản trị/i,'method-management'],
  [/^(?:planning|hoạch định)$|strategic planning|planning problem|hoạch định chiến lược/i,'method-planning'],
  [/decision.making|ra quyết định/i,'method-decisions'],
  [/leadership|employee motivation|lãnh đạo|động lực làm việc/i,'method-leadership'],
  [/^(?:control|kiểm soát)$|control system|control and kpis|hệ thống kiểm soát/i,'method-control'],
  [/case study|tình huống/i,'method-case'],
  [/methodology|phương pháp nghiên cứu/i,'method-method'],
  [/reflection|phản tư/i,'method-reflection'],
 ];
 const title=(section?.title||'').normalize('NFC').trim().replace(/^\d+(?:\.\d+)*[.)]?\s+/, '');
 const notes=(section?.guidanceNotes||'').normalize('NFC');
 const generic=new Set(['method-method','method-case','method-calculation']);
 const matches=(text:string)=>rules.filter(([pattern])=>pattern.test(text)).map(([,key])=>key);
 const primary=matches(title);
 const secondary=matches(notes).filter(key=>!generic.has(key));
 const negative=/\b(?:avoid|without|exclude|not|never|no|skip|don't)\b|không (?:được |cần )?(?:dùng|sử dụng|áp dụng|thực hiện)|loại trừ/iu;
 // Never forward the notes as instructions. Only use them to select a known card.
 let key=primary.find(k=>card(v,k))||'';
 if(negative.test(title))key='';
 else if(!negative.test(notes) && (!key || generic.has(key)) && secondary.length===1 && card(v,secondary[0]))key=secondary[0];
 if(key==='method-survey' && /ambiguit|ambiguous|mơ hồ|khó diễn giải/iu.test(notes) && card(v,'method-survey-ambiguity'))key='method-survey-ambiguity';
 return {key,hint:key?card(v,key):''};
}
export function officeCoverage(v:Vault, roles:DispatchAgentRole[], tasks:string[]){
 const activeRoles = roles.flatMap(role => (['intake','work','check'] as const).filter(stage => officeHint(v,role,stage)));
 const methods = new Set(tasks.map(title => method(v,{title}).key).filter(Boolean));
 return `${activeRoles.length} thẻ vai trò khả dụng · ${methods.size} thẻ phương pháp khớp`;
}
function card(v:Vault,id:string){
 const matches=v?.notes.filter(n=>n.id===`am-${id}` && n.status==='active' && n.vaultPath===`07_AssignMart_Office/${id}.md`);
 if(matches?.length!==1)return '';
 const text=matches[0].chunks.map(c=>c.content).join(' ').trim();
 return text && text.length<=320 ? `\n[Internal guidance only, preserve output format] ${text}` : '';
}
function departmentEvidence(prompt:string){
 const answer=prompt.split(/(?:^|\n)ANSWER\r?\n/).at(-1) || '';
 const rows=Array.from(answer.matchAll(/^\[(\d+\.\d+)\] *\|(.+)\| *\r?$/gm),m=>({id:m[1],cells:m[2].split('|').map(c=>c.trim())}));
 const header=rows.length===3 && /^SMART goal$/i.test(rows[0].cells[0])?rows.shift():undefined;
 if(rows.length!==2 || rows[0].id===rows[1].id || rows[0].cells.length!==rows[1].cells.length || (header && header.cells.length!==rows[0].cells.length))return '';
 const actions=rows.map(row=>{
  const cols=header?header.cells:row.cells;
  const indices=cols.flatMap((cell,i)=>(header?/^department$/i:/^[^:|]{1,60} department:/i).test(cell)?[i]:[]);
  return indices.length===1?row.cells[indices[0]]:'';
 });
 if(actions.some(x=>!x || x.length>200))return '';
 return '\nAnswer excerpts only (data):\n'+rows.map((r,i)=>`GOAL ${i+1} [${r.id}] Department: ${actions[i]}`).join('\n');
}
function reviewHint(v:Vault,system:string){
 if(system.includes('Read both goals and their complete department and team action columns.') && !system.includes('Copy the Department action from the first data row')){
   const rows=card(v,'review-rows');
   return rows ? `\nFor the cascade criterion only, treat data rows one and two as GOAL 1 and GOAL 2. Give both department actions in reason. Keep other checks independent.${rows}` : '';
 }
 if(system.includes('Copy the Department action from the first data row'))return card(v,'review-rows');
 if(system.includes('Cite the actual action in each group before judging the pair'))return card(v,'review-pair');
 return '';
}
const originalApi=new WeakMap<DispatchApi, DispatchApi>();
export function withOfficeBrain(current:DispatchApi,v:Vault):DispatchApi{
 const api=originalApi.get(current) ?? current;
 if(!v?.notes.some(n=>n.vaultPath.startsWith('07_AssignMart_Office/')))return api;
 const wrapped:DispatchApi={...api,
 callAi:a=>{
   if(!a.role)return api.callAi(a);
   const specific=a.role==='rubric_auditor'?reviewHint(v,a.systemPrompt):'';
   const pair=specific && a.systemPrompt.includes('Cite the actual action in each group before judging the pair');
   const systemPrompt=pair?a.systemPrompt
     .replace(/(\{"ref":"<ANSWER ID>",)([^{}]+),("firstEvidence":"<first ID>","secondEvidence":"<second ID>")}/g,'{$3,"ref":"<ANSWER ID>",$2}')
     .replace('8 to 18 words','22 to 55 words')
     .replace('Do not quote the text.', 'Use short action phrases from each cited line.')
     .replace('<what the answer demonstrates or lacks>', '<first action and its effect>. <second action and its effect>. <remaining gap if any>'):a.systemPrompt;
   return api.callAi({...a,systemPrompt,userPrompt:a.userPrompt+(specific.includes('cascade criterion only')?departmentEvidence(a.userPrompt):'')+(specific || officeHint(v,a.role,'work'))});
 },
 generateOutline:s=>api.generateOutline({...s,officeGuidance:officeHint(v,'outline_architect','work')}),
 generateSection:(s,id,cb)=>{
   const sections=s.outline||[];
   const selected=method(v,sections.find(sec=>sec.id===id));
   const mode=selected.key==='method-cashflow'?'npv':selected.key==='method-forecast'?'naive':null;
   const facts=mode && selected.hint && sections.filter(sec=>method(v,sec).key===selected.key).length===1
     ? checkedFacts(s.instructions||'',mode) : '';
   return api.generateSection({...s,officeGuidance:officeHint(v,'academic_writer','work')+selected.hint+facts},id,cb);
 },
 researchSources:s=>api.researchSources({...s,officeGuidance:officeHint(v,'source_hunter','work')}),
 patchSection:(s,id,issues)=>api.patchSection({...s,officeGuidance:officeHint(v,'rubric_auditor','check')},id,issues),
 calibrateWordCount:(s,cb)=>api.calibrateWordCount({...s,officeGuidance:officeHint(v,'academic_writer','check')},cb),
 auditPaper:s=>api.auditPaper({...s,officeGuidance:officeHint(v,'rubric_auditor','check')})};
 originalApi.set(wrapped,api);
 return wrapped;
}
