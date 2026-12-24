import test from 'node:test';
import assert from 'node:assert/strict';
import * as sources from '../../src/lib/dispatchRoom/evidenceAudit';

const doi = '10.1234/local-fixture';
const metadata = { exists: true, doi, title: 'Feedback supports learning', year: 2020, authors: ['Smith'] };
const reference = (content: string) => [{ title: 'References', content }];

test('a surname in a title must not validate the wrong bibliography author', async () => {
  const records = await sources.supplementReferenceRecords(
    reference(`Jones (2020). Smith Feedback supports learning. https://doi.org/${doi}`),
    [],
    async () => metadata,
  );
  assert.equal(records.length, 0);
});

test('DOI in a Markdown link retains the actual identifier', async () => {
  const seen: string[] = [];
  const records = await sources.supplementReferenceRecords(
    reference(`Smith (2020). Feedback supports learning. [DOI](https://doi.org/${doi})`),
    [],
    async (id) => {
      seen.push(id);
      return metadata;
    },
  );
  assert.deepEqual(seen, [doi]);
  assert.equal(records.length, 1);
});

const attached = (textContent: string) => [{ id: 'local', name: 'reading.txt', textContent }];
const collect = (files: ReturnType<typeof attached>, records: sources.EvidenceRecord[] = []) => {
  const fn = (
    sources as unknown as {
      supplementUploadedSourceRecords?: (f: typeof files, r: typeof records) => sources.EvidenceRecord[];
    }
  ).supplementUploadedSourceRecords;
  assert.equal(typeof fn, 'function');
  return fn!(files, records);
};

test('explicit uploaded source metadata supplies a local record and only its own body', () => {
  const records = collect(
    attached(
      'Title: Feedback supports learning\nAuthors: Smith\nYear: 2020\n\nFeedback improves student motivation.\nReferences\nJones (2019). Invented reference for this test.',
    ),
  );
  assert.equal(records.length, 1);
  assert.equal(records[0].title, metadata.title);
  assert.ok(records[0].fullText?.includes('Feedback improves student motivation.'));
  assert.ok(!records[0].fullText?.includes('Jones'));
  const audit = sources.auditEvidence(
    [{ id: 's', title: 'Analysis', content: 'Feedback improves student motivation (Smith, 2020).' }],
    records,
  );
  assert.equal(audit.verifiedCitations, 1);
});

test('bibliographies, assignment instructions and incomplete metadata cannot create source identity', () => {
  for (const text of [
    'References\nSmith (2020). Feedback supports learning.',
    'Assignment brief\nTitle: Feedback supports learning\nAuthors: Smith\nYear: 2020\nWrite a report.',
    'Title: Feedback supports learning\nYear: 2020\nNo author supplied.',
  ]) {
    assert.deepEqual(collect(attached(text)), []);
  }
});

