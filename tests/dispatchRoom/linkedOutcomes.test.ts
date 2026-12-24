import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDispatchWritingPrompt} from '../../src/lib/dispatchRoom/writerPrompt';
import type {WriterSession} from '../../src/components/admin/writer/types';
const planning='Write two SMART goals for the company and show how they cascade from top management to departments and teams. Present both in a table.';
const plan='Choose four useful KPIs. You may use complaints, service time, budget variance, staff turnover, absenteeism or stock-outs. Recommend three practical actions for the next 90 days. Present an action-plan table and distinguish fiscal, staffing and directional responsibilities.';
const facts='Case study: Management at Cedar\nCedar is a fictional cooperative with 70 employees and three branches. It provides repairs for local residents. It has three departments: operations, finance and HR.\nCommunication problems cause repeated complaints and stock-outs. Cedar records staff turnover, service time and budget variance.\nRole\nAct as an adviser.\n'+planning+'\n'+plan;
const prompt=(n:number,brief=facts,goals='')=>buildDispatchWritingPrompt({writingLanguage:'English',dispatchBrief:{specialRules:[]},topic:'Cedar',instructions:'Analyse',contextFiles:[{name:'Brief.docx',content:brief},{name:'Management.docx',content:'POM Chapters 3 and 4\nStudent concept reference\nChapter 3: Planning\n| Mission | The reason the organisation exists. | Example. |'}],outline:[{title:'Planning',targetWords:400,guidanceNotes:planning,content:goals},{title:'Control',targetWords:500,guidanceNotes:plan,content:''}]} as unknown as WriterSession,n).userPrompt.split('Write from the perspective').at(-1)!;
test('use the case outcomes consistently for the goal cascade and the control plan',()=>{
 for(const n of [0,1]){
 const text=prompt(n);assert.match(text,/complaints/i);assert.match(text,/stock-outs/i);assert.match(text,/baseline/i);
 if(n){assert.match(text,/budget variance/i);assert.match(text,/staff turnover/i);assert.match(text,/day 90/i);assert.match(text,/fiscal.*staffing.*directional/is);}
 }
});
test('avoid assumptions about outcomes absent from the case or optional KPI list',()=>{
 assert.doesNotMatch(prompt(0,facts.replace('repeated complaints and stock-outs','slow decisions')),/stock-outs/i);
 assert.doesNotMatch(prompt(1,facts.replace(plan,'Discuss cost control.')),/day 90/i);
});

// Reproduces a lost control instruction when the earlier goal used a positive paraphrase.
test('keep four real measures when a prior goal names reliability, without inverting its target',()=>{
 const revised=facts.replaceAll('stock-outs','delivery delays');
 const control=prompt(1,revised,'| Goal | Target |\n|---|---|\n| Complaints | Reduce 12% |\n| Delivery reliability | Improve 12% |');
 assert.match(control,/delivery delays/i);assert.match(control,/reliability/i);assert.match(control,/not equivalent|not convert|never convert/i);
 assert.doesNotMatch(prompt(1,revised,'| Goal | Target |\n|---|---|\n| Sales | Increase 12% |'),/Exactly four KPI/);
});

test('focus case tasks on the actual brief and avoid duplicating glossary extracts or instructions',()=>{
 const section={title:'Planning',targetWords:400,guidanceNotes:'Evaluate the mission, vision, values and strategy problem in the case.\n'+planning,content:''};
 const s={writingLanguage:'English',dispatchBrief:{specialRules:[]},topic:'Cedar',instructions:'Use plain English.\n=== CHIEF DISPATCHER EXECUTION BLUEPRINT ===\nRepeat 500 irrelevant rules.',contextFiles:[{name:'Brief.docx',content:facts},{name:'Management.docx',content:'POM Chapters 3 and 4\nStudent concept reference\nChapter 3: Planning\n| Mission | The reason the organisation exists. | Example. |'}],outline:[section]} as unknown as WriterSession;
 const {userPrompt}=buildDispatchWritingPrompt(s,0);
 assert.match(userPrompt,/Use plain English/);assert.match(userPrompt,/Cedar records/);assert.match(userPrompt,/Mission/);
 assert.doesNotMatch(userPrompt,/Repeat 500| -> /);assert.equal(userPrompt.split('The reason the organisation exists.').length,2);
 assert.match(userPrompt,/avoidable (?:share|fraction)/i);assert.match(userPrompt,/shift/i);
 s.contextFiles.push({name:'Notes.txt',content:'A binding constraint on staffing.'} as never);
 assert.match(buildDispatchWritingPrompt(s,0).userPrompt,/binding constraint/);
});
test('optional list may follow table requirements within the same task',()=>{
 const later=facts.replace('KPIs. You may use','KPIs. Explain their purpose and formula.\nYou may use');
 assert.match(prompt(1,later),/Exactly four KPI rows/);
 assert.doesNotMatch(prompt(1,later.replace('You may use','\nRecommended Resources\nYou may use')),/Exactly four KPI rows/);
});
