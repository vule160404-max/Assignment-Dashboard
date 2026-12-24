import test from 'node:test';
import assert from 'node:assert/strict';
import { argumentChecks } from '../../src/lib/dispatchRoom/manuscriptReview';
import { buildDispatchWritingPrompt } from '../../src/lib/dispatchRoom/writerPrompt';
import type { WriterSession } from '../../src/components/admin/writer/types';
const req = [
  'Recommend two practical methods. For each method, explain who makes the decision and how teams communicate and follow up.',
];
const a =
  'The first method is delegated authority. Operations approves refunds, records them and reviews the log.';
const b =
  'The second method is a panel. Finance approves discounts, records the decision and checks results.';
test('replacing two decision procedures with the first one twice cannot pass review', () => {
  assert.ok(argumentChecks(req, a + '\n\n' + a.replace('delegated authority', 'clearer authority')).length);
  assert.equal(argumentChecks(req, a + '\n\n' + b).length, 0);
  assert.equal(argumentChecks(req, a + ' ' + b).length, 0);
});
test('a market assumption remains unverified with an intervening modifier', () => {
  const task = ['Clearly label any assumed external condition.'];
  const claim = 'An external factor affecting planning at ABC is market competition. Rivals are expanding.';
  assert.equal(argumentChecks(task, claim).length, 1);
  assert.equal(argumentChecks(task, 'Assumption: ' + claim).length, 0);
  assert.equal(
    argumentChecks(task, 'An external factor to investigate is whether rivals are expanding.').length,
    0,
  );
});
test('when course context exceeds the excerpt, the section still receives its assigned theory', () => {
  const book =
    'HR Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n' +
    Array.from('abcdefghijklmnopqrstuvwxyz')
      .map((c) => `| Concept ${c} | Teaching for practical work. |`)
      .join('\n') +
    '\n| Delegation | Sharing authority for a specified purpose. |';
  const s = {
    contextFiles: [
      { name: 'brief.docx', content: 'Case study: Bikes\nA shop sells bikes to local students.' },
      { name: 'book.docx', content: book },
    ],
    topic: 'People',
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [{ title: 'Delegation', guidanceNotes: 'Apply delegation to the case.', targetWords: 100 }],
  } as unknown as WriterSession;
  assert.match(buildDispatchWritingPrompt(s, 0).userPrompt, /Sharing authority/);
});

