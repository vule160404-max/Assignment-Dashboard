import test from 'node:test';
import assert from 'node:assert/strict';
import {createMissionFromInput} from '../../src/lib/dispatchRoom/orchestrator';
import {createSessionFromWorkOrder,runAcademicWriterWorker} from '../../src/lib/dispatchRoom/specialistWorkers';
import type {DispatchApi} from '../../src/lib/dispatchRoom/dispatchApi';
const supportedCircuit='In an ideal circuit, a 6-ohm resistor is in series with a parallel pair of 12-ohm and 24-ohm resistors across a 28-volt source. Find source current and each branch current, then check power balance.';
const prompt=supportedCircuit+' Explain each voltage drop.';
test('supported topology bypasses model review',async()=>{const result=await run({prompt:supportedCircuit});assert.match(result.text,/16 V/);assert.match(result.text,/56 W/);assert.equal(result.calls.length,0);});
const original='Branch currents are 28/12 and 28/24 A. All calculations align.';
const corrected='Equivalent resistance is 14 ohms, so source current is 2 A. The parallel pair has 16 V across it, giving branch currents 4/3 A and 2/3 A. Total resistor power equals 56 W, matching source power.';
const calculations=[{expression:'12*24/(12+24)',value:8},{expression:'28/(6+8)',value:2},{expression:'28-2*6',value:16},{expression:'2^2*6+(4/3)^2*12+(2/3)^2*24',value:56}];
async function run(options:{prompt?:string;target?:number;responses?:unknown[];files?:boolean}={}) {
 const {workOrder,blackboard}=createMissionFromInput({prompt:options.prompt??prompt});
 const s=createSessionFromWorkOrder(workOrder,blackboard);s.writingLanguage='English';s.targetWordCount=options.target??100;
 s.outline=[{...s.outline[0],id:'short',title:'Answer',targetWords:s.targetWordCount,content:''}];
 if(options.files)s.contextFiles=[{id:'x',name:'source',content:'external'}] as any;
 blackboard.writerSession=s;const calls:Parameters<DispatchApi['callAi']>[0][]=[];
 const responses=options.responses??[{answer:corrected,calculations},{approved:true,content:corrected,calculations}];
 const api={generateSection:async()=>original,calibrateWordCount:async()=>{},callAi:async(args:Parameters<DispatchApi['callAi']>[0])=>{calls.push(args);const next=responses[calls.length-1];if(next instanceof Error)throw next;return JSON.stringify(next);}} as unknown as DispatchApi;
 return {text:(await runAcademicWriterWorker(workOrder,blackboard,api)).outline[0].content,calls};
}
test('writer independently derives then reviews the short answer',async()=>{const r=await run();assert.equal(r.text,corrected);assert.equal(r.calls.length,2);assert.ok(!r.calls[0].userPrompt.includes(original));assert.ok(r.calls[1].userPrompt.includes(original));});
test('only-if necessary condition is reviewed without inventing sufficiency',async()=>{const text='Meeting the necessary conditions does not establish acceptance; missing the fee rules acceptance out.';const r=await run({prompt:'An application is accepted only if the fee is paid. A paid; B did not. Decide both cases.',responses:[{answer:text,calculations:[]},{approved:true,content:text,calculations:[]}]});assert.equal(r.text,text);});
test('invalid arithmetic, malformed results, errors and rejected revisions retain the draft',async()=>{for(const responses of [[{answer:corrected,calculations:[{expression:'2+2',value:5}]}],[new Error('offline')],[{}],[{answer:corrected,calculations},{approved:false,content:corrected,calculations}],[{answer:corrected,calculations},{approved:true,content:corrected,calculations:[{expression:'16/0',value:0}]}]])assert.equal((await run({responses})).text,original);});
test('long work and attached sources bypass short review',async()=>{for(const options of [{target:500},{files:true},{prompt:'x '.repeat(1000)+'12'}]){const r=await run(options);assert.equal(r.text,original);assert.equal(r.calls.length,0);}});
import {numericExpression,validCalculations} from '../../src/lib/dispatchRoom/shortAnswerArithmetic';
test('numeric grammar evaluates precedence and rejects executable or incomplete input',()=>{
 for(const [source,want] of [['2+3*4',14],['(2+3)*4',20],['-2^2',-4],['2^-2',0.25],['2^3^2',512],['1e2/4',25]] as const)assert.equal(numericExpression(source),want);
 for(const source of ['1/0','1+','Math.random()','1;2','1 2','()','2**3'])assert.throws(()=>numericExpression(source));
 assert.equal(validCalculations([{expression:'4/3',value:1.33}],true),false);
 assert.equal(validCalculations([],true),false);
});
test('review failures after a valid solve preserve the original',async()=>{
 for(const review of [new Error('review unavailable'),{}, {approved:true,content:'',calculations}])assert.equal((await run({responses:[{answer:corrected,calculations},review]})).text,original);
});
test('a different numerical task uses its independent result',async()=>{
 const content='Three packets of seven tokens contain 21 tokens in total.';
 const rows=[{expression:'3*7',value:21}];
 assert.equal((await run({prompt:'There are 3 packets of 7 tokens each. Calculate the total.',responses:[{answer:content,calculations:rows},{approved:true,content,calculations:rows}]})).text,content);
});

