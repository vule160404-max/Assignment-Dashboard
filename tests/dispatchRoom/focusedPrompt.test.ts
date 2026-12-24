import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDispatchWritingPrompt } from '../../src/lib/dispatchRoom/writerPrompt';
import type { WriterSession } from '../../src/components/admin/writer/types';
const chapters = [
 ['Management', ['Management','Planning','Organizing','Leading','Controlling']],
 ['Direction', ['Planning','Mission','Vision','Values','Strategic plan','Tactical plan','Operational plan','Action plan']],
 ['Decisions', ['Decision','Rational model','Nonrational model','Confirmation bias','Groupthink','Brainstorming']],
 ['Motivation', ['Motivation','Power','Outcomes']],
 ['Leadership', ['Leadership','Power','Expert','Referent','Legitimate','Manager and leader','Transactional leadership']],
 ['Control', ['Control process','Strategic control','Tactical control','Operational control','Feedforward control','Concurrent control','Feedback control']],
 ['Unrelated', ['Benefit','Specific','Other topic']],
] as const;
const handout = ['Methods Chapters 1 and 7','Student concept reference', ...chapters.flatMap(([label,terms],i)=>[
 `Chapter ${i+1} ${label}`, ...terms.map(term=>`| ${term} | ${term==='Expert'?'Power from useful knowledge and skill.':term==='Referent'?'Power from respect, trust and identification.':term==='Legitimate'?'Power from a formal position.':`A supplied definition of ${term.toLowerCase()} for ${label.toLowerCase()}.`} | Example: another company invented history. |`),
])].join('\n');
const sections = [
 ['Management cycle','Connect planning, organising, leading and controlling.'],
 ['Planning direction','Evaluate mission, vision and values. Apply strategic, tactical and operational planning.'],
 ['Decision-making','Compare rational and nonrational decision making, confirmation bias and groupthink. Use brainstorming.'],
 ['Leadership and power','Evaluate position power and personal power. Compare a manager and a leader. Apply transactional leadership and motivation.'],
 ['Control system','Explain the control process. Apply strategic, tactical and operational control plus feedforward, concurrent and feedback controls.'],
];
function session(): WriterSession {
 return {topic:'Harbour repair cooperative',instructions:'Preserve the safety constraint.',writingLanguage:'English',dispatchBrief:{specialRules:['Use editable tables.']}, contextFiles:[
 {name:'brief.txt',content:'Assignment Brief\n| Academic Year | Semester 2 |\n| Issue Date | Awaiting approval |\nCase study: Harbour repair cooperative\nThe cooperative has 37 technicians and two depots. Dispatch records recurring delays.\nRole\nAnalyse the case.\nRecommended Resources\nExample, A. (2025). Optional textbook.'},
 {name:'course.txt',content:handout}], outline:sections.map(([title,guidanceNotes])=>({title,guidanceNotes,content:'',targetWords:300}))} as unknown as WriterSession;
}
const definitions = (p:string)=>p.split('\n').filter(line=>line.startsWith('Concept source:')).join('\n');
const citation = (p:string)=>p.split('Do not reproduce arrows or a glossary.')[1] ?? '';
for (const [index,expected,excluded] of [
 [0,['Management','Planning','Organizing','Leading','Controlling'],['Mission','Power','Vision']],
 [1,['Mission','Vision','Values','Strategic plan','Tactical plan','Operational plan'],['Power','Organizing','Groupthink']],
 [2,['Decision','Rational model','Nonrational model','Confirmation bias','Groupthink','Brainstorming'],['Mission','Power','Organizing']],
 [3,['Leadership','Power','Expert','Referent','Legitimate','Manager and leader','Transactional leadership','Motivation'],['Mission','Organizing','Control process']],
 [4,['Control process','Strategic control','Tactical control','Operational control','Feedforward control','Concurrent control','Feedback control'],['Mission','Power','Organizing']],
] as [number,string[],string[]][]) {
 test(`section ${index+1} retrieves its concepts without unrelated fallback or a four-item citation cap`,()=>{
  const prompt=buildDispatchWritingPrompt(session(),index).userPrompt;
  for(const term of expected){ assert.ok(definitions(prompt).includes(`, ${term}.`),`missing evidence: ${term}`); assert.ok(citation(prompt).includes(`, ${term} ->`),`missing citation: ${term}`); }
  for(const term of excluded)assert.ok(!definitions(prompt).includes(`, ${term}.`),`unrelated evidence: ${term}`);
  assert.doesNotMatch(prompt,/another company invented history/);
 });
}
test('case facts and explicit rules survive while optional reading and administrative metadata are omitted',()=>{
 const s=session();s.instructions+='\nIssue Date must be reported when supplied.';
 const prompt=buildDispatchWritingPrompt(s,4).userPrompt;
 for(const text of ['37 technicians and two depots','recurring delays','Preserve the safety constraint.','Use editable tables.','Issue Date must be reported'])assert.ok(prompt.includes(text));
 assert.doesNotMatch(prompt,/Semester 2|Awaiting approval|Optional textbook/);
});
test('no matching section has no unrelated course glossary, while outline retains broad context',()=>{
 const s=session();s.outline[0].title='Accessibility';s.outline[0].guidanceNotes='Evaluate wheelchair access.';
 assert.equal(definitions(buildDispatchWritingPrompt(s,0).userPrompt),'');
 assert.match(buildDispatchWritingPrompt(s).userPrompt,/Recommended Resources|Optional textbook/);
});
test('chapter sense and selected source spelling remain consistent across source order and language',()=>{
 const s=session();s.writingLanguage='Bilingual';s.contextFiles.reverse();
 const prompt=buildDispatchWritingPrompt(s,1).userPrompt;
 assert.match(definitions(prompt),/Chapter 2, Planning/);
 assert.doesNotMatch(definitions(prompt),/Chapter 1, Planning/);
});
test('topic headings retrieve grouped steps and acronyms without leaking unrelated chapter senses',()=>{
 const s=session(); s.contextFiles[1].content=[
 'Methods Chapters 1 and 2','Student concept reference','Chapter 1 Planning',
 'SMART goals in this course','| Specific | State the exact goal. | example |','| Measurable | Choose a measure. | example |',
 'Chapter 2 Control Systems','Four steps of control','| Controlling | Measure and correct performance. | example |',
 '| 1 Set a standard | Define successful performance. | example |','| 2 Measure | Record actual performance. | example |',
 '| 3 Compare | Find the gap. | example |','| 4 Take action | Correct the cause. | example |',
 'Chapter 3 Decisions','Common decision biases','| Availability bias | Prefer recent information. | example |',
 'Chapter 4 Motivation','Expectancy theory','| Outcomes | Rewards offered to staff. | example |',
 ].join('\n');
 s.outline[4].guidanceNotes='Explain the control process with specific outcomes and future benefits.';
 const p=definitions(buildDispatchWritingPrompt(s,4).userPrompt);
 for(const term of ['Controlling','1 Set a standard','2 Measure','3 Compare','4 Take action'])assert.ok(p.includes(`, ${term}.`),term);
 assert.doesNotMatch(p,/, Specific\.|, Outcomes\./);
 s.outline[1].guidanceNotes='Write SMART goals.';
 assert.match(definitions(buildDispatchWritingPrompt(s,1).userPrompt),/, Measurable\./);
 s.outline[2].guidanceNotes='Identify two decision-making biases.';
 assert.match(definitions(buildDispatchWritingPrompt(s,2).userPrompt),/, Availability bias\./);
});
test('explicit instructions and required rules following optional reading remain intact',()=>{
 const s=session();s.instructions+='\nUse readable variable names.';
 s.contextFiles[0].content+='\n\nRequired submission rules\nDo not invent observations.';
 const prompt=buildDispatchWritingPrompt(s,0).userPrompt;
 assert.match(prompt,/Use readable variable names\./);
 assert.match(prompt,/Do not invent observations\./);
 assert.doesNotMatch(prompt,/Optional textbook/);
});