test('case prompts ask for distinct decisions, grounded actions and a check of the result', () => {
  const s = {
    contextFiles: [
      { name: 'brief.docx', content: 'Case study: Bikes\nA shop sells bikes to local students.' },
    ],
    topic: 'People',
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [{ title: 'Decision quality', guidanceNotes: req[0], targetWords: 350 }],
  } as unknown as WriterSession;
  const prompt = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.match(prompt, /two distinct/i);
  assert.match(prompt, /trade-off/i);
});
test('case writer isolates assigned analysis from other tasks and administrative material', () => {
  const h =
    'HR Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Delegation | Sharing authority for a specified purpose. |';
  const s = {
    contextFiles: [
      {
        name: 'brief.docx',
        content:
          'Case study: Bikes\nA shop sells bikes to local students.\nRole\nAnalyse the case.\nAssignment activity and guidance\n1. Explain delegation\n2. Other topic\nAssessment criteria and numerical marking rubric\nINTERNAL ONLY',
      },
      { name: 'class.docx', content: h },
    ],
    topic: 'People',
    instructions: 'English.\n=== CHIEF DISPATCHER EXECUTION BLUEPRINT ===\n- Use readable variable names.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [{ title: 'Delegation', guidanceNotes: 'Apply delegation to the case.', targetWords: 100 }],
  } as unknown as WriterSession;
  const input = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.doesNotMatch(input, /INTERNAL ONLY|variable names/);
  assert.match(input, /shop sells bikes/);
});
test('orphaned table fragments cannot pass a case report check', () => {
  const brief = ['Present two SMART goals in a table. Label any target figures as proposed targets.'];
  const row = '| Customer retention | Proposed target 90% | By day 45 |';
  const table = '| Goal | Target | Time |\n|--|--|--|\n' + row;
  const valid = table + '\n\nReview progress together.';
  assert.deepEqual(argumentChecks(brief, valid), []);
  assert.ok(argumentChecks(brief, valid + '\n|--|--|--|\n' + row).length);
});
import { runWordFormatterWorker } from '../../src/lib/dispatchRoom/specialistWorkers';
import { createMissionFromInput } from '../../src/lib/dispatchRoom/orchestrator';
test('checking the draft locally is not an independent review', async () => {
  const { workOrder, blackboard } = createMissionFromInput({
    prompt: 'Write an analysis',
    uploadedFiles: [],
  });
  blackboard.writerSession = { outline: [] } as unknown as WriterSession;
  blackboard.auditSummary = { passed: true } as NonNullable<typeof blackboard.auditSummary>;
  const [word] = await runWordFormatterWorker(workOrder, blackboard, {
    buildDocx: async () => ({ fileName: 'test.docx' }),
  } as any);
  assert.match(word.label, /nháp/i);
  const { fingerprintSession } = await import('../../src/lib/dispatchRoom/independentReview');
  blackboard.manuscriptVersions = [
    { id: 'current', fingerprint: fingerprintSession(blackboard.writerSession) } as any,
  ];
  blackboard.independentReview = {
    versionId: 'current',
    coverageComplete: true,
    criteriaMatrix: [{}],
    reviewer: 'ai_assisted',
    openMajor: 0,
    openCritical: 0,
  } as any;
  const label = async () =>
    (
      await runWordFormatterWorker(workOrder, blackboard, {
        buildDocx: async () => ({ fileName: 'test.docx' }),
      } as any)
    )[0].label;
  assert.match(await label(), /nháp/i, 'empty row is not evidence');
  blackboard.writerSession.outline.push({ id: 'new', title: 'Edited', content: 'New content' } as any);
  assert.match(await label(), /nháp/i);
});
import { detectTruncatedSectionOutput } from '../../src/lib/aiWriterClient';
test('a completed italic source line does not trigger repeated continuation calls', () => {
  const body = 'The evidence describes two stores and a manager. '.repeat(25) + '\n\n';
  assert.equal(
    detectTruncatedSectionOutput(body + '*Source: Assignment brief, Case study: Shops.*', 200, false, false)
      .truncated,
    false,
  );
  assert.equal(
    detectTruncatedSectionOutput(body + '*Source: Assignment brief, Case study: Shops', 200, false, false)
      .truncated,
    true,
  );
  assert.equal(
    detectTruncatedSectionOutput(body + '*Source: Assignment brief, Case study: Shops.*', 200, false, true)
      .truncated,
    true,
  );
});
import { reviewManuscript } from '../../src/lib/dispatchRoom/manuscriptReview';
test('typographic end quotes complete the sentence but do not authenticate the quotation', () => {
  const claim = 'The mission statement is “expand the network while raising staff satisfaction.”';
  assert.equal(detectTruncatedSectionOutput(claim, 20, false, false).truncated, false);
  assert.equal(
    detectTruncatedSectionOutput('The manager said “we are still in the middle of”', 20, false, false)
      .truncated,
    true,
  );
});
test('case analysis cannot misattribute an invented, quoted mission to the brief', () => {
  const { workOrder } = createMissionFromInput({ prompt: 'Discuss the case study', uploadedFiles: [] });
  const claim = 'The mission statement is “expand the network while raising staff satisfaction.”';
  const run = (source: string, text = claim) =>
    reviewManuscript(workOrder, {
      contextFiles: [
        {
          name: 'course.docx',
          content:
            'HR Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Mission | Why the organization exists today. |',
        },
        {
          name: 'brief.docx',
          content: 'Case study: Shops\nA company has a mission. Managers rarely use it. ' + source,
        },
      ],
      outline: [{ title: 'Strategy', id: 's1', content: text }],
      targetWordCount: 100,
    } as unknown as WriterSession).blockers.join(' ');
  assert.match(run(''), /trích nguyên văn/i);
  const definition = 'A mission, as defined, is “why the organization exists today,” which guides the work.';
  assert.doesNotMatch(run('', definition), /trích nguyên văn/i);
  assert.match(run('', definition.replace('today', 'after expansion')), /trích nguyên văn/i);
  assert.match(run('', 'The company mission is “why the organization exists today.”'), /trích nguyên văn/i);
  assert.doesNotMatch(run('Expand the network while raising staff satisfaction.'), /trích nguyên văn/i);
  assert.doesNotMatch(
    run('', 'I propose a new mission: “expand the network while raising staff satisfaction.”'),
    /trích nguyên văn/i,
  );
});
test('a course case carries prior proposals forward without turning invented facts into context', () => {
  const s = {
    contextFiles: [
      {
        name: 'brief.docx',
        content:
          'Case study: Bikes\nA shop sells bikes to local students.\nA mission statement is on its website.\nRole\nAnalyse the case.',
      },
      {
        name: 'hr.docx',
        content:
          'HR Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Delegation | Sharing authority for a specified purpose. |',
      },
    ],
    topic: 'People',
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [
      {
        title: 'Mission',
        guidanceNotes: 'Evaluate.',
        targetWords: 100,
        content:
          'The company mission is to double its business.\n\nProposed target: train 20 staff within two months.\n\n| Goal | Target |\n|---|---|\n| Training | 20 staff |',
      },
      {
        title: 'Strategy',
        guidanceNotes:
          'Apply delegation.\nT2.1: Delegation (5)\nOptional argument plan: Assume the mission to double its business.',
        targetWords: 100,
      },
    ],
  } as unknown as WriterSession;
  const prompt = buildDispatchWritingPrompt(s, 1).userPrompt;
  assert.doesNotMatch(prompt, /double its business/);
  assert.match(prompt, /20 staff/);
  assert.match(prompt, /Delegation \(5\)/);
  assert.match(prompt, /statement is on its website/);
});
test('case guidance shields the writer from ungrounded numerical predictions', () => {
  const s = {
    contextFiles: [
      { name: 'brief.docx', content: 'Case study: Bikes\nA shop sells bikes to local students.' },
      {
        name: 'hr.docx',
        content:
          'HR Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Delegation | Sharing authority for a specified purpose. |',
      },
    ],
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [
      {
        title: 'Plan',
        guidanceNotes:
          'Include examples of strategic, tactical and operational control.\nDefend your plan and discuss the benefits.',
        targetWords: 500,
      },
    ],
  } as unknown as WriterSession;
  const prompt = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.match(prompt, /do not forecast/i);
  assert.match(prompt, /measurable outcome/i);
  assert.match(prompt, /final authority/i);
  assert.match(prompt, /counts attached to their original units/i);
  assert.match(prompt, /cite case observations before interpreting them/i);
});
test('unsupported percentage ranges in claimed benefits require a source or a calculation', () => {
  const req = ['Defend why your recommendations are suitable and what future benefit you expect.'];
  const fake = 'Improved service would enhance brand loyalty, increasing sales by 5–7%.';
  assert.ok(argumentChecks(req, fake).length);
  assert.equal(argumentChecks(req, 'The proposed target is to increase sales by 5–7%.').length, 0);
  assert.equal(argumentChecks(req, 'Better service could bring back customers.').length, 0);
});
test('undated handouts must provide exact source locators without inferring publication dates', () => {
  const s = {
    contextFiles: [
      { name: 'brief.docx', content: 'Case study: Bikes\nA shop sells bikes to local students.' },
      {
        name: 'course.docx',
        content:
          'ABC Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Delegation | Sharing authority for a specified purpose. |',
      },
    ],
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [{ title: 'Delegation', guidanceNotes: 'Explain delegation.', targetWords: 200 }],
  } as unknown as WriterSession;
  const prompt = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.match(prompt, /no publication year/i);
  assert.match(prompt, /ABC Chapters 1 and 2, Chapter 1, Delegation/);
});
test('a handout author is not a decision maker in the case', () => {
  const { workOrder } = createMissionFromInput({ prompt: 'Discuss the case study', uploadedFiles: [] });
  const run = (text: string) =>
    reviewManuscript(workOrder, {
      contextFiles: [
        {
          name: 'brief.docx',
          content: 'Case study: Shops\nA company sells bicycles. Managers rarely approve refunds.',
        },
        {
          name: 'book.docx',
          content:
            'HR Chapters 1 and 2\nStudent concept reference\nHR01 | CFP, MBA Taylor Jones\nChapter 1 Planning',
        },
      ],
      outline: [{ id: 'q', title: 'Planning', content: text }],
      targetWordCount: 75,
    } as unknown as WriterSession).blockers.join(' ');
  assert.match(
    run('The Head Office (CFP, MBA Taylor Jones) would approve this initiative.'),
    /tác giả học liệu/i,
  );
  assert.doesNotMatch(
    run('As Taylor Jones explains, management involves coordinating work.'),
    /tác giả học liệu/i,
  );
});
test('case writer must not see course staff as company personnel', () => {
  const s = {
    contextFiles: [
      {
        name: 'brief.docx',
        content:
          '| Course Tutor | MBA Taylor Jones |\n| Deadline | 28 May |\nCase study: Bikes\nA shop sells bikes to local students.',
      },
      {
        name: 'course.docx',
        content:
          'ABC Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Delegation | Sharing authority for a specified purpose. |',
      },
    ],
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [{ title: 'Delegation', guidanceNotes: 'Explain delegation.', targetWords: 200 }],
  } as unknown as WriterSession;
  const prompt = buildDispatchWritingPrompt(s, 0).userPrompt;
  assert.doesNotMatch(prompt, /MBA Taylor Jones/);
  assert.match(prompt, /28 May/);
  assert.match(prompt, /local students/);
});
test('a target cannot become a reported baseline without assignment support', () => {
  const { workOrder } = createMissionFromInput({ prompt: 'Discuss the case study', uploadedFiles: [] });
  const run = (claim: string, given = '') =>
    reviewManuscript(workOrder, {
      contextFiles: [
        {
          name: 'brief.docx',
          content: 'Case study: Shops\nA company has staff turnover problems. ' + given + '\nRole\nAnalyse.',
        },
      ],
      outline: [
        { title: 'Goals', id: 's1', content: 'Proposed target: reduce turnover by 15%.' },
        { title: 'Control', id: 's2', content: claim },
      ],
      targetWordCount: 100,
    } as unknown as WriterSession).blockers.join(' ');
  const claim = 'High turnover (case: 15% voluntary resignations) reflects a problem.';
  assert.match(run(claim), /mục tiêu.*dữ kiện/i);
  assert.doesNotMatch(run(claim, 'The company reports 15% voluntary resignations.'), /mục tiêu.*dữ kiện/i);
  assert.doesNotMatch(run('Our proposed target is a 15% reduction.'), /mục tiêu.*dữ kiện/i);
});
import { courseLocators, courseNote } from '../../src/lib/dispatchRoom/courseLocators';
test('existing inline course citation must not attract a second unrelated glossary footnote', () => {
  const handout =
    'ABC Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Management | Coordinating work toward a goal. |\n| Responsibility | The duty to finish assigned work. |';
  const contextFiles = [
    {
      name: 'brief.docx',
      content:
        'Case study: Shops\nA retailer has several stores.\nRole\nApply theories from this module and acknowledge sources.',
    },
    { name: 'course.docx', content: handout },
  ];
  const text =
    'ABC Chapters 1 and 2, Chapter 1, Management links activity to a goal. Supervisors could accept responsibility for training.';
  const session = {
    contextFiles,
    outline: [{ id: 's', title: 'Management', content: text }],
    targetWordCount: 100,
  } as unknown as WriterSession;
  const entries = courseLocators(session);
  assert.equal(courseNote(text, entries), undefined);

  const { workOrder } = createMissionFromInput({ prompt: 'Discuss the case study', uploadedFiles: [] });
  const review = () => reviewManuscript(workOrder, session).blockers.join(' ');
  assert.doesNotMatch(review(), /Thiếu nguồn cho lý thuyết|Đề yêu cầu ghi nguồn/);
  session.outline[0].content = text.replace('Chapter 1,', 'Chapter 7,');
  assert.match(review(), /Thiếu nguồn cho lý thuyết/);
});

