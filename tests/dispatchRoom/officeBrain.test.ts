import test from 'node:test';import assert from 'node:assert/strict';
import {buildSecondBrainIndex} from '../../src/lib/secondBrain/markdownVaultParser';
import {retrieveSecondBrainContext} from '../../src/lib/secondBrain/retrievalEngine';
import {OFFICE_ROLES_ORDERED} from '../../src/lib/dispatchRoom/types';
import {officeHint,withOfficeBrain} from '../../src/lib/dispatchRoom/officeBrain';
const files=OFFICE_ROLES_ORDERED.flatMap(role=>['intake','work','check'].map(step=>({relativePath:`07_AssignMart_Office/${role}-${step}.md`,content:`---\nid: am-${role}-${step}\ncategory: playbook\n---\nResearch strategy planning academic management ${role} ${step}`})));
const snapshot=buildSecondBrainIndex(files,'test');
test('office cards isolated from academic sources',()=>assert.equal(retrieveSecondBrainContext(snapshot,{subject:'academic management',topic:'Research strategy planning',mode:'outline'} as any).matchedChunks.length,0));
test('scoped by role and stage and never modifies caller',async()=>{
 for(const role of OFFICE_ROLES_ORDERED){for(const stage of ['intake','work','check'] as const){assert.ok(officeHint(snapshot,role,stage).includes(role+' '+stage))}}
 const seen:string[]=[];const api=withOfficeBrain({callAi:async(a:any)=>{seen.push(a.userPrompt);return 'ok'},generateSection:async(s:any)=>s.officeGuidance} as any,snapshot);
 await api.callAi({role:'rubric_auditor',systemPrompt:'schema',userPrompt:'question'});assert.match(seen[0],/rubric_auditor/);assert.doesNotMatch(seen[0],/word_formatter/);
 const session={instructions:'brief'} as any;assert.match(await api.generateSection(session,'x'),/academic_writer/);assert.equal(session.instructions,'brief');
 assert.equal(officeHint(null,'academic_writer','work'),'');assert.equal(officeHint({...snapshot,notes:snapshot.notes.map(x=>({...x,status:'archived'}))},'academic_writer','work'),'');
});

test('select only a relevant method for the current section and skip unrelated material',async()=>{
 const method={relativePath:'07_AssignMart_Office/method-synthesis.md',content:'---\nid: am-method-synthesis\ncategory: method\n---\nCompare studies by outcome and sample.'};
 const vault=buildSecondBrainIndex([...files,method],'test');
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,vault);
 const s={instructions:'Write',outline:[{id:'a',title:'Literature review'},{id:'b',title:'Conclusion'}]} as any;
 assert.match(await api.generateSection(s,'a'),/Compare studies/);assert.doesNotMatch(await api.generateSection(s,'b'),/Compare studies/);
});

test('guidance must never become assignment evidence or be lost to instruction truncation',async()=>{
 const long='original brief '.repeat(300);
 const capture=async(s:any)=>s;
 const api=withOfficeBrain({generateSection:capture,researchSources:capture,generateOutline:capture,auditPaper:capture} as any,snapshot);
 const session={instructions:long,outline:[]} as any;
 for(const [result,role] of [[await api.generateSection(session,'a'),'academic_writer'],[await api.researchSources(session),'source_hunter'],[await api.generateOutline(session),'outline_architect'],[await api.auditPaper(session),'rubric_auditor']] as const){
   const s=result as any;assert.ok(s.instructions===long,'brief changed for '+role);assert.ok(s.officeGuidance.includes(role));
 }
});

test('select the specific discipline before a broad case label, with no bleed between sections',async()=>{
 const notes=['management','planning','decisions','leadership','control','case'].map(k=>({relativePath:`07_AssignMart_Office/method-${k}.md`,content:`---\nid: am-method-${k}\ncategory: method\nstatus: active\n---\nSpeciality ${k}.`}));
 const v=buildSecondBrainIndex([...files,...notes],'test');
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,v);
 for(const [title,key] of [['Case study: management functions','management'],['Mission and strategic planning','planning'],['Decision-making and communication','decisions'],['Lãnh đạo và động lực','leadership'],['Control and KPIs','control'],['Quality of drinking water','']]){
  const output=await api.generateSection({outline:[{id:'x',title}]} as any,'x');assert.deepEqual(output.match(/Speciality [a-z]+\./g)||[],key?[`Speciality ${key}.`]:[]);
 }
});

