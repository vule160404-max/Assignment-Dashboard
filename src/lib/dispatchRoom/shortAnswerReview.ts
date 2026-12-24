import type {WriterSession} from '../../components/admin/writer/types';
import type {DispatchApi} from './dispatchApi';
import type {DispatchBlackboard} from './types';
import {validCalculations,conflictingEquations} from './shortAnswerArithmetic';
import {solveShortConstraints} from './shortConstraints';

// This is a writer-side review, never evidence clearance or an auditor verdict.
export async function reviewShortAnswer(prompt:string,session:WriterSession,board:DispatchBlackboard,api:Pick<DispatchApi,'callAi'>):Promise<WriterSession> {
 if(session.writingLanguage!=='English'||session.outline.length!==1||!(session.targetWordCount>0&&session.targetWordCount<=150)||prompt.length>1800||session.outline[0].content.length>4000||session.contextFiles?.length||board.contextFiles?.length||board.uploadedFiles?.length||board.dataBundle||session.researchedSources?.trim()||board.sourceBundle?.records?.length)return session;

 const constrained=solveShortConstraints(prompt);
 if(constrained)return {...session,outline:[{...session.outline[0],content:constrained.content}]};
 if(!/(?:\d|\bonly if\b)/i.test(prompt))return session;
 const original=session.outline[0].content;
 const arithmetic=/\d/.test(prompt)&&! /\bonly if\b/i.test(prompt);
 const instructions='Use only the assignment inputs. Solve independently, including every requested quantity, units and an independent cross-check. Preserve the order of operations, chronology, constraints and component-specific quantities. For ONLY IF, P only if Q means P implies Q: Q is necessary, not sufficient. Do not conclude P from Q unless a sufficient rule is explicitly supplied. Distinguish impossible from undetermined. Do not invent inputs, observations, citations or rules. Return strict JSON. All arithmetic must appear in calculations as {expression,value}; expressions use numeric literals and + - * / ^ parentheses only, with full-precision values. Round only prose. Use plain English and plain text arithmetic.';
 function parse(raw:string){if(raw.length>18000)throw Error('Oversized response');return JSON.parse(raw);}
 function text(value:unknown):value is string{return typeof value==='string'&&value.trim().length>0&&value.length<=4000&&value.trim().split(/\s+/).length<=250;}
 try {
  let solved=parse(await api.callAi({role:'academic_writer',maxOutputTokens:1600,systemPrompt:instructions,userPrompt:JSON.stringify({task:'Solve from inputs without seeing any draft. Return {answer,calculations}.',assignment:prompt,targetWords:session.targetWordCount})}));
  if(arithmetic && Array.isArray(solved?.calculations) && (!validCalculations(solved.calculations,true)||!text(solved.answer)||conflictingEquations(solved.answer).length)){
   solved=parse(await api.callAi({role:'academic_writer',maxOutputTokens:1600,systemPrompt:instructions,userPrompt:JSON.stringify({task:'Recompute from the assignment. The first calculation table failed validation. Track the entire starting population, separate exceptions from the remainder and check final counts by subtraction. Evaluate each option separately before comparing. Return JSON with answer and calculations. Each row has an expression such as "3*4+1" and a JSON number value such as 13. No variables, units, equals signs or words in expressions. Do not quote numeric values.',assignment:prompt,targetWords:session.targetWordCount})}));
  }
  if(!text(solved.answer)||conflictingEquations(solved.answer).length||!validCalculations(solved.calculations,arithmetic))return session;
  const reviewed=parse(await api.callAi({role:'academic_writer',maxOutputTokens:1800,systemPrompt:instructions,userPrompt:JSON.stringify({task:'Review the original against the independently derived solution. Recheck ALL calculations, assumptions, logical direction, requested outputs and conclusion. Return {approved,content,calculations}. Approve only a complete consistent answer; otherwise approved=false. Keep the target length.',assignment:prompt,targetWords:session.targetWordCount,original,independent:solved})}));
  if(reviewed.approved!==true||!text(reviewed.content)||conflictingEquations(reviewed.content).length||!validCalculations(reviewed.calculations,arithmetic))return session;
  return {...session,outline:[{...session.outline[0],content:reviewed.content}]};
 }catch{return session;}
}