import { reviewReportsGap } from '../../src/lib/dispatchRoom/independentReview';
test('review wording can describe an internal problem without criticising the answer', () => {
  const description =
    'Uses unclear authority internally and explicitly assumed delivery preferences externally, explaining prioritisation and reconsideration implications.';
  const finding =
    'If false, management should reconsider delivery emphasis and redirect resources toward the service attributes customers actually identify.';
  assert.equal(reviewReportsGap('supported', description, finding), false);
  assert.equal(reviewReportsGap('gap', description, finding), true);
  assert.equal(reviewReportsGap('supported', description + ' Missing planning implications.', finding), true);
  assert.equal(
    reviewReportsGap('supported', 'Uses unclear authority without identifying who decides.', finding),
    true,
  );
});
import { argumentChecks as inspectArguments } from '../../src/lib/dispatchRoom/manuscriptReview';
test('a control repair is scoped to one example when all three share a paragraph', () => {
  const levels = ['Strategic', 'Tactical', 'Operational'];
  const lines = levels.map((label) => `${label} control involves planning for the future.`);
  const checklist = inspectArguments(
    ['Include examples of strategic, tactical and operational control.'],
    lines.join(' '),
  );
  assert.deepEqual(
    checklist.map((f) => f.paragraph),
    lines,
  );
});
test('positive observations about the case do not imply criticism of the answer', () => {
  for (const text of [
    'Management coordinates people, linked to disconnected targets and unclear authority.',
    'Transformational leadership addresses unclear direction and weak commitment.',
  ]) {
    assert.equal(reviewReportsGap('supported', text, 'The company lacks direction.'), false);
  }
  for (const text of [
    'Explanation of unclear direction is incomplete.',
    'The answer lacks evidence for unclear authority.',
    'Unclear how these controls work.',
  ])
    assert.equal(reviewReportsGap('supported', text, 'control'), true);
});
test('a course concept preserves every sentence in the definition column and excludes examples', () => {
  const contextFiles = [
    {
      name: 'course.docx',
      content:
        'ABC Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Controlling | Measure results. Compare them with the goal. Correct problems. | A cafe reviews staffing. |',
    },
  ];
  const entries = courseLocators({ contextFiles } as unknown as WriterSession);
  assert.deepEqual(
    [...entries.keys()],
    [
      'Concept source: ABC Chapters 1 and 2, Chapter 1, Controlling. Definition: Measure results. Compare them with the goal. Correct problems.',
    ],
  );
});

import { createLiveDispatchApi } from '../../src/lib/dispatchRoom/liveDispatchApi';
import { loadAiChatbotSettings } from '../../src/lib/aiWriterClient';

test('short control examples can expand to the specified length without conflicting instructions', async (t) => {
  const original =
    'Operational control would have supervisors review overdue complaints daily and assign remedies.';
  const session = { outline: [{ id: 's', title: 'Control', content: original }] } as unknown as WriterSession;
  const detail =
    'Explain how a supervisor could apply operational control in 45 to 55 words, comparing actual performance against a target.';
  let outgoing = '';
  t.mock.method(globalThis, 'fetch', async (_url: unknown, opts: RequestInit) => {
    const request = JSON.parse(String(opts.body));
    outgoing = [request.systemPrompt, request.userPrompt].join('\n');
    return new Response(JSON.stringify({ text: original }));
  });
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  await api.patchSection(session, 's', [
    {
      id: 'argument_s_0',
      category: 'structure_and_content',
      severity: 'critical',
      title: 'Apply control',
      detail,
      matchSnippet: original,
      sectionId: 's',
      sectionTitle: 'Control',
      autoFixable: true,
    },
  ]);
  assert.match(outgoing, /45 to 55 words/);
  assert.doesNotMatch(outgoing, /keep the original length or shorter/i);
  assert.match(outgoing, /do not invent data/i);
});

test('course case directions require analysis beyond identifying topics and process steps', () => {
  const s = {
    contextFiles: [
      { name: 'brief.docx', content: 'Case study: Bikes\nA shop sells bikes to local students.' },
      {
        name: 'book.docx',
        content:
          'HR Chapters 1 and 2\nStudent concept reference\nChapter 1 Work\n| Delegation | Sharing authority for a specified purpose. |',
      },
    ],
    topic: 'People',
    instructions: 'Write a report.',
    writingLanguage: 'English',
    dispatchBrief: {},
    outline: [{ title: 'Analysis', targetWords: 350, guidanceNotes: '' }],
  } as unknown as WriterSession;
  const directions = [
    ['connected management cycle', /decision standard.+causal chain/i],
    ['two SMART goals and their cascade', /external assumption.+capacity calculation/i],
    ['For each method explain who makes the decision', /conflicting evidence/i],
    ['two practical leadership actions', /observable behaviour.+trust indicator/i],
    ['action-plan table', /sampling rule.+review cadence.+stop or expand/i],
  ] as const;
  for (const [task, expectation] of directions) {
    s.outline[0].guidanceNotes = task;
    assert.match(buildDispatchWritingPrompt(s, 0).userPrompt, expectation);
  }
  s.outline[0].guidanceNotes = 'Describe the company.';
  assert.doesNotMatch(
    buildDispatchWritingPrompt(s, 0).userPrompt,
    /trust indicator|capacity calculation|review cadence/i,
  );
});

test('control repair preserves the indicator measurement window when reviews are more frequent', () => {
  const issue = argumentChecks(
    ['Include examples of strategic, tactical and operational control.'],
    [
      '| KPI | Formula | Why it matters |',
      '|---|---|---|',
      '| Response compliance | Weekly: eligible cases resolved / all eligible cases | Timely response |',
      '',
      'Operational control is short-term planning.',
    ].join('\n'),
  );
  assert.ok(
    issue.some(
      (item) =>
        /Weekly: eligible cases/.test(item.instruction) && /measurement window/i.test(item.instruction),
    ),
  );
});

test('a combined control paragraph needs three distinct reviews, standards and responses, without losing the final decision', () => {
  const combined =
    'Operationally, a supervisor facing a delivery delay could reassign staff. Tactically, operations would revise schedules if Service time worsens against baseline. Strategically, top management would reconsider expansion if service remains unreliable. Top management retains the final expansion decision.';
  const figure =
    '| KPI | Formula | Why it matters |\n|---|---|---|\n| Service time | Weekly: minutes / completed orders | Speed |';
  const check = (text: string) =>
    argumentChecks(
      ['Include examples of strategic, tactical and operational control.'],
      figure + '\n\n' + text,
    );
  const weak = check(combined);
  assert.equal(weak.length, 1);
  assert.equal(weak[0].paragraph, combined);
  assert.match(weak[0].instruction, /preserve.*decision/i);
  assert.match(weak[0].instruction, /operational.*tactical.*strategic/i);
  assert.match(weak[0].instruction, /Weekly: minutes/);
  assert.equal(
    check(
      'Operationally, supervisors check pending orders daily against deadlines and reassign staff. Tactically, operations compares weekly Service time with the target and revises rosters. Strategically, executives review quarterly averages against the standard and delay expansion.',
    ).length,
    0,
  );
});

test('separate interpretation from assertions of evidence and redundant numeric premises in suitability judgements', () => {
  const content = [
    'Its wording is absent, so the evidence supports a communication problem, not a judgement about its content.',
    'Existing records and five departments suit a limited pilot within 22 stores. Check affordability before extension.',
  ];
  const criteria = ['Explain how the plan fits the company.'];
  const issues = argumentChecks(criteria, content.join('\n\n'));
  assert.ok(issues.some((i) => i.paragraph === content[0] && i.instruction.includes('We infer that')));
  assert.ok(issues.some((i) => i.paragraph === content[1] && /scale|size/i.test(i.instruction)));
  assert.equal(
    argumentChecks(
      criteria,
      'According to Smith (2020), the evidence supports a higher workload.\n\nThe company reports sales in 22 stores.',
    ).length,
    0,
  );
});

test('a plan repair may only target a separate plan discussion and must preserve analysis of all control levels', () => {
  const req = [
    'Include examples of strategic, tactical and operational control.',
    'action-plan table',
    'risks',
  ];
  const intro = '| Action | Owner |\n|---|---|\n| Fiscal review | Finance |\n\n';
  const levels =
    'Operationally, supervisors compare daily against deadlines. Tactically, operations checks weekly against baseline. Strategically, executives review quarterly against target.';
  const fit = 'This proposal fits the existing staff and structures and will improve performance.';
  const find = (s: string) =>
    argumentChecks(req, intro + s).find((x) => x.instruction.includes('Explain the budget decision'));
  assert.equal(find(levels + '\n\n' + fit)?.paragraph, fit);
  assert.equal(find(levels), undefined);
  assert.equal(
    find(
      levels +
        '\n\nFinance weighs cost against coverage. To guard against concealment, reconcile contacts and reports.',
    ),
    undefined,
  );
});