test('a filename or cited title must not attach unrelated text to an existing record', () => {
  const record = { id: doi, authors: ['Smith'], year: 2020, title: metadata.title };
  const records = collect(attached(`Other study\nReferences\nSmith (2020). ${metadata.title}.`), [record]);
  assert.deepEqual(records, [record]);
});
import { runRubricAuditorWorker } from '../../src/lib/dispatchRoom/specialistWorkers';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
test('auditor actually uses an uploaded source without needing an external search', async () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Discuss effective feedback in 200 words.',
    uploadedFiles: [],
  });
  blackboard.uploadedFiles = attached(
    'Title: Feedback supports learning\nAuthors: Smith\nYear: 2020\n\nFeedback improves student motivation.',
  ).map((f) => ({ ...f, mimeType: 'text/plain', wordCount: 15 }));
  const { records } = await runRubricAuditorWorker(workOrder, blackboard, {
    auditPaper: async () => ({ issues: [] }),
  } as any);
  assert.equal(records[0]?.title, metadata.title);
});
test('rubric labels and action numbers are identifiers while amounts are evidence', () => {
  assert.deepEqual(sources.numericValues('**T2.1: Company strategy**'), []);
  assert.deepEqual(sources.numericValues('**Action 1: Staff training**'), []);
  assert.deepEqual(sources.numericValues('- **Operational Goal 2** achieved 20% growth.'), ['20%']);
  assert.deepEqual(sources.numericValues('**T4.2: Sales rose 11% last year**'), ['11%']);
  assert.deepEqual(sources.numericValues('Goal 2 was a 12% increase.'), ['2', '12%']);
});
test('a year inside a planning example needs evidence but is not an author citation', () => {
  const run = (content: string) => sources.auditEvidence([{ id: 'a', title: 'Analysis', content }]);
  const report = run('Define objectives (e.g., expanding to 30 stores by 2027).');
  assert.equal(report.citations.length, 0);
  assert.ok(report.unresolvedClaims.length);
  assert.equal(run('One view (e.g., Jones, 2023).').citations.length, 1);
});
test('case profile quantities must retain their roles, chronology and company', () => {
  const brief =
    'Case study: Alder\nAlder is a retailer in Hanoi. The company grew from 4 stores to 22 stores in three years. It has about 420 employees, three levels and five departments.\nRole\nAdvise.';
  const check = (content: string) =>
    sources.auditEvidence([{ id: '1', title: 'Context', content }], [], undefined, brief).unresolvedClaims
      .length;
  assert.equal(check('Alder is a retailer in Hanoi, with 22 stores and about 420 employees.'), 0);
  assert.equal(check('Alder is a retailer in Hanoi, with 420 stores and about 22 employees.'), 1);
  assert.equal(check('Alder has 4 stores and about 420 employees.'), 1);
  assert.equal(check('Alder closed 22 stores and lost about 420 employees.'), 1);
  assert.equal(check('Basil is a retailer in Hanoi, with 22 stores and about 420 employees.'), 1);
  assert.equal(
    check('Alder is a retailer in Hanoi, with 22 stores and about 420 employees and 50% growth.'),
    1,
  );
});
test('case evidence distinguishes current scale from historical expansion and retains uncertainty', () => {
  const brief =
    'Case study: Growth at Northern\nNorthern is a small retailer in Hue. The company grew from 6 branches to 29 branches in four years and now sells online. It has about 630 employees, four departments and a central office.';
  const inspect = (content: string) =>
    sources.auditEvidence([{ id: 'ctx', title: 'Context', content }], [], undefined, brief);
  for (const text of [
    'Northern has 29 branches and about 630 employees.',
    'Northern grew from 6 to 29 branches in four years.',
    'Northern expanded from 6 branches to 29 branches in four years.',
    'Northern is a small retailer in Hue, with 29 branches and approximately 630 employees.',
  ]) {
    const audit = inspect(text);
    assert.equal(audit.unresolvedClaims.length, 0, text);
    assert.equal(audit.claimLedger[0].evidenceLevel, 'assignment');
    assert.ok(brief.includes(audit.claimLedger[0].excerpt!));
  }
  for (const text of [
    'Northern has 29 branches and 630 employees.',
    'Northern has 6 branches and about 630 employees.',
    'Northern grew from 29 to 6 branches in four years.',
    'Northern grew from 6 to 29 branches in five years.',
    'Northern grew from 6 to 29 branches in four years and doubled sales.',
    'North grew from 6 to 29 branches in four years.',
    'Northern grew from 6 to 29 stores in four years.',
  ])
    assert.equal(inspect(text).unresolvedClaims.length, 1, text);
});
test('scale evidence can ground an interpretation, but never an additional unsupported finding', () => {
  const brief =
    'Case study: Growth at River\nRiver is a small retailer in Hue. The company grew from 6 stores to 29 stores in four years. It has about 630 employees and five main departments.\nBecause the company grew quickly, its management systems have not kept up with the business:';
  const audit = (content: string, source = brief) =>
    sources.auditEvidence([{ id: 's', title: 'Proposal', content }], [], undefined, source);
  const opinion = 'Shared records fit the existing departments and 29-store structure.';
  const internal =
    'The internal factor is rapid growth from 6 stores to 29 stores in four years while management systems lagged behind, as the brief states.';
  for (const statement of [opinion, internal]) {
    const res = audit(statement);
    assert.equal(res.unresolvedClaims.length, 0, statement);
    assert.ok(brief.includes(res.claimLedger[0].excerpt!));
  }
  for (const statement of [
    opinion.replace('29', '6'),
    opinion.replace('29-store', '29-branch'),
    opinion.replace('fit', 'increased profits across'),
    internal.replace('6 stores', '8 stores'),
    internal.replace('four', 'five'),
    internal.replace('management systems', 'sales'),
  ])
    assert.equal(audit(statement).unresolvedClaims.length, 1, statement);
  assert.equal(audit(internal, brief.split('\nBecause')[0]).unresolvedClaims.length, 1);
});

