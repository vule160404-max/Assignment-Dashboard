import test from 'node:test';
import assert from 'node:assert/strict';
import {createMissionFromInput} from '../../src/lib/dispatchRoom/orchestrator';
import {createSessionFromWorkOrder,runRubricAuditorWorker} from '../../src/lib/dispatchRoom/specialistWorkers';
import {createLiveDispatchApi} from '../../src/lib/dispatchRoom/liveDispatchApi';
import {DEFAULT_AI_SETTINGS} from '../../src/components/admin/writer/types';
import {missingTables} from '../../src/lib/dispatchRoom/requiredTables';

const kpiTask='Present four KPIs in a table showing the formula and why each matters.';
const surveyAction='Conduct customer satisfaction surveys and improve response time.';
const satisfactionFormula='(Number of satisfied customers / Total number of customers) × 100';
const kpiTable=(formula=satisfactionFormula)=>`| KPI | Formula | Why it matters |
|---|---|---|
| Staff Turnover | employees leaving / average headcount | Retention |
| Customer Satisfaction | ${formula} | Customer experience |
| Delivery Delays | deliveries after promised time / completed deliveries | Reliability |
| Budget Variance | actual expenses - budgeted expenses | Cost control |`;

test('survey satisfaction cannot use the whole customer population without explicit coverage',()=>{
  for(const context of [surveyAction,'Run a customer satisfaction survey.',surveyAction+' No census of all customers is available.',surveyAction+' Employee feedback uses a full census.']){
    const content=context+'\n\n'+kpiTable();
    const issues=missingTables([kpiTask],content);
    assert.equal(issues.length,1,context);
    assert.match(issues[0],/satisfied.*(?:respondents|responses).*valid.*(?:respondents|responses)/i);
    assert.match(issues[0],/same (?:survey|period)/i);
    assert.equal(content,context+'\n\n'+kpiTable(),'validation must not mutate the manuscript');
  }
});

test('survey denominator validation preserves respondents, explicit census and unrelated metrics',()=>{
  for(const [context,formula] of [
    [surveyAction,'Satisfied respondents / total valid survey respondents x 100'],
    [surveyAction,'Satisfied customers / total number of customers who responded to the survey x 100'],
    [surveyAction,'Satisfied customers / total customers surveyed x 100'],
    [surveyAction,satisfactionFormula+'; customer satisfaction census covers all customers'],
    [surveyAction+' Customer satisfaction uses a census of all customers.',satisfactionFormula],
    ['Do not conduct customer satisfaction surveys.',satisfactionFormula],
    ['No customer satisfaction survey is planned.',satisfactionFormula],
    ['Conduct employee satisfaction surveys.',satisfactionFormula],
    ['',satisfactionFormula],
    [surveyAction,'Average customer survey score'],
  ]) assert.deepEqual(missingTables([kpiTask],context+'\n\n'+kpiTable(formula)),[],context+' '+formula);
});

const question='Target 85 valid unique consenting responses. No survey data have been collected. State which conclusions must wait and give a validation plan.';
const answer='No data have been collected. We cannot report empirical conclusions. Check consent and remove duplicate submissions before analysis. Wait until 85 valid responses have been collected.';
async function checkPlan(content:string,prompt=question,repair=false){
  const {workOrder,blackboard}=createMissionFromInput({prompt});
  const s=createSessionFromWorkOrder(workOrder,blackboard);
  s.title='Survey design';s.targetWordCount=content.split(' ').length;
  s.outline=[{...s.outline[0],id:'main',title:'Methods',targetWords:s.targetWordCount,content,status:'completed'}];
  blackboard.writerSession=s;
  const api=createLiveDispatchApi(DEFAULT_AI_SETTINGS,[]);
  api.patchSection=async()=>({applied:repair,fixedCount:repair?1:0,content:repair?answer:content});
  return runRubricAuditorWorker(workOrder,blackboard,api);
}
test('a proposal without collected data cannot pass by describing a questionnaire alone',async()=>{
  for(const text of [answer.replace('No data have been collected.',''),answer.replace('We cannot report empirical conclusions.',''),answer.replace('Check consent','Check spelling'),answer.replace('remove duplicate submissions','review answers'),answer.replace('Wait until 85 valid responses have been collected.',''),answer+' The survey showed that respondents preferred the new system.']){
    const {summary}=await checkPlan(text);assert.ok(summary.blockers?.some(b=>/khảo sát/i.test(b)),text);
  }
  for(const [text,q] of [[answer,question],['Submit a plan without analysis.','Design a questionnaire.']]){
    const {summary}=await checkPlan(text,q);assert.ok(!summary.blockers?.some(b=>/khảo sát/i.test(b)));
  }
  const fixed=await checkPlan(answer.replace('Check consent','Check spelling'),question,true);
  assert.equal(fixed.session.outline[0].content,answer);
});

test('plans must honour the stated threshold and actually enforce safeguards',async()=>{
  const complete=answer;
  for(const text of [answer.replace('85','the required number of'), complete.replace('85','52'), complete.replace('Check consent','Ignore consent'),complete.replace('remove duplicate submissions','keep duplicate submissions'),complete.replace('Check consent','Do not check consent'),complete.replace('Wait until','Start analysis before'),complete+' Respondents reported that prices improved.']){
    const {summary}=await checkPlan(text);
    assert.ok(summary.blockers?.some(b=>/khảo sát/i.test(b)),text);
  }
  for(const text of [complete,complete.replace('Check consent and remove duplicate submissions','Verify informed consent and exclude duplicates'),complete.replace('Check consent and remove duplicate submissions','Obtain consent and perform deduplication checks')]){
    const {summary}=await checkPlan(text);
    assert.ok(!summary.blockers?.some(b=>/khảo sát/i.test(b)),text);
  }
});