test('a pilot window and the formal baseline must be distinguished for the same indicator', () => {
  const req = ['Explain the control process and apply it to the company.'];
  const kpi =
    'First-month complaint, expenditure and service records establish initial baselines; the first quarter establishes turnover.';
  const earlier =
    'Controlling would compare service time and complaints with a baseline collected during the first two weeks.';
  const result = argumentChecks(req, kpi, earlier);
  assert.ok(result.some((i) => i.paragraph === kpi && /preliminary/i.test(i.instruction)));
  assert.equal(argumentChecks(req, kpi, 'The first two weeks would be a staffing exercise.').length, 0);
});

test('a sample policy before the monthly baseline does not hide a mismatched earlier service benchmark', () => {
  const now =
    'Use all eligible records without sampling. First-month complaint, expenditure and service records establish initial baselines; the first quarter establishes turnover.';
  const prior =
    'Controlling would compare service time and complaints with a baseline collected during the first two weeks.';
  const req = ['Explain the control process and apply it to the company.'];
  assert.ok(
    argumentChecks(req, now, prior).some((i) => i.paragraph === now && i.instruction.includes('preliminary')),
  );
  assert.equal(
    argumentChecks(req, now, 'Compare complaints with the baseline for the first full month.').length,
    0,
  );
});

test('role-first control examples require an actual comparison and a response at each level', () => {
  const req = ['Include examples of strategic, tactical and operational control.'];
  const weak = 'Operators check operational delays daily but compare weekly windows. Managers use weekly tactical reviews to revise capacity. Directors review monthly results strategically and reconsider investment.';
  const good = 'Operators check operational delays daily against the agreed deadline and reroute overdue work. Managers compare output weekly with the tactical target and adjust capacity when below target. Directors review results monthly against the strategic standard and suspend investment if costs exceed it.';
  const missingAction = good.replace(' and reroute overdue work', '');
  assert.deepEqual(argumentChecks(req, weak).map(c => c.paragraph), [weak]);
  assert.equal(argumentChecks(req, good).length, 0);
  assert.equal(argumentChecks(req, missingAction).length, 1);
  assert.equal(argumentChecks(req, 'Operational, tactical and strategic planning determine staff assignments.').length, 0);
});

test('only overlapping indicators require reconciliation and the reviewer never decides which period is official', () => {
  const req = ['Explain the control process.'];
  const prior = 'Returns use a baseline from the first three weeks.';
  const later = 'First-month returns establish the baseline.';
  const checks = argumentChecks(req, later, prior);
  assert.equal(checks.length, 1);
  assert.match(checks[0].instruction, /first three weeks/i);
  assert.doesNotMatch(checks[0].instruction, /complaints|service|quarter|sets the official/i);
  assert.equal(argumentChecks(req, 'First-month service records establish the baseline.', 'Compare complaints to the baseline from the first two weeks.').length, 0);
  assert.equal(argumentChecks(req, later, prior.replace('three weeks','month')).length, 0);
  assert.equal(argumentChecks(req, later, prior.replace('a baseline','a preliminary baseline')).length, 0);
});

test('an early project checkpoint cannot promise a full monthly financial result', () => {
  const task = ['Present this as an action-plan table.'];
  const plan = '| KPI | Formula | Why |\n|---|---|---|\n| Budget variance | Monthly costs minus approved budget | Cost |\n\n| Action | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|\n| Pilot | Operations | Days 12-55 | Budget variance | Day 20: comparable pilot results |';
  const description = 'Managers will reconcile financial information against approved costs.';
  const audit = (text: string) => argumentChecks(task, text).filter(i=> /interim/i.test(i.instruction));
  assert.equal(audit(description + '\n\n' + plan)[0]?.paragraph, description);
  assert.equal(audit(description + '\n\n' + plan.replace('Day 20','Day 55')).length, 0);
  assert.equal(audit(description + '\n\n' + plan.replace('comparable pilot results','interim spending versus the prorated pilot allowance')).length, 0);
  assert.equal(audit(description + '\n\n' + plan.replace('Monthly','Daily')).length, 0);
  assert.equal(audit(plan).length,0);
});

test('repairing a comparison must retain the proposed measurement window and forbid new figures', async (t) => {
  const original = 'The proposed baseline uses days 2-13.';
  const session = {outline:[{id:'s',title:'Control',content:original}]} as unknown as WriterSession;
  const detail = 'Preserve all definitions, baseline windows, validation rules and conditions. Clarify the interim check.';
  let prompt = '';
  t.mock.method(globalThis, 'fetch', async (_url: unknown, opts: RequestInit) => {
    prompt = JSON.parse(String(opts.body)).userPrompt;
    return new Response(JSON.stringify({text:'The proposed baseline uses days 3-11. This clarifies the interim check.'}));
  });
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  const result = await api.patchSection(session,'s',[{id:'argument_s_0',category:'structure_and_content',severity:'critical',title:'Clarify',detail,matchSnippet:original,sectionId:'s',sectionTitle:'Control',autoFixable:true}]);
  assert.doesNotMatch(prompt,/do not repeat dates/i);
  assert.match(prompt,/preserve.*numbers/i);
  assert.equal(result.content,original);
});

test('application requires concrete leadership behaviour linked to the chosen approach',()=>{
  const req=['Apply one leadership approach from class.'];
  const thin='Transformational leadership would build commitment to change. Messages alone cannot deliver results.';
  const developed='Transformational leadership would have team leads invite employees to challenge assumptions during a trial, so that staff influence decisions and see how reported issues change the procedure.';
  assert.equal(argumentChecks(req,thin)[0]?.paragraph,thin);
  assert.equal(argumentChecks(req,developed).length,0);
  assert.equal(argumentChecks(['Define leadership.'],thin).length,0);
  assert.equal(argumentChecks(req,thin+'\n\n'+developed).length,0);
});

test('a quantified cascade with only activities needs a contribution measure and a feasibility rationale',()=>{
  const req=['Write two SMART goals and show how they cascade.'];
  const note='Managers will check available resources before adopting the proposed targets.';
  const grid='| Goal | Target | Department | Team |\n|---|---|---|---|\n| Quality | Proposed 7% reduction | Train inspectors | Inspect samples |';
  assert.equal(argumentChecks(req,note+'\n\n'+grid)[0]?.paragraph,note);
  assert.equal(argumentChecks(req,note+' Team contribution would be the proportion of completed checks.\n\n'+grid).length,0);
  assert.equal(argumentChecks(req,grid).length,0);
  assert.equal(argumentChecks(['Write a vision.'],note+'\n\n'+grid).length,0);
});

test('a planning repair can expand without being instructed to edit unrelated pilot dates', async (t) => {
  const original='Planning uses a baseline from days 2-13.';
  const session={outline:[{id:'s',title:'Planning',content:original}]} as unknown as WriterSession;
  const detail='Preserve all original numbers and baseline windows. Within 135 words explain the mechanism.';
  let prompt='';
  t.mock.method(globalThis, 'fetch', async (_url:unknown, opts:RequestInit)=>{
    const q=JSON.parse(String(opts.body));prompt=q.systemPrompt+' '+q.userPrompt;
    return new Response(JSON.stringify({text:original+' The team checks progress.'}));
  });
  const api=createLiveDispatchApi(loadAiChatbotSettings(),[]);
  await api.patchSection(session,'s',[{id:'argument_s_0',category:'structure_and_content',severity:'critical',title:'Clarify',detail,matchSnippet:original,sectionId:'s',sectionTitle:'Planning',autoFixable:true}]);
  assert.doesNotMatch(prompt,/pilot start|original length or shorter/i);
  assert.match(prompt,/within 135 words/i);
});

test('a pilot decision requires a success criterion in the row or its explanation, not a promise of a report',()=>{
  const req=['Give an action-plan table with expected outcomes.'];
  const head='| Action | Timing | Owner | KPI | Expected outcome |\n|---|---|---|---|---|';
  const row='| Trial new booking process | Weeks 1-5 | Coordinator | Wait time | Documented decision to continue or revise |';
  const note='A coordinator would decide whether to expand the trial.';
  const check=(entry:string,tail:string)=>argumentChecks(req,[head,entry,'',tail].join('\n')).filter(c=>/success criterion/i.test(c.instruction));
  assert.equal(check(row,note)[0]?.paragraph,note);
  assert.equal(check(row,note+' Continue only if wait time falls below baseline.').length,0);
  assert.equal(check(row,note+' Continue if cost falls below baseline.').length,1);
  assert.equal(check(row.replace('Documented decision to continue or revise','Wait time below the approved target'),note).length,0);
  assert.equal(check(row.replace('Trial new booking process','Document bookings'),note).length,0);
  assert.equal(check(row,'')[0]?.paragraph,row);
});