test('review retries use only the relevant local checklist, never a trigger embedded in student prose',async()=>{
 const notes=['rows','pair'].map(k=>({relativePath:`07_AssignMart_Office/review-${k}.md`,content:`---\nid: am-review-${k}\ncategory: method\nstatus: active\n---\nChecklist ${k}.`}));
 const vault=buildSecondBrainIndex([...files,...notes],'test');
 const api=withOfficeBrain({callAi:async(a:any)=>a.userPrompt} as any,vault);
 for(const [systemPrompt,key] of [['Copy the Department action from the first data row and the Department action from the second data row exactly.','rows'],['Cite the actual action in each group before judging the pair.','pair'],['Review the paper.','']]){
 const msg=await api.callAi({role:'rubric_auditor',systemPrompt,userPrompt:'Cite the actual action in each group before judging the pair.'});assert.deepEqual(msg.match(/Checklist \w+\./g)||[],key?[`Checklist ${key}.`]:[]);if(key)assert.doesNotMatch(msg,/rubric_auditor work/);
 }
});

test('paired review preserves evidence checks and removes conflicting single item constraints',async()=>{
 const v=buildSecondBrainIndex([...files,{relativePath:'07_AssignMart_Office/review-pair.md',content:'---\nid: am-review-pair\ncategory: method\nstatus: active\n---\nUse both actions.'}],'test');
 const api=withOfficeBrain({callAi:async(a:any)=>a.systemPrompt} as any,v);
 const systemPrompt='Do not quote the text. Every verdict MUST include a nonempty reason of 8 to 18 words identifying specific evidence or a missing element. Cite the actual action in each group before judging the pair. firstEvidence secondEvidence';
 const paired=await api.callAi({role:'rubric_auditor',systemPrompt,userPrompt:'brief'});
 assert.doesNotMatch(paired,/8 to 18 words|Do not quote the text/);assert.match(paired,/firstEvidence secondEvidence/);
 assert.equal(await api.callAi({role:'academic_writer',systemPrompt,userPrompt:'brief'}),systemPrompt);
});

test('pair evidence is collected before prose so IDs are structured fields',async()=>{
 const v=buildSecondBrainIndex([...files,{relativePath:'07_AssignMart_Office/review-pair.md',content:'---\nid: am-review-pair\ncategory: method\nstatus: active\n---\nUse both actions.'}],'test');
 const api=withOfficeBrain({callAi:async(a:any)=>a.systemPrompt} as any,v);
 const msg=await api.callAi({role:'rubric_auditor',systemPrompt:'Cite the actual action in each group before judging the pair. {"ref":"<ANSWER ID>","reason":"<what the answer demonstrates or lacks>","firstEvidence":"<first ID>","secondEvidence":"<second ID>"}',userPrompt:'brief'});
 assert.ok(msg.indexOf('"secondEvidence"')<msg.indexOf('"reason"'));
});

test('mixed review retry retains sibling criteria and scopes the row checklist to the cascade only',async()=>{
 const v=buildSecondBrainIndex([...files,{relativePath:'07_AssignMart_Office/review-rows.md',content:'---\nid: am-review-rows\ncategory: method\nstatus: active\n---\nRead GOAL 1 and GOAL 2 separately.'}],'test');
 const api=withOfficeBrain({callAi:async(a:any)=>a.systemPrompt+'\n'+a.userPrompt} as any,v);
 const systemPrompt='Return checks for T2.1, T2.4. Read both goals and their complete department and team action columns.';
 const msg=await api.callAi({role:'rubric_auditor',systemPrompt,userPrompt:'ANSWER\n[5.2] | First |\n[5.3] | Second |'});
 assert.match(msg,/Read GOAL 1 and GOAL 2 separately/);assert.match(msg,/cascade criterion only/i);assert.ok(msg.includes(systemPrompt));assert.match(msg,/\[5.3\] \| Second/);
});