test('formatting instructions preserve the problem but extra constraints must not be ignored',async()=>{
 const suffix=' Answer in plain English in about 100 words. Give the steps, units where relevant, a check and a conclusion. Use only the stated inputs.';
 const result=await run({prompt:supportedCircuit+suffix});assert.equal(result.calls.length,0);assert.match(result.text,/16 V/);
 const changed=await run({prompt:supportedCircuit+suffix+' Double the resistance.',responses:[{}]});assert.equal(changed.text,original);assert.equal(changed.calls.length,1);
});

import {runRubricAuditorWorker} from '../../src/lib/dispatchRoom/specialistWorkers';
test('audit challenges acceptance inferred from a necessary condition alone',async()=>{
 const premise='In a fictional game, holding a blue pass is necessary to enter the lab. No other entry rule is provided. Kim holds a blue pass and Sam does not. Decide for each player whether entry is guaranteed, impossible or undetermined and explain why.';
 for(const [claim,expectBlock] of [['For Kim, entry is **guaranteed** because the blue pass is necessary, and she possesses it.',true],['For Kim, entry is not guaranteed because possession is necessary but may not suffice.',false],['Kim meets the requirement. Entry is undetermined. Sam cannot enter.',false]] as const){
 const {workOrder,blackboard}=createMissionFromInput({prompt:premise});
 const s=createSessionFromWorkOrder(workOrder,blackboard);s.writingLanguage='English';s.targetWordCount=100;
 s.outline=[{...s.outline[0],id:'short',title:'Reasoning',targetWords:100,content:claim}];blackboard.writerSession=s;
 const {summary}=await runRubricAuditorWorker(workOrder,blackboard,{auditPaper:async()=>({issues:[]})} as unknown as DispatchApi);
 assert.equal((summary.blockers??[]).some(reason=>reason.includes('điều kiện cần')),expectBlock);
 }
});
test('review rejects an explicit contradiction between prose and verified arithmetic',async()=>{
 const rows=[{expression:'26+0.12*160',value:45.2}];
 const answer='The first total is 26 + 0.12 * 160 = 45.2 credits.';
 for(const claim of ['Cost = 26 + 0.12*160 = 44.8 credits.', 'Cost = 26 + 0.12 × 160 = 44.8 credits.', 'Check: 45.2 - 44 = 3.2 credits.']){
  const r=await run({responses:[{answer,calculations:rows},{approved:true,content:claim,calculations:rows}]});assert.equal(r.text,original);
 }
 const r=await run({responses:[{answer,calculations:rows},{approved:true,content:answer,calculations:rows}]});assert.equal(r.text,answer);
});
test('numeric parser consumes every input character and disallows nonfinite intermediate values',()=>{
 for(const s of ['e2','3e','4+e2','2+3e+','1/1e999','(1/0)^0'])assert.throws(()=>numericExpression(s),s);
});
test('a rejected calculation table gets one independent retry before review',async()=>{
 const rejected={answer:'Invalid candidate',calculations:[{expression:'18*4',value:720}]};
 const r=await run({responses:[rejected,{answer:corrected,calculations},{approved:true,content:corrected,calculations}]});
 assert.equal(r.text,corrected);assert.equal(r.calls.length,3);assert.ok(!r.calls[1].userPrompt.includes(original));
 const stopped=await run({responses:[rejected,rejected,{answer:corrected,calculations}]});assert.equal(stopped.text,original);assert.equal(stopped.calls.length,2);
});