test('a reporting ratio with a different event clock needs an explicit attribution rule',()=>{
  const req=['Choose four KPIs and present the KPI table.'];
  const table='| KPI | Formula | Purpose |\n|---|---|---|\n| Return rate | Returns received / orders dispatched, weekly | Quality |';
  const note='These definitions use weekly reporting windows.';
  const check=(text:string)=>argumentChecks(req,text).filter(c=>/reporting lag/i.test(c.instruction));
  assert.equal(check(note+'\n\n'+table)[0]?.paragraph,note);
  assert.equal(check(note+' Assign late returns to the original dispatch cohort.\n\n'+table).length,0);
  assert.equal(check(note+'\n\n'+table.replace('Returns received','Faulty orders dispatched')).length,0);
  assert.equal(check(note+'\n\n'+table.replace('received','received in the same cohort')).length,0);
});

test('planning tables flag vague team targets and procedural pilot outcomes as advice only',async()=>{
  const {planningTableAdvice}=await import('../../src/lib/dispatchRoom/manuscriptReview');
  const goals='| Goal | Proposed Target | Department Action | Team Action |\n|---|---|---|---|\n| Accuracy | Reduce defects by 9% | Provide training to every inspector | Inspect samples |';
  const actions='| Action | Owner | Timing | KPI | Expected outcome |\n|---|---|---|---|---|\n| Pilot dispatch | Manager | Week 4 | Delay rate | Day 30: Documented decision to continue or revise |';
  assert.equal(planningTableAdvice(goals.replace(' to every inspector','')).length,2);
  assert.equal(planningTableAdvice(goals).length,1);
  assert.equal(planningTableAdvice(goals.replace('Inspect samples','Inspect every batch before release')).length,0);
  assert.equal(planningTableAdvice(goals.replace('Inspect samples','Audit at least 90% of batches')).length,0);
  assert.equal(planningTableAdvice(actions).length,1);
  assert.equal(planningTableAdvice(actions.replace('Documented decision to continue or revise','Delay rate below baseline without extra cost')).length,0);
  assert.equal(planningTableAdvice(actions.replace('Pilot dispatch','Approve budget')).length,0);
  assert.equal(planningTableAdvice(goals+'\n\n'+actions).length,2);
  assert.equal(planningTableAdvice('Discuss a pilot and its expected outcome.').length,0);
});

test('a table column or ordinary noun does not authorize an unrelated course definition', () => {
  const entries = new Map([
    ['Concept source: ABC Chapters 1 and 2, Chapter 1, Responsibility. Definition: The duty to complete assigned work.', 'Responsibility'],
  ]);
  for (const body of ['| Action | Responsibility |\n|---|---|\n| Review | Manager |', 'The desk has responsibility for receipts.']) {
    assert.equal(courseNote(body, entries), undefined);
  }
});

test('a relevant course definition receives a readable exact attribution and no prompt labels', () => {
  const entries = new Map([
    ['Concept source: ABC Chapters 1 and 2, Chapter 1, Planning. Definition: Choose goals. Identify resources.', 'Planning'],
  ]);
  const note = courseNote('Planning means choosing goals and allocating available resources.', entries);
  assert.match(note ?? '', /ABC Chapters 1 and 2, Chapter 1, Planning/);
  assert.match(note ?? '', /“Choose goals\. Identify resources\.”/);
  assert.doesNotMatch(note ?? '', /Concept source:|Definition:/);
});

test('each case section keeps case facts and shared rules but excludes unrelated writing tasks',()=>{
 const content=['Case study: Riverbank bikes','A repair shop receives complaints.','Role','Use simple English.','1. Discuss planning. (CLO1, 5 marks)','Keep staff priorities clear.','2. Discuss staffing. (CLO2, 5 marks)','Calculate labour demand for the weekend.','Guidance for stronger grades','Do not invent interviews.'].join('\n');
 const session={topic:'Repairs',contextFiles:[{name:'case.docx',content},{name:'book.docx',content:'Management Chapters 1 and 2\nStudent concept reference\nChapter 1\n| Planning | Choose goals and identify resources. |'}],instructions:'A short report',writingLanguage:'English',dispatchBrief:{},outline:[{title:'1. Discuss planning.',content:'',targetWords:110,guidanceNotes:'Apply planning to the case.'},{title:'2. Discuss staffing.',guidanceNotes:'Calculate labour demand for the weekend.',content:'',targetWords:90}]} as unknown as WriterSession;
 const first=buildDispatchWritingPrompt(session,0).userPrompt;
 assert.match(first,/Keep staff priorities clear/);assert.match(first,/A repair shop receives complaints/);assert.match(first,/Do not invent interviews/);
 assert.doesNotMatch(first,/Calculate labour demand for the weekend/);
 assert.match(buildDispatchWritingPrompt(session,1).userPrompt,/Calculate labour demand for the weekend/);
 assert.match(buildDispatchWritingPrompt(session).userPrompt,/Calculate labour demand for the weekend/);
});

test('a course case keeps a short cross-task overview and highlights the nearest source for the current decision',()=>{
 const content=['Case study: Riverbank bikes','A repair shop receives complaints.','Role','Use simple English.','1. Discuss planning. (CLO1, 5 marks)','Keep staff priorities clear.','2. Discuss staffing. (CLO2, 5 marks)','Calculate labour demand for the weekend.','Guidance for stronger grades','Do not invent interviews.'].join('\n');
 const session={topic:'Repairs',contextFiles:[{name:'case.docx',content},{name:'book.docx',content:'Management Chapters 1 and 2\nStudent concept reference\nChapter 1\n| Planning | Choose goals and identify resources. |\n| Procurement | Buy goods. |'}],instructions:'A short report',writingLanguage:'English',dispatchBrief:{},outline:[{title:'1. Discuss planning.',content:'',targetWords:110,guidanceNotes:'Apply planning to the case.'},{title:'2. Discuss staffing.',guidanceNotes:'Calculate labour demand for the weekend.',content:'',targetWords:90}]} as unknown as WriterSession;
 const user=buildDispatchWritingPrompt(session,0).userPrompt;
 assert.match(user,/2\. Discuss staffing\./);
 const focus=user.slice(user.indexOf('Section requirements and assigned criteria:'));
 assert.match(focus,/Management Chapters 1 and 2, Chapter 1, Planning/);
 assert.doesNotMatch(focus,/Procurement/);
 assert.match(focus,/case evidence/i);
 assert.doesNotMatch(user,/Calculate labour demand for the weekend/);
});

test('prefer the heading concept and match its inflected form before incidental terms in handout order',()=>{
 const termRows=['Training','Management','Benefits','Risks','Controlling','Feedback control'].map(t=>`| ${t} | A specific entry about ${t} in the supplied course. |`).join('\n');
 const session={topic:'Workshops',instructions:'Write a report.',contextFiles:[{name:'project',content:'Case study: Riverbank bikes\nAn independent workshop struggles to meet growing repair demand.\nRole\nWrite a report.'},{name:'book',content:`Operations Chapters 9 and 10\nStudent concept reference\nChapter 9\n${termRows}`}],writingLanguage:'English',dispatchBrief:{},outline:[{title:'1. Design a control system.',content:'',targetWords:210,guidanceNotes:'Discuss training, management, benefits, risks and the feedback control process.'}]} as unknown as WriterSession;
 const prompt=buildDispatchWritingPrompt(session,0).userPrompt.split('Do not reproduce arrows or a glossary.')[1];
 assert.match(prompt,/^\s*Operations Chapters 9 and 10, Chapter 9, Controlling ->/);
 assert.match(prompt,/Chapter 9, Feedback control ->/);
});