test('growth paraphrases keep the case locator, direction and elapsed time bound to the brief', () => {
  const brief = 'Case study: Expansion at Cedar\nCedar is a laboratory network in Da Nang. The company grew from 7 branches to 31 branches in five years. It has about 580 employees and six departments.\nBecause the company grew quickly, its management systems have not kept up with the business:';
  const claim = 'Internally, growth from 7 branches to 31 branches in five years outpaced management systems (Assignment brief, Case study: Expansion at Cedar).';
  const inspect = (content: string, assignment = brief) => sources.auditEvidence([{ id: 'g', title: 'Analysis', content }], [], undefined, assignment);
  assert.equal(inspect(claim).unresolvedClaims.length, 0);
  assert.ok(brief.includes(inspect(claim).claimLedger[0].excerpt!));
  for (const bad of [claim.replace('7 branches', '8 branches'), claim.replace('from 7 branches to 31', 'from 31 branches to 7'), claim.replace('five years', 'six years'), claim.replace('outpaced management systems', 'outpaced sales'), claim.replace('Expansion at Cedar)', 'Expansion at Maple)'), claim.replace('systems (', 'systems and doubled profits (')]) {
    assert.equal(inspect(bad).unresolvedClaims.length, 1, bad);
  }
  assert.equal(inspect(claim, brief.split('\nBecause')[0]).unresolvedClaims.length, 1);
});

test('suitability reasoning grounds only scale and preserves authorial interpretation', () => {
  const brief = 'Case study: Expansion at Cedar\nCedar is a laboratory network in Da Nang. The company grew from 7 branches to 31 branches in five years. It has about 580 employees and six departments.';
  const claim = 'These routines suit 31 branches and about 580 employees by using existing reporting categories.';
  const inspect = (content: string) => sources.auditEvidence([{ id: 'f', title: 'Proposal', content }], [], undefined, brief);
  const audit = inspect(claim);
  assert.equal(audit.unresolvedClaims.length, 0);
  assert.ok(audit.claimLedger.some(c => c.status === 'inference' && c.evidenceLevel === 'inference'));
  assert.ok(audit.claimLedger.some(c => c.evidenceLevel === 'assignment' && brief.includes(c.excerpt!)));
  for (const bad of [claim.replace('31 branches', '7 branches'), claim.replace('31 branches', '31 stores'), claim.replace('about 580', '580'), claim.replace('31 branches and about 580 employees', '580 branches and about 31 employees'), claim.replace('suit', 'improved profits for'), claim.replace('categories.', 'categories and increased retention.')]) {
    assert.equal(inspect(bad).unresolvedClaims.length, 1, bad);
  }
});

test('proposed measurement windows use nearby definitions without excusing observed results', () => {
  const brief = 'Recommend an action plan for the next 75 days.';
  const prefix = 'The following proposed definitions cover all eligible records, without sampling; missing data would be reported separately. Monthly windows mean complete calendar months. ';
  const window = 'Absence uses a validated pre-plan month; errors and processing time use days 3-12.';
  const inspect = (content: string) => sources.auditEvidence([{ id: 'w', title: 'Plan', content }], [], undefined, brief);
  const audit = inspect(prefix + window);
  assert.equal(audit.unresolvedClaims.length, 0);
  assert.ok(audit.claimLedger.some(c => c.sentence === window && c.evidenceLevel === 'inference'));
  for (const bad of [window, prefix + window.replace('use days', 'improved during days'), prefix + window.replace('use days 3-12', 'use days 12-3'), prefix + window.replace('use days 3-12', 'use days 3-90'), prefix + window.replace('days 3-12.', 'days 3-12 and errors fell 8%.'), prefix + window.replace('uses a validated pre-plan month', 'has improved since the pre-plan month')]) {
    assert.equal(inspect(bad).unresolvedClaims.length, 1, bad);
  }
  assert.equal(inspect(prefix + '\n\n' + window).unresolvedClaims.length, 1);
});

test('exercise arithmetic checks quantity roles and computed results, not shared digits', () => {
  const brief = 'Synthetic exercise only. Campaign X costs 720 units and yields 24 verified orders. Budget 850. Compute cost per order and remaining budget.';
  const inspect = (content: string) => sources.auditEvidence([{ id: 'math', title: 'Analysis', content }], [], undefined, brief);
  for (const content of ['Cost per order is 720 / 24 = 30 units.', 'Remaining budget is 850 - 720 = 130 units.']) {
    const audit = inspect(content);
    assert.equal(audit.unresolvedClaims.length, 0, content);
    assert.equal(audit.claimLedger[0].evidenceLevel, 'calculation');
  }
  for (const content of ['Cost per order is 720 / 24 = 31 units.', 'Cost per order is 24 / 720 = 0.033333 units.', 'Remaining budget is 720 - 24 = 696 units.', 'Revenue is 720 / 24 = 30 units.', 'Cost per order is 720 / 24 = 30 units and profits doubled.']) {
    assert.equal(inspect(content).unresolvedClaims.length, 1, content);
  }
});