test('outline with many course entries preserves the brief within a bounded background',()=>{
 const s=session();
 for(let i=0;i<12;i++) s.contextFiles.push({...s.contextFiles[1],name:`book${i}.txt`,content:s.contextFiles[1].content.replace('Methods Chapters',`Volume ${String.fromCharCode(65+i)} Chapters`)});
 const p=buildDispatchWritingPrompt(s).userPrompt;
 assert.match(p,/37 technicians/);
 assert.ok(p.length<28000,`Unexpected outline length ${p.length}`);
});

test('weighted decision analysis reserves space for judgement and evidence before methods',()=>{
 const s=session();
 s.outline[2].guidanceNotes='Explain whether the team uses rational or nonrational decision making. Identify two decision-making biases. For each method, identify who makes the decision.\n- Rational/nonrational decision-making judgement (5)\n- two evidenced biases or group problems (5)\n- two practical improvement methods with decision rights, task responsibility, communication and follow-up (10).';
 s.outline[2].targetWords=400;
 const prompt=buildDispatchWritingPrompt(s,2).userPrompt;
 const end=prompt.slice(prompt.lastIndexOf('Write in this order.'));
 assert.match(end,/judgement.{0,50}100 words/i);
 assert.match(end,/two.{0,40}biases.{0,50}100 words/i);
 assert.match(end,/each method.{0,50}100 words/i);
 assert.doesNotMatch(prompt,/paragraphs beginning The first method/);
 s.outline[2].targetWords=320;
 assert.match(buildDispatchWritingPrompt(s,2).userPrompt,/judgement.{0,50}80 words/i);
 assert.doesNotMatch(buildDispatchWritingPrompt(s,0).userPrompt,/judgement.{0,50}80 words/i);
});