test('fixed length: short control examples can expand to the specified length without conflicting instructions', async (t) => {
  const original =
    'Operational control would have supervisors review overdue complaints daily and assign remedies.';
  const session = { outline: [{ id: 's', title: 'Control', content: original }] } as unknown as WriterSession;
  const detail =
    'Explain how a supervisor could apply operational control in 70 words, comparing actual performance against a target.';
  let outgoing = '';
  t.mock.method(globalThis, 'fetch', async (_url: unknown, opts: RequestInit) => {
    const request = JSON.parse(String(opts.body));
    outgoing = [request.systemPrompt, request.userPrompt].join('\n');
    return new Response(JSON.stringify({ text: original }));
  });
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  await api.patchSection(session, 's', [
    {
      id: 'argument_s_0',
      category: 'structure_and_content',
      severity: 'critical',
      title: 'Apply control',
      detail,
      matchSnippet: original,
      sectionId: 's',
      sectionTitle: 'Control',
      autoFixable: true,
    },
  ]);
  assert.match(outgoing, /70 words/);
  assert.doesNotMatch(outgoing, /keep the original length or shorter/i);
  assert.match(outgoing, /do not invent data/i);
});
import {caseConsistency as checkCaseConflict} from '../../src/lib/dispatchRoom/caseConsistency';
for(const [statement,expected] of [
 ['Formal training and mentoring are both present at the workshop, but formal training is overused, while mentoring is missing.',true],
 ['A recovery policy and insurance are both present, but a recovery policy is missing.',true],
 ['Formal training and mentoring are both present, but mentoring is underused.',false],
 ['Formal training and mentoring are both present, but tracking is missing.',false],
 ['Formal training and mentoring are both present in the handbook, but mentoring is missing in practice.',false],
] as const) test('separate absence from underuse or scope: '+statement,()=>{
 const hits=checkCaseConflict([{id:'case',title:'People',content:statement}], 'Case study: Workshops\nSome technicians complain about supervisors.\nRole');
 assert.equal(hits.length,expected?1:0);
 if (expected){assert.equal(hits[0].matchSnippet,statement);assert.match(hits[0].detail,/case evidence/i);}
});

test('a contradiction repair gets the actual comparison, never a hypothetical recommendation', async(t)=>{
 const original='Formal training and mentoring are both present at the workshop, but formal training is overused, while mentoring is missing.';
 const facts='Case study: Workshops\nTechnicians receive more formal training than mentoring.\nRole\nAdvise managers.';
 const content=`${original} Worker opinions vary.`;
 const session={contextFiles:[{name:'brief',content:facts}],outline:[{id:'s',title:'Staff',content}]} as unknown as WriterSession;
 const issues=checkCaseConflict(session.outline,facts);
 let prompt='';
 t.mock.method(globalThis,'fetch',async (_url:unknown,opts:RequestInit)=>{
  prompt=JSON.parse(String(opts.body)).userPrompt;
  return new Response(JSON.stringify({text:'The workshop favours formal training over mentoring, but this does not establish that mentoring is absent.'}));
 });
 const patch=await createLiveDispatchApi(loadAiChatbotSettings(),[]).patchSection(session,'s',issues);
 assert.match(prompt,/Technicians receive more formal training than mentoring/);
 assert.doesNotMatch(prompt,/hypothetical recommendation|Advise managers/);
 assert.match(patch.content,/does not establish.*absent\. Worker opinions vary\./);
});

test('repair an expansion condition using only linked measures while retaining the conflict rule and safeguards', async t => {
  const table = '| KPI | Formula | Why |\n|---|---|---|\n| Timely repairs | Weekly completed / due | Proposed 90% standard |\n| First contact resolution | Weekly resolved / total | Test proposed 95% target |';
  const plan = '| Action | Timing | Expected outcome | KPI | Owner |\n|---|---|---|---|---|\n| Pilot workshop hours | Baseline day 14, decision day 90 | Standards tested before expansion | Timely repairs; First contact resolution | Director |';
  const tail = 'Supervisors review repairs daily. Strategically, the director would expand only if service thresholds and affordable capacity coincide; conflicting results would pause expansion and reopen investment. Coaching uses time. Protected hours limit disruption.';
  const req = ['Give an action-plan table with expected outcomes.'];
  const api = createLiveDispatchApi(loadAiChatbotSettings(), []);
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({text:'The pilot succeeded by day 14. Expansion is approved.'})));
  async function run(grid: string, note: string) {
    const original = [grid,plan,note].join('\n\n');
    const check = argumentChecks(req,original).find(c=>/success criterion/.test(c.instruction))!;
    const session = {outline:[{id:'s',title:'Controls',content:original}]} as unknown as WriterSession;
    return api.patchSection(session,'s',[{id:'argument_s_0',category:'structure_and_content',severity:'critical',title:'Clarify',detail:check.instruction,matchSnippet:check.paragraph,sectionId:'s',sectionTitle:'Controls',autoFixable:true}]);
  }
  const fixed = await run(table,tail);
  assert.equal(fixed.applied,true);
  const end = fixed.content.split('\n\n').at(-1)!;
  assert.match(end,/Timely repairs and First contact resolution.*proposed targets.*baseline/i);
  assert.ok(end.endsWith(tail.slice(tail.indexOf('; conflicting'))));
  assert.match(end,/director would expand only if .*affordable capacity/i);
  assert.doesNotMatch(end,/\d/);
  assert.equal(argumentChecks(req,fixed.content).filter(c=>/success criterion/.test(c.instruction)).length,0);
  assert.equal((await run(table.replace('First contact resolution','Cost'),tail)).applied,false);
  assert.equal((await run(table.replace('proposed 95% target','Unresolved'),tail)).applied,false);
});

for (const [guidance,expected] of [
  ['Write two SMART goals and show the cascade.', /measurable contribution.*department.*team/i],
  ['Recommend two practical leadership actions.', /shared goal.*behaviour.*motivation/i],
  ['Provide a KPI table and an action-plan table.', /numerator.*denominator.*same.*cohort/i],
  ['Provide a KPI table and an action-plan table.', /baseline.*before.*intervention/i],
] as const) {
  test('course case checks the depth of decisions and measures '+expected,()=>{
    const session={topic:'Repairs',contextFiles:[{name:'case.docx',content:'Case study: Riverbank bikes\nA repair shop receives complaints.\nRole\nUse simple English.'},{name:'book.docx',content:'Management Chapters 1 and 2\nStudent concept reference\nChapter 1\n| Planning | Choose goals and identify resources. |'}],instructions:'A short report',writingLanguage:'English',dispatchBrief:{},outline:[{title:'1. Discuss planning.',content:'',targetWords:310,guidanceNotes:guidance}]} as unknown as WriterSession;
    assert.match(buildDispatchWritingPrompt(session,0).userPrompt,expected);
    session.outline[0].guidanceNotes='Explain the procurement process.';
    assert.doesNotMatch(buildDispatchWritingPrompt(session,0).userPrompt,expected);
  });
}

import {planningTableAdvice} from '../../src/lib/dispatchRoom/manuscriptReview';

test('turnover formula names its period and headcount basis, or gives the shared definition in prose',()=>{
 const hdr='| KPI | Formula | Why it matters |\n|---|---|---|\n';
 const table=hdr+'| Staff Turnover | (Number of employees who left the company) / (Total number of employees) | Retention |';
 assert.match(planningTableAdvice(table).join(' '),/kỳ đo.*nhân sự/i);
 assert.deepEqual(planningTableAdvice(table+'\n\nTurnover is monthly and uses average daily headcount.'),[]);
 assert.deepEqual(planningTableAdvice(hdr+'| Voluntary turnover | Monthly departures / average monthly headcount | Retention |'),[]);
 assert.deepEqual(planningTableAdvice(hdr+'| Inventory turnover | Annual sales / average stock | Stocks |'),[]);
});
test('satisfaction percentages explain who responded without assuming every customer was surveyed',()=>{
 const hdr='| KPI | Formula | Why it matters |\n|---|---|---|\n';
 const table=hdr+'| Customer Satisfaction | (Number of satisfied customers) / (Total number of customers) | Feedback |';
 assert.match(planningTableAdvice(table).join(' '),/phản hồi.*mẫu số/i);
 assert.deepEqual(planningTableAdvice(table.replace('Total number of customers','Total respondents')),[]);
 assert.deepEqual(planningTableAdvice(table+'\n\nAll customers responded to the survey.'),[]);
});

test('a 90-day plan needs a measurable checkpoint and identifiable KPIs even in reverse table order',()=>{
 const hdr='Three actions for the next 90 days\n| Action | Owner | Timing | KPI | Expected Outcome |\n|---|---|---|---|---|\n';
 const plan='| Training | HR | Week 1 | Operational Efficiency | Reduce costs by 10% within 18 months |';
 const measures='\n\n| KPI | Formula | Why |\n|---|---|---|\n| Cost | Weekly spend | Budget |\n| Delay | Weekly late orders | Quality |';
 const warnings=planningTableAdvice(hdr+plan+measures).join(' ');
 assert.match(warnings,/18 months.*90 ngày/);
 assert.match(warnings,/operational efficiency.*bảng KPI/);
 const ok=plan.replace('Operational Efficiency','Cost; Delay').replace('Reduce costs','Day 90 verify savings and reduce costs');
 assert.deepEqual(planningTableAdvice(hdr+ok+measures),[]);
 assert.deepEqual(planningTableAdvice(hdr.replace('90 days','18 months')+plan.replace('Operational Efficiency','Cost')+measures),[]);
});