test('discount calculation is grounded in outflow, annual rate and elapsed years', () => {
  const brief = 'Synthetic calculation exercise. Initial outflow 800 units, one inflow 968 units after two years, discount rate 10 percent annually.';
  const inspect = (content: string) => sources.auditEvidence([{ id: 'pv', title: 'Analysis', content }], [], undefined, brief);
  assert.equal(inspect('Discount the single inflow over both years: 968 / 1.10^2 = 800 units.').unresolvedClaims.length, 0);
  for (const content of ['Discount the single inflow over both years: 968 / 1.10^2 = 900 units.', 'The project has NPV of 168 because 968 - 800 = 168.', 'Discount the single inflow over both years: 968 / 1.10^1 = 880 units.']) {
    assert.equal(inspect(content).unresolvedClaims.length, 1, content);
  }
});

test('future collection targets never become completed respondent data', () => {
  const brief = 'Planning-only research scenario. Target 95 valid unique consenting responses. No response data have been collected.';
  const inspect = (content: string) => sources.auditEvidence([{ id: 'plan', title: 'Methods', content }], [], undefined, brief);
  const result = inspect('Record exclusions transparently and collect until 95 valid responses are available.');
  assert.equal(result.unresolvedClaims.length, 0);
  assert.equal(result.claimLedger[0].status, 'inference');
  for (const content of ['We collected 95 valid responses.', 'Record exclusions transparently and collect until 96 valid responses are available.', 'Collect until 95 valid responses are available and reliability was 0.9.', 'There are 95 valid responses available.']) {
    assert.equal(inspect(content).unresolvedClaims.length, 1, content);
  }
});

test('bounded campaign inheritance and feasibility require every supplied constraint', () => {
  const brief = 'Synthetic exercise only. Campaign Cedar costs 480 units and yields 16 verified orders; Maple costs 630 and yields 30. Budget 700, minimum 25 orders.';
  const check = (content: string, source = brief) => sources.auditEvidence([{ id: 'n', title: 'Analysis', content }], [], undefined, source);
  for (const text of [
    'Cost per order is 630 / 30 = 21 units.',
    'Remaining budget is 700 - 630 = 70 units.',
    'I select Maple because 30 verified orders meet the minimum of 25 and its cost of 630 is within the budget of 700.',
    'Cedar is infeasible because its 16 orders fall short of the required 25 despite a lower total cost.',
  ]) assert.equal(check(text).gatePassed, true, text);
  for (const text of [
    'I select Cedar because 16 verified orders meet the minimum of 25 and its cost of 480 is within the budget of 700.',
    'Cedar is infeasible because its 16 orders fall short of the required 25 despite a higher total cost.',
    'Cost per order is 630 / 30 = 21 units and revenue doubled.',
    'Both campaigns are feasible.',
  ]) assert.equal(check(text).gatePassed, false, text);
  for (const source of [brief.replace('yields 30.', 'yields 30 impressions.'), brief + ' Campaign Maple costs 800 units and yields 30 orders.', brief.replace('minimum 25', 'minimum 25') + ' Budget 900.']) {
    assert.equal(check('Cost per order is 630 / 30 = 21 units.', source).gatePassed, false, source);
  }
});

test('finance derived values retain timing, outflow and the distinction from profit', () => {
  const brief = 'Synthetic calculation exercise. Initial outflow 500 units, one inflow 726 units after two years, discount rate 10 percent annually.';
  const check = (content: string, source = brief) => sources.auditEvidence([{ id: 'n', title: 'Analysis', content }], [], undefined, source);
  for (const text of ['Present value is 726 / 1.10^2 = 600 units.', 'Thus PV = 600 and NPV = 100 after subtracting the initial 500 outflow.', 'The difference of 226 is undiscounted profit, not net present value.', 'NPV = 600 - 500 = 100.']) assert.equal(check(text).gatePassed, true, text);
  for (const text of ['NPV = 226.', 'Thus PV = 600 and NPV = 100 after subtracting the initial 400 outflow.', 'The difference of 100 is undiscounted profit, not net present value.', 'NPV = 100 and profits are guaranteed.', 'Present value is 726 / 1.10^1 = 660 units.']) assert.equal(check(text).gatePassed, false, text);
  assert.equal(check('NPV = 100.', brief + ' Initial outflow 400 units.').gatePassed, false);
});