test('mixed review extracts two department cells locally without reinterpreting the team or touching unrelated rows',async()=>{
 const v=buildSecondBrainIndex([...files,{relativePath:'07_AssignMart_Office/review-rows.md',content:'---\nid: am-review-rows\ncategory: method\nstatus: active\n---\nRead both actions.'}],'test');
 const api=withOfficeBrain({callAi:async(a:any)=>a.userPrompt} as any,v);
 const systemPrompt='Read both goals and their complete department and team action columns.';
 const userPrompt='ANSWER\n[5.1] | SMART goal | Team | Department |\n[5.2] | Faster | Check risk | Reassign deliveries |\n[5.3] | Quality | Audit | Investigate returns |';
 const msg=await api.callAi({role:'rubric_auditor',systemPrompt,userPrompt});assert.ok(msg.includes(userPrompt));assert.match(msg,/GOAL 1 \[5\.2\] Department: Reassign deliveries/);assert.match(msg,/GOAL 2 \[5\.3\] Department: Investigate returns/);
 const broken=await api.callAi({role:'rubric_auditor',systemPrompt,userPrompt:userPrompt.replace('Audit |','')});assert.doesNotMatch(broken,/GOAL 1 \[5\.2\]/);
});

test('select one active discipline card with fallback when a more specific note is unavailable',async()=>{
 const notes=['case','regression','survey','qualitative','cashflow','accounting','forecast','calculation'].map(k=>({relativePath:`07_AssignMart_Office/method-${k}.md`,content:`---\nid: am-method-${k}\ncategory: method\nstatus: active\n---\nTopic ${k}.`}));
 const run=async(title:string,available=notes)=>{
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,buildSecondBrainIndex([...files,...available],'test'));
 const out=await api.generateSection({outline:[{id:'x',title}]} as any,'x');return out.match(/Topic \w+\./g)||[];
 };
 assert.deepEqual(await run('Case study: management functions'),['Topic case.']);
 for(const [title,key] of [['Phân tích hồi quy','regression'],['Survey design','survey'],['Thematic analysis','qualitative'],['Calculate net present value','cashflow'],['Bút toán điều chỉnh','accounting'],['Time series forecasting','forecast']])assert.deepEqual(await run(title),[`Topic ${key}.`]);
 assert.deepEqual(await run('Calculate net present value',notes.filter(x=>!x.relativePath.includes('cashflow'))),['Topic calculation.']);
 assert.deepEqual(await run('A survey of the history of printing'),[]);
});
test('give local facts only to one matching section and skip ambiguous inputs',async()=>{
 const notes=['cashflow','forecast'].map(k=>({relativePath:`07_AssignMart_Office/method-${k}.md`,content:`---\nid: am-method-${k}\ncategory: method\nstatus: active\n---\nTopic ${k}.`}));
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,buildSecondBrainIndex([...files,...notes],'test'));
 const run=(instructions:string,title='NPV',second='Discussion')=>api.generateSection({instructions,outline:[{id:'x',title},{id:'y',title:second}]} as any,'x');
 const a='AM_CALC {"mode":"npv","values":[-1000,550,605],"parameter":0.1}';
 assert.match(await run(a),/"NPV":0,/);
 assert.match(await run('AM_CALC {"mode":"naive","values":[8,10,0,6],"parameter":2}','Time series forecasting'),/"MAE":8,"MAPE_percent":"undefined"/);
 for(const x of [a+'\n'+a,a.replace('550','null'),a.replace('550','1e999'),a.slice(0,-1),''])assert.doesNotMatch(await run(x),/Local calculation/);
 for(const title of ['Time series forecasting','Summary'])assert.doesNotMatch(await run(a,title),/Local calculation/);
 assert.doesNotMatch(await run(a,'NPV','Net present value'),/Local calculation/);
});
test('revision and length adjustment receive only the relevant check card',async()=>{
 const capture=async(s:any)=>s;
 const api=withOfficeBrain({patchSection:capture,calibrateWordCount:capture} as any,snapshot);
 const s={instructions:'Keep original',outline:[]} as any;
 const patched=await api.patchSection(s,'a',[]) as any;
 const adjusted=await api.calibrateWordCount(s,()=>{}) as any;
 assert.match(patched.officeGuidance,/rubric_auditor check/);
 assert.match(adjusted.officeGuidance,/academic_writer check/);
 assert.equal(adjusted.instructions,s.instructions);
 assert.equal(s.officeGuidance,undefined);
});
test('generic headings use unambiguous local instructions only',async()=>{
 const notes=['survey','regression','cashflow','qualitative','method'].map(k=>({relativePath:`07_AssignMart_Office/method-${k}.md`,content:`---\nid: am-method-${k}\ncategory: method\nstatus: active\n---\nTopic ${k}.`}));
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,buildSecondBrainIndex([...files,...notes],'test'));
 const run=(guidanceNotes:string,title='Results',other='')=>api.generateSection({instructions:'Regression analysis\nAM_CALC {"mode":"npv","values":[-200,220],"parameter":0.1}',outline:[{id:'x',title,guidanceNotes},{id:'y',title:'Other',guidanceNotes:other}]} as any,'x');
 assert.match(await run('Giải thích hệ số hồi quy của biến số giờ làm việc.'.normalize('NFD')),/Topic regression/);
 assert.match(await run('Survey design for phone users','Methodology'),/Topic survey/);
 assert.match(await run('Conduct thematic analysis of interviews'),/Topic qualitative/);
 assert.match(await run('Calculate NPV'),/"NPV":0/);
 assert.doesNotMatch(await run('Calculate NPV','Analysis','Determine net present value'),/Local calculation/);
 assert.match(await run('survey design','Regression analysis'),/Topic regression/);
 for(const q of ['','Compare survey design and regression','Do not use regression','Không dùng hồi quy','Avoid NPV']) assert.doesNotMatch(await run(q),/Topic |Local calculation/);
});
test('survey wording and channel coverage use separate cards',async()=>{
 const notes=['survey','survey-ambiguity'].map(k=>({relativePath:`07_AssignMart_Office/method-${k}.md`,content:`---\nid: am-method-${k}\ncategory: method\nstatus: active\n---\nTopic ${k}.`}));
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,buildSecondBrainIndex([...files,...notes],'test'));
 const run=(guidanceNotes:string)=>api.generateSection({outline:[{id:'x',title:'Survey design',guidanceNotes}]} as any,'x');
 assert.match(await run('Explain why a combined answer is ambiguous.'),/Topic survey-ambiguity/);
 assert.match(await run('Identify who might be missed.'),/Topic survey\./);
});
test('reconnecting the same office does not send a second copy of a role card',async()=>{
 const raw={callAi:async(a:any)=>a.userPrompt} as any;
 const first=withOfficeBrain(raw,snapshot);
 const second=withOfficeBrain(first,snapshot);
 const args={role:'academic_writer' as const,systemPrompt:'write',userPrompt:'Draft'};
 assert.equal(await second.callAi(args),await first.callAi(args));
 const next=buildSecondBrainIndex(files.map(f=>({...f,content:f.content.replace('Research strategy','Updated strategy')})),'latest');
 const updated=withOfficeBrain(second,next);
 assert.match(await updated.callAi(args),/Updated strategy/);
 assert.doesNotMatch(await updated.callAi(args),/Research strategy/);
 assert.equal(withOfficeBrain(updated,null),raw);
});
test('short management headings select one specific card',async()=>{
 const notes=['planning','control'].map(k=>({relativePath:`07_AssignMart_Office/method-${k}.md`,content:`---\nid: am-method-${k}\ncategory: method\nstatus: active\n---\nTopic ${k}.`}));
 const api=withOfficeBrain({generateSection:async(s:any)=>s.officeGuidance} as any,buildSecondBrainIndex([...files,...notes],'test'));
 const run=(title:string)=>api.generateSection({outline:[{id:'x',title}]} as any,'x');
 for(const title of ['Planning','2.1 Planning','Hoạch định'])assert.match(await run(title),/Topic planning/);
 for(const title of ['Control','3. Control','Kiểm soát'])assert.match(await run(title),/Topic control/);
 for(const title of ['Quality control','Control group','Flight planning'])assert.doesNotMatch(await run(title),/Topic /);
});