test('daily operations must use a compatible measure instead of reinterpreting monthly turnover',()=>{
 const req=['Include examples of strategic, tactical and operational control.'];
 const table='| KPI | Formula | Why |\n|---|---|---|\n| Staff Turnover | Employees leaving during the month / average headcount for that month | Capacity |\n| Delivery Delays | Delayed deliveries / all deliveries | Service |';
 const bad='Operational Control: A shift supervisor compares daily actual performance against a target using the metric Staff Turnover.';
 const check=(line:string)=>argumentChecks(req,table+'\n\n'+line);
 assert.equal(check(bad).length,1);
 const issue=check('Operational Control: This involves daily planning.')[0];
 assert.match(issue.instruction,/Delivery Delays/);
 assert.doesNotMatch(issue.instruction,/Staff Turnover/i);
 assert.equal(check('Operational Control: Each day the supervisor checks Delivery Delays against the service target and reroutes late orders.').length,0);
 assert.equal(check('Operational Control: Each day the manager logs departures for the monthly Staff Turnover review.').length,0);
 assert.equal(check('Tactical Control: A manager compares monthly Staff Turnover against a target and adjusts coaching.').length,0);
});

test('a repeated summary of two methods cannot reassign approval without stating the exception',()=>{
 const req=['Recommend two practical methods.','For each method identify who makes the decision and how departments communicate and follow up.'];
 const first='The first method lets the operations manager approve inventory changes. Purchasing records the decision and Finance reviews the log weekly.';
 const second='The second method uses evidence. HR approves training, records attendance and reviews the result.';
 const summary='The first method assigns decision rights to the head office. The head office approves the action and reviews the log weekly.';
 const inspect=(note:string)=>argumentChecks(req,[first,second,note].join('\n\n'));
 assert.match(inspect(summary)[0]?.problem??'',/thẩm quyền/);
 assert.equal(inspect(summary.replace('the action','only exceptions above the limit')).length,0);
 assert.equal(inspect(first).length,0);
});

test('require genuine use of case evidence for the management cycle and qualify speculative bias diagnoses',()=>{
 const cycle='Planning involves choosing a goal. Organizing involves coordinating resources. Leading involves guiding people. Controlling involves measuring results.';
 const req=['Explain why planning, organising, leading and controlling must work as one connected management cycle.'];
 assert.match(argumentChecks(req,cycle)[0]?.instruction??'',/one incident/);
 assert.equal(argumentChecks(req,cycle+' For example, the supervisor uses a complaint log to revise the next shift plan.').length,0);
 assert.equal(argumentChecks([],cycle).length,0);
});
test('groupthink is not established by one dominant voice',()=>{
 const bias='One problem observed in the case is the bandwagon effect because of the loudest person. Another group decision-making problem is groupthink and suppression of dissent.';
 const task=['Identify two decision-making biases or group decision-making problems from the case.'];
 assert.match(argumentChecks(task,bias)[0]?.instruction??'',/dissent/i);
 assert.equal(argumentChecks(task,bias+' This is only a hypothesis, not demonstrated by the case.').length,0);
});

test('a conditional stock incident does not confer exception status on all head office approvals',()=>{
 const req=['Recommend two practical methods.','For each method identify who makes the decision and how departments communicate and follow up.'];
 const first='The first method is delegation. The operations manager approves supply requests. Purchasing records the decision and Finance reviews the log weekly.';
 const second='The second method uses evidence. HR approves training, records attendance and reviews the result.';
 const clash='The first method assigns decision rights to the head office, with supervisors implementing actions. For example, if a delivery is delayed, the head office approves the action and reviews the log weekly.';
 const inspect=(note:string)=>argumentChecks(req,[first,second,note].join('\n\n'));
 assert.match(inspect(clash)[0]?.problem??'',/thẩm quyền/);
 assert.equal(inspect(clash.replace('if a delivery is delayed','if spending exceeds the cap')).length,0);
});

test('a mixed paragraph about internal and assumed external factors must retain the internal evidence',()=>{
 const p='An internal factor is unclear authority. Supervisors wait for approval. An external factor is market competition. Planning needs flexibility.';
 const issue=argumentChecks(['Clearly label any assumed external condition.'],p)[0];
 assert.equal(issue?.paragraph,'An external factor is market competition. Planning needs flexibility.');
});
test('case planning and leadership need concrete application even when generic paragraphs are long',()=>{
 const plan='The difference between strategic, tactical, and operational planning is that strategic planning is long-term and focuses on the overall direction of the company, tactical planning is mid-term and focuses on specific goals, and operational planning is short-term and focuses on day-to-day operations.';
 const task=['Explain the difference between strategic, tactical and operational planning, and apply each one to the company.'];
 assert.equal(argumentChecks(task,plan).length,1);
 assert.equal(argumentChecks(task,plan+' For example, the operations manager would pilot revised routes and check late orders at the end of each shift.').length,0);
});
test('generic feedback needs a decision and a check',()=>{
 const action='The second action, providing regular feedback and support to employees, would help to improve motivation and retention. By providing regular feedback, managers could help employees to understand their performance and improve their skills.';
 assert.equal(argumentChecks(['Recommend two practical leadership actions to improve motivation, trust, and staff retention.'],action).length,1);
});

test('an ambiguous course term follows a matching chapter context in either document order',()=>{
 const leadership='Chapter 8 Leading people\n| Leadership | Help staff work toward a common purpose. |\n| Power | Capacity to influence the behaviour of other people. |';
 const motivation='Chapter 7 Motivation\n| Power | A need to influence an outcome. |\n| Motivation | Direction and persistence of effort. |';
 for (const chapters of [[motivation,leadership],[leadership,motivation]]){
 const session={topic:'Workshop teams',instructions:'Write an analysis.',contextFiles:[{name:'case',content:'Case study: Riverbank bikes\nSeveral experienced staff find supervisors overbearing.\nRole\nWrite an analysis.'},{name:'book',content:'Management Chapters 7 and 8\nStudent concept reference\n'+chapters.join('\n')}],writingLanguage:'English',dispatchBrief:{},outline:[{title:'1. Evaluate leadership, power and motivation.',content:'',targetWords:220,guidanceNotes:'Explain leadership. Evaluate position power and personal power. Compare leadership approaches.'},{title:'2. Explain motivation and power.',content:'',targetWords:160,guidanceNotes:'Explain motivation and the need for power.'}]} as unknown as WriterSession;
 const focus=(i:number)=>buildDispatchWritingPrompt(session,i).userPrompt.split('Do not reproduce arrows or a glossary.')[1];
 assert.match(focus(0),/Chapter 8, Power -> Capacity to influence/);
 assert.doesNotMatch(focus(0),/Chapter 7, Power ->/);
 assert.match(focus(1),/Chapter 7, Power -> A need to influence/);
 }
});

test('course evidence in a leadership comparison includes distinct power bases and excludes the competing meaning throughout',()=>{
 const caseFile='Case study: Riverbank bikes\nManagers use formal position power more than personal power. Trust is weak.\nRole\nEvaluate leadership.';
 const course=`Management Chapters 7 and 8
Student concept reference
Chapter 7 Motivation
| Power | A personal need for influence over outcomes. |
Chapter 8 Leading people
| Leadership | Guiding people towards a shared result. |
| Power | Capacity to affect the actions of others. |
| Expert | Power from useful knowledge and skill. | The mechanic teaches on a bicycle. |
| Referent | Power from respect, trust and identification. |
| Legitimate | Power from a formal position. |
| Manager and leader | The roles can overlap in the same job. |`;
 const session={topic:'Workshop teams',instructions:'Write an analysis.',contextFiles:[{name:'case',content:caseFile},{name:'course',content:course}],writingLanguage:'English',dispatchBrief:{},outline:[{title:'1. Evaluate leadership and power.',content:'',targetWords:260,guidanceNotes:'Discuss position power and personal power. Explain the difference between a leader and a manager. Recommend two practical leadership actions.'}]} as unknown as WriterSession;
 const prompt=buildDispatchWritingPrompt(session,0).userPrompt;
 assert.doesNotMatch(prompt,/personal need for influence|mechanic teaches/);
 for(const term of ['Legitimate','Expert','Referent','Manager and leader','Power'])assert.match(prompt,new RegExp('Chapter 8, '+term+'[. ]'));
 assert.match(prompt,/formal position power more than personal power/);
});