test('exercise checks generalize across quantities and reject unsupported extensions', () => {
  for (const [cost, orders, budget, minimum] of [[900, 36, 950, 30], [315, 21, 400, 20], [780, 26, 800, 25]]) {
    const brief = `Synthetic exercise. Campaign Pine costs 240 units and yields 12 verified orders; Oak costs ${cost} and yields ${orders}. Budget ${budget}, minimum ${minimum} orders.`;
    const check = (content: string, assignment = brief) => sources.auditEvidence([{id:'v', title:'Analysis', content}], [], undefined, assignment).gatePassed;
    const choice = `I select Oak because ${orders} verified orders meet the minimum of ${minimum} and its cost of ${cost} is within the budget of ${budget}.`;
    assert.equal(check(choice), true);
    assert.equal(check(choice, brief.replace(`Budget ${budget}`, `Budget ${cost - 1}`)), false);
    assert.equal(check('Both campaigns are feasible and sales doubled.'), false);
    assert.equal(check(`Cost per order is ${cost} / ${orders} = ${cost / orders} units.`, brief.replace('; Oak', '. Oak')), false);
  }
  const source = 'Synthetic calculation exercise. Initial outflow 1000 units, one inflow 1210 units after two years, discount rate 10 percent annually.';
  const report = sources.auditEvidence([{id:'z',title:'Analysis',content:'Thus PV = 1000 and NPV = 0 after subtracting the initial 1000 outflow. The difference of 210 is undiscounted profit, not net present value.'}], [], undefined, source);
  assert.equal(report.gatePassed, true);
});

test('computed values must refer to the selected option unless the comparison is explicitly named', () => {
  const brief='Synthetic exercise. Campaign Pine costs 240 units and yields 12 verified orders; Oak costs 315 and yields 21. Budget 400, minimum 20 orders. Select a feasible campaign and report its cost per order and remaining budget.';
  const choice='I select Oak because 21 verified orders meet the minimum of 20 and its cost of 315 is within the budget of 400.';
  const inspect=(content:string)=>sources.auditEvidence([{id:'z',title:'Selection',content}],[],undefined,brief);
  const wrong='Cost per order is 240 / 12 = 20 units. Remaining budget is 400 - 240 = 160 units.';
  const right='Cost per order is 315 / 21 = 15 units. Remaining budget is 400 - 315 = 85 units.';
  assert.equal(inspect(choice+' '+wrong).unresolvedClaims.length,2);
  assert.equal(inspect(wrong+' '+choice).unresolvedClaims.length,2);
  assert.equal(inspect(choice+' '+right).unresolvedClaims.length,0);
  assert.equal(inspect(wrong).unresolvedClaims.length,0);
});

test('a correct present value cannot justify the opposite investment decision',()=>{
  const brief='Synthetic calculation exercise. Initial outflow 600 units, one inflow 605 units after two years, discount rate 10 percent annually. Decide by the NPV rule.';
  const inspect=(line:string)=>sources.auditEvidence([{id:'z',title:'Decision',content:'NPV = -100. '+line}],[],undefined,brief);
  assert.equal(inspect('Accept the project because NPV is positive.').gatePassed,false);
  assert.equal(inspect('Reject the project because NPV is negative.').gatePassed,true);
});

test('proposed baseline windows are plans, not observations or historical results',()=>{
 const status=(content:string)=>sources.auditEvidence([{id:'s',title:'Controls',content}],[],undefined,'Propose an improvement plan for a retail group.');
 for(const text of ['The team should establish definitions and days 1-14 baselines, confirm feasible standards, then compare results and revise work.','Operations would measure a baseline during days 3–17.']){
  assert.equal(status(text).unresolvedClaims.length,0,text);
  assert.equal(status(text).claimLedger[0]?.status,'inference');
 }
 for(const text of ['The team recorded days 1-14 baselines.','The team should establish days 3-14 baselines after sales rose 60%.','Operations would measure a baseline during days 17-3.','The team should establish days 1-14 baselines, as errors fell.']) assert.ok(status(text).unresolvedClaims.length,text);
});