test('action plan identifies outcome measures absent from its KPI table without rejecting extra defined measures',()=>{
 const req=['Present four KPIs in a table.','Give an action-plan table with expected outcomes.'];
 const kpis='| KPI | Formula | Why it matters |\n|---|---|---|\n| Staff Turnover | leavers / staff | costs |\n| Late orders | delayed orders | reliability |';
 const plan='| Action | Timing | Expected outcome | KPI | Owner |\n|---|---|---|---|---|\n| Train staff | Week 3 | Improve retention | Staff Turnover; Customer Satisfaction | Director |';
 const issues=(draft:string)=>argumentChecks(req,draft).filter(c=>/Customer Satisfaction/.test(c.problem));
 assert.equal(issues(kpis+'\n\n'+plan).length,1);
 assert.equal(issues(kpis+'\n| Customer Satisfaction | satisfied respondents / respondents | quality |\n\n'+plan).length,0);
 assert.equal(issues(plan).length,0);
});

test('reject a fictitious spending approval in a recommendation when the case is silent',()=>{
 const req=['Defend why your recommendations are suitable and what future benefit you expect.'];
 const text='A budget decision was made to allocate resources for a clinic. The expected benefit is faster support.';
 const problems=(draft:string)=>argumentChecks(req,draft).filter(c=>/budget decision was made/i.test(c.paragraph)&&/budget approval/i.test(c.instruction));
 assert.equal(problems(text).length,1);
 assert.equal(problems('If a budget decision was made to allocate resources, request a record of it.').length,0);
});

test('a comparison is not evidence of absence when the subject is followed by a definition',()=>{
 const facts='Case study: Workshops\nManagers use formal position power more than personal power.\nRole\nGive advice.';
 const issue=(content:string)=>checkCaseConflict([{id:'a',title:'Team',content} as WriterSession['outline'][number]],facts);
 assert.equal(issue('Personal power, which comes from respect and trust, is missing.').length,1);
 assert.equal(issue('Personal power, which comes from respect and trust, is less prominent.').length,0);
 assert.equal(issue('It does not follow that personal power, which comes from trust, is missing.').length,0);
});

test('recheck a dependent claim of absence after the leading sentence has been corrected',()=>{
 const facts='Case study: Workshops\nManagers use formal position power more than personal power.\nRole\nGive advice.';
 const issue=(content:string)=>checkCaseConflict([{id:'a',title:'Team',content} as WriterSession['outline'][number]],facts);
 const head='Managers use formal position power more than personal power. ';
 assert.equal(issue(head+'This lack of personal power undermines motivation.').length,1);
 assert.equal(issue(head+'This lack of personal power in another organisation is hypothetical.').length,0);
 assert.equal(issue(head+'This limited use of personal power could weaken motivation.').length,0);
 assert.equal(issue('This lack of personal power may be limited to contractors.').length,0);
});

test('a comparison cannot support an absolute absence after a contrasting clause',()=>{
 const facts='Case study: Workshops\nManagers use formal position power more than personal power.\nRole\nGive advice.';
 const issue=(content:string)=>checkCaseConflict([{id:'a',title:'Team',content} as WriterSession['outline'][number]],facts);
 const sentence="The company's use of position power is overused, while personal power is missing.";
 assert.equal(issue(sentence)[0]?.matchSnippet,sentence);
 assert.equal(issue(sentence.replace('missing','used less often')).length,0);
 assert.equal(issue('It is wrong to say formal power dominates, while personal power is missing.').length,0);
});

test('recording a metric or reporting some departures does not establish the level of turnover',()=>{
 const issue=(content:string,extra='')=>checkCaseConflict([{id:'a',title:'Team',content}],`Case study: Station\nSeveral experienced staff members have resigned. The company records staff turnover and costs. ${extra}\nRole\nExplain high staff turnover.`);
 const claim='This is evident in the high staff turnover and the lack of employee engagement.';
 assert.equal(issue(claim)[0]?.matchSnippet,claim);
 assert.equal(issue('Staff turnover is high.').length,1);
 assert.equal(issue(claim,'Staff turnover is high.').length,0);
 assert.equal(issue('High staff turnover could affect service. Check whether staff turnover is high.').length,0);
});

test('categorical bias diagnoses need evidence even across paragraph boundaries',()=>{
 const issue=(content:string,extra='')=>checkCaseConflict([{id:'a',title:'Choices',content}],`Case study: Station\nManagers often rely on habit or the loudest person in meetings. ${extra}\nRole\nDiscuss groupthink and confirmation bias.`);
 const a='Confirmation bias is evident in the disconnected goals.';
 const b='Groupthink is also present, as managers prioritize agreement.';
 const c='Two distinct biases in the case are confirmation bias and groupthink.';
 assert.deepEqual(issue(`${c}\n${a} ${b}`).map(r=>r.matchSnippet),[c,a,b]);
 assert.equal(issue(a+' '+b,'Managers selectively seek evidence supporting their existing beliefs and pressure colleagues to agree.').length,0);
 assert.equal(issue('Groupthink may be a risk. The case does not show that confirmation bias is present.').length,0);
});

test('paraphrasing unsupported diagnoses or moving turnover into a consequence does not resolve them',()=>{
 const facts='Case study: Station\nManagers rely on habit or the loudest person in meetings. HR records staff turnover.\nRole\nDiscuss groupthink.';
 const issue=(content:string)=>checkCaseConflict([{id:'a',title:'Choices',content}],facts);
 for (const sentence of ['The case highlights confirmation bias and groupthink as key management issues.', 'Poor coordination led to repeated orders and high staff turnover.', 'The case highlights groupthink as a key issue, leading to high staff turnover.']) assert.equal(issue(sentence)[0]?.matchSnippet,sentence);
 assert.equal(issue('The case highlights the risk of groupthink. High staff turnover could follow.').length,0);
});

test('a recorded metric cannot serve as evidence of a level just by changing the attribution verb',()=>{
 const facts='Case study: Station\nHR records monthly staff turnover.\nRole\nExplain concepts.';
 const issues=(content:string)=>checkCaseConflict([{id:'a',title:'Staff',content}],facts);
 for(const claim of ['Trust is low, as evidenced by high staff turnover and poor communication.', 'Poor morale is reflected in high staff turnover.', 'Managers attribute high staff turnover to low trust.']) assert.equal(issues(claim)[0]?.matchSnippet,claim);
 for(const generic of ['High staff turnover indicates a possible problem.', 'High staff turnover can affect service.', 'Assess the risk of high staff turnover.', 'There is no evidence of high staff turnover.', 'Monitor staff turnover weekly.']) assert.equal(issues(generic).length,0);
});

test('the repair can isolate a recorded indicator from a false attribution without inferring its level',async t=>{
 const facts='Case study: Station\nThe company records staff turnover and costs. Staff report low trust and poor communication.\nRole\nDiscuss retention.';
 const sentence='Managers report low trust, as evidenced by high staff turnover and poor communication.';
 const content='An independent observation. '+sentence+' Keep this conclusion.';
 const section={id:'s',title:'Leadership',content};
 const session={outline:[section],instructions:facts,contextFiles:[],topic:'Team'} as unknown as WriterSession;
 const findings=checkCaseConflict([section],facts);
 assert.equal(findings.length,1);
 t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({text:sentence})));
 const patch=await createLiveDispatchApi(loadAiChatbotSettings(),[]).patchSection(session,'s',findings);
 assert.equal(patch.content,'An independent observation. Managers report low trust. The case records staff turnover but gives no rate or benchmark to judge its level. Keep this conclusion.');
 assert.equal(checkCaseConflict([{...section,content:patch.content}],facts).length,0);
});

test('a 14-day turnover denominator is explicit but an unrelated time window cannot qualify it',()=>{
 const table='| KPI | Formula | Why |\n|---|---|---|\n| Staff turnover | departures / average headcount over the same 14-day period x 100 | retention |';
 assert.deepEqual(planningTableAdvice(table),[]);
 assert.ok(planningTableAdvice(table.replace('14-day ','')+'\n\nService data are reviewed every 14 days.').length);
 assert.ok(planningTableAdvice(table.replace('average ','')).length);
});
