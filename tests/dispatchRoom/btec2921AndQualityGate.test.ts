import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMissionCognitively,
  resolveMissionClarifications,
  runMissionPipeline,
} from '../../src/lib/dispatchRoom/orchestrator';
import {
  resolveProfileForRole,
  runLocalAiDetectorV3OnText,
} from '../../src/lib/dispatchRoom/liveDispatchApi';
import {
  runRubricAuditorWorker,
  runVoiceEditorHumanizationPass,
} from '../../src/lib/dispatchRoom/specialistWorkers';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { DispatchBlackboard, RoleTokenUsage } from '../../src/lib/dispatchRoom/types';

export const BTEC_2921_PART1_BRIEF = `
Unit name: Managing and Leading Change
Assignment part 1 Brief
Programme Title: Pearson BTEC Level 5 Higher National Diploma in Business
Unit Number and Title: Unit 24: Managing and Leading Change
Assignment Title: Drivers of change and impacts on organization

Submission format:
- This assignment is an Individual report and specifically.
- You must use font Times New Roman or Arial size 12, line spacing at 1.5. Margins must be left: 1 inch; right: 1 inch; top: 1 inch and bottom: 1 inch.
- You should use in text references and a list of all cited sources at the end of the essay by applying Harvard referencing style.
- The recommended word limit is 3000-3500 words (+/-10%), excluding the tables, graphs, diagrams, appendixes, and references.

Unit Learning Outcomes
LO1 Produce a comparative analysis of the different types and drivers of change in business.
LO2 Evaluate the impact of change on organizational behaviour

Vocational scenario
As a newly appointed change agent/ manager in a selected company (either international or local), you are asked to write a report to the Board of Director (BOD) about the readiness of that organization for a change plan.

Assignment activity and guidance
(1) Review a range of contemporary examples of organizational change and their impact on business operations.
(2) An overview of the selected organization
(3) An analysis to identify external and internal sources of changes and identify the drivers of change inside & outside of that organization
- Identify the external & internal sources of changes (using PESTEL and SWOT analysis) then indicate the drivers of change.
(4) An evaluation of how related drivers of change affect leadership, team, individual behaviours, and their responses to change
(5) Make recommendations with valid justifications for the company in the level of business strategy and operations to have better response to the identified changes

Textbooks:
Esther Cameron and Mike Green (2020), Making sense of change management, 5th edition, Kogan Page
Collin A. Carnall (2007), Managing Change in Organizations, 5th edition, Pearson
Thomas G. Cummings and Christopher G. Worley (2015), Organization Development & Change, 10th edition, CENGAGE
Optional reading: University of Exeter, Understanding the Drivers of change (Burke-Litwin Model)

P1 Review a range of contemporary examples of organisational change and their impact on business operations.
P2 Compare drivers for change and their influence on organisational change.
M1 Analyse drivers for change and the types of organisational change they have affected.
P3 Analyse how leadership and individual behaviour in organisations can be affected by change.
P4 Evaluate measures that can be taken to minimise negative impacts of change on organisational behaviour.
M2 Critically evaluate the long-term implications of change on organisational behaviour.
D1 Make justified recommendations that would minimise the impact of organisational change on organisational behaviour.
`;

export const BTEC_2921_PART2_BRIEF = `
Unit name: Managing and Leading Change
Assignment part 2 Brief
Programme Title: Pearson BTEC Level 5 Higher National Diploma in Business
Unit Number and Title: Unit 24: Managing and Leading Change
Assignment Title: Drivers of change and impacts on organization

Submission format:
- This assignment is an Individual report and specifically.
- You must use font Times New Roman size 12, line spacing at 1.5. Margins must be left: 1 inch; right: 1 inch; top: 1 inch and bottom: 1 inch.
- You should use in text references and a list of all cited sources at the end of the essay by applying Harvard referencing style.
- The recommended word limit is 2000 - 2500 words (+/-10%), excluding the tables, graphs, diagrams, appendixes, and references.

Unit Learning Outcomes
LO3 Examine different leadership techniques in decision-making for managing resistance to change and overcoming barriers
LO4 Recommend a range of change leadership approaches to change initiatives

Transferable skills and competencies developed:
- Apply force field analysis to analyze both driving and resisting forces
- The ability to provide information based on collation, analysis, and interpretation of data.

Assignment activity and guidance
(1) Introduction of the Selected Company and Rationale for Change
(2) Description of the Implemented (or Proposed) Change
(3) Driving and Resisting Forces for Change
- Apply Lewin's Force Field Analysis to map driving and resisting forces.
(4) Leadership Approaches and Change Models
- Recommend leadership approaches and change models to successfully lead the change (e.g., Kotter's 8-Step, Lewin's Change Model, ADKAR).
- Analyse the use of leadership approaches and models (Kotter, ADKAR, Lewin, McKinsey 7S) in the selected company.

Reference books:
Esther Cameron and Mike Green (2020), Making sense of change management, 5th edition, Kogan Page
Collin A. Carnall (2007), Managing Change in Organizations, 5th edition, Pearson
Thomas G. Cummings and Christopher G. Worley (2015), Organization Development & Change, 10th edition, CENGAGE

P5 Investigate forces for and against change and how they affect leadership decision-making in organisations.
P6 Discuss effective leadership techniques for managing resistance to change and overcoming barriers.
M3 Apply force field analysis to analyse both driving and resisting forces to show how they influence leadership techniques for decision-making.
P7 Recommend change leadership approaches and models to support the management of change initiatives to meet organisational vision and goals.
M5 Analyse the use of leadership approaches and models for supporting the management of change initiatives.
D2 Critically analyse different leadership techniques, approaches and models in relation to the drivers and resisting forces.
`;

test('BTEC 2921 Part 1 & Part 2 Cognitive Brief Analyst: extracts exact sections (1)-(5)/(1)-(4), word ranges, Harvard style, frameworks, P/M/D criteria, and NEVER triggers bogus SPSS survey', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();

  const m1 = await createMissionCognitively({
    prompt: 'Làm bài assignment này cho Vinamilk',
    uploadedFiles: [
      {
        id: 'btec_p1',
        name: 'BTEC_Unit24_Part1_2921.pdf',
        mimeType: 'application/pdf',
        textContent: BTEC_2921_PART1_BRIEF,
        wordCount: 480,
      },
    ],
    vaultSnapshot: vault,
  });

  const bp1 = m1.workOrder.blueprint!;
  assert.equal(bp1.writingLanguage, 'English');
  assert.equal(bp1.citationStyle, 'Harvard');
  assert.equal(bp1.targetWordCount, 3250, '3000-3500 words range must resolve to midpoint 3250');
  assert.deepEqual(bp1.wordRange, { min: 3000, max: 3500 });
  assert.equal(bp1.dataStrategy, 'none', 'Qualitative BTEC brief must NOT trigger SPSS survey');
  assert.ok(bp1.requiredFrameworks?.includes('PESTEL Analysis'));
  assert.ok(bp1.requiredFrameworks?.includes('SWOT Analysis'));
  assert.ok(!bp1.requiredFrameworks?.includes('Burke-Litwin Model'));
  assert.match(bp1.optionalResources!.join(' '), /Burke-Litwin/);
  assert.ok((bp1.rubricCriteria || []).some((c) => c.startsWith('D1:')));
  assert.ok(bp1.exactSections.filter((s) => s.targetWords > 0).length === 5);

  const m2 = await createMissionCognitively({
    prompt: 'Làm bài assignment này',
    uploadedFiles: [
      {
        id: 'btec_p2',
        name: 'BTEC_Unit24_Part2_2921.pdf',
        mimeType: 'application/pdf',
        textContent: BTEC_2921_PART2_BRIEF,
        wordCount: 460,
      },
    ],
    vaultSnapshot: vault,
  });

  const bp2 = m2.workOrder.blueprint!;
  assert.equal(bp2.writingLanguage, 'English');
  assert.equal(bp2.citationStyle, 'Harvard');
  assert.equal(bp2.targetWordCount, 2250, '2000 - 2500 words range must resolve to midpoint 2250');
  assert.deepEqual(bp2.wordRange, { min: 2000, max: 2500 });
  assert.equal(bp2.dataStrategy, 'none', 'BTEC transferable skill "interpretation of data" must NOT trigger SPSS');
  assert.ok(bp2.requiredFrameworks?.includes("Lewin's Force Field Analysis"));
  assert.ok(bp2.requiredFrameworks?.includes("Kotter's 8-Step Change Model"));
  assert.ok(bp2.requiredFrameworks?.includes('ADKAR Change Model'));
  assert.ok(bp2.requiredFrameworks?.includes('McKinsey 7S Framework'));
  assert.ok((bp2.rubricCriteria || []).some((c) => c.startsWith('D2:')));
  assert.ok(bp2.exactSections.filter((s) => s.targetWords > 0).length === 4);
  assert.ok(
    m2.workOrder.assignedRoster.includes('integrity_humanizer'),
    'Voice Editor & Local AI/Plagiarism Gate must ALWAYS be in full_research_dag roster'
  );
  const waveFlat = m2.workOrder.estimatedWaves.flat();
  assert.ok(
    waveFlat.indexOf('integrity_humanizer') < waveFlat.indexOf('word_formatter'),
    'integrity_humanizer must execute BEFORE word_formatter exports .DOCX'
  );
});

test('Role API Routing: Perplexity sonar-pro uses /chat/completions baseUrl and missing key throws loudly (NO silent fallback)', () => {
  const settings = {
    ...DEFAULT_AI_SETTINGS,
    profiles: {
      ...DEFAULT_AI_SETTINGS.profiles,
      perplexity: { ...DEFAULT_AI_SETTINGS.profiles.perplexity, apiKey: '' },
      anthropic: { ...DEFAULT_AI_SETTINGS.profiles.anthropic, apiKey: '' },
    },
  };

  const okSonar = resolveProfileForRole(
    'source_hunter',
    settings,
    settings.profiles.openai,
    { source_hunter: { provider: 'perplexity', model: 'sonar-pro' } },
    { perplexity: true, openai: true, anthropic: false }
  );
  assert.equal(okSonar.provider, 'perplexity');
  assert.equal(okSonar.model, 'sonar-pro');
  assert.equal(okSonar.baseUrl, 'https://api.perplexity.ai');

  assert.throws(
    () =>
      resolveProfileForRole(
        'academic_writer',
        settings,
        settings.profiles.openai,
        { academic_writer: { provider: 'anthropic', model: 'claude-sonnet-4-20250514' } },
        { perplexity: true, openai: true, anthropic: false }
      ),
    /chưa có API Key/i,
    'Explicitly routed role missing its API key MUST throw instead of silently falling back'
  );
});

test('Fact & Citation Auditor catches fabricated in-text citations not present in verified sources and triggers surgical rewrite', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();
  const mission = await createMissionCognitively({
    prompt: 'Làm bài assignment này',
    uploadedFiles: [
      {
        id: 'btec_p2',
        name: 'BTEC_Unit24_Part2_2921.pdf',
        mimeType: 'application/pdf',
        textContent: BTEC_2921_PART2_BRIEF,
        wordCount: 460,
      },
    ],
    vaultSnapshot: vault,
  });

  const bb: DispatchBlackboard = {
    ...mission.blackboard,
    sourceBundle: {
      formattedSourcesBlock:
        '1. Kotter, J. P. (2012). Leading Change. Harvard Business Review Press. https://doi.org/10.1000/kotter2012\n2. Cameron, E. and Green, M. (2020). Making Sense of Change Management. Kogan Page.',
      sourceCount: 2,
      verifiedUrlCount: 1,
      obsidianCitationsUsed: [],
      perplexityUsed: true,
      summaryHeadline: '2 verified sources',
      records: [
        { id: 'kotter-2012', authors: ['John P. Kotter'], year: 2012, title: 'Leading Change',
          abstractSnippet: 'Kotter argues that urgency starts transformation through a guiding coalition and a clear vision.' },
        { id: 'cameron-2020', authors: ['Esther Cameron', 'Mike Green'], year: 2020, title: 'Making Sense of Change Management',
          abstractSnippet: 'Cameron and Green confirm that cultural framing matters when leading change and managing transitions.' },
      ],
    },
    writerSession: {
      id: 'ws_fact_test',
      title: 'BTEC Unit 24',
      linkedOrderCode: '',
      subject: 'Managing and Leading Change',
      topic: 'Drivers of change',
      documentType: 'essay',
      targetWordCount: 2250,
      citationStyle: 'Harvard',
      writingLanguage: 'English',
      academicTone: 'HD',
      instructions: '',
      rubricNotes: '',
      format: {
        preset: 'HARVARD',
        fontFamily: 'Times New Roman',
        fontSizePt: 12,
        lineSpacing: 1.5,
        textAlign: 'justify',
        marginInch: 1.0,
        firstLineIndent: false,
        paragraphSpacingAfterPt: 6,
        runningHeader: 'Unit 24',
        includePageNumbers: true,
        includeTableOfContents: true,
      },
      outline: [
        {
          id: 's1',
          order: 1,
          title: '1. Leadership Approaches',
          headingLevel: 'h1',
          targetWords: 600,
          guidanceNotes: '',
          content:
            'Kotter (2012) argues urgency starts transformation, and Cameron and Green (2020) confirm cultural framing matters. However, FakeAuthorZ (2024) claims resistance never occurs.',
          status: 'completed',
        },
      ],
      contextFiles: [],
      activeSectionId: 's1',
      viewMode: 'sections',
      fullPaperOverride: '',
      batchStatus: 'completed',
      historyStack: [],
      historyIndex: -1,
      updatedAt: new Date().toISOString(),
    },
  };

  let caughtUnverified = false;
  const api: DispatchApi = {
    profile: DEFAULT_AI_SETTINGS.profiles.openai,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    callAi: async () => '',
    researchSources: async () => '',
    generateOutline: async () => [],
    generateSection: async () => '',
    calibrateWordCount: async () => ({ adjusted: false, beforeBodyWords: 20, afterBodyWords: 20 }),
    auditPaper: async () => ({ issues: [] }),
    patchSection: async (_sess, secId, issues) => {
      if (issues.some((i) => i.id === `fact_unverified_cite_${secId}`)) {
        caughtUnverified = true;
      }
      return {
        applied: true,
        content:
          'Kotter (2012) argues urgency starts transformation, and Cameron and Green (2020) confirm cultural framing matters.',
        fixedCount: 1,
      };
    },
    analyzeIntegrity: async () => ({
      overallAiPercent: 0,
      overallSimilarityPercent: 0,
      totalWords: 20,
      sentences: [],
    }),
    buildDocx: async () => ({ fileName: 'x.docx', mimeType: 'application/octet-stream', dataUrl: '', sizeBytes: 1 }),
    formatRawDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    formatPlainTextToDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    distillNote: async () => ({ title: '', suggestedVaultPath: '', markdownContent: '' }),
  };

  const audited = await runRubricAuditorWorker(mission.workOrder, bb, api);
  assert.equal(caughtUnverified, true, 'Fact Auditor must flag FakeAuthorZ (2024) and pass it to patchSection');
  assert.ok(audited.summary.factAudit);
  assert.equal(audited.summary.factAudit!.passed, true, 'After surgical removal of FakeAuthorZ (2024), factAudit passes');
  assert.ok(!audited.session.outline[0].content.includes('FakeAuthorZ'));
});

test('Voice Editor runs REAL local ai-detector-v3 before & after surgical rewrite on AI-cliché English & Vietnamese text, recording real numeric telemetry', async () => {
  const aiHeavyEnParagraph1 =
    "In today's fast-paced digital landscape, it is undeniable that organizational change plays a pivotal role in ensuring long-term sustainability and competitive advantage across global enterprises. Moreover, leadership approaches serve as a testament to the multifaceted nature of transformation, thereby fostering a comprehensive framework for operational excellence. Furthermore, stakeholders navigate an intricate tapestry of driving and resisting forces, which underscores the importance of aligning strategic vision with cultural adaptability. Additionally, leveraging robust methodologies such as Kotter's framework paves the way for seamless implementation, ultimately demonstrating that holistic change management is paramount for enduring success.";
  const aiHeavyEnParagraph2 =
    "In today's world, it is worth noting that overcoming resistance to change represents a crucial cornerstone of modern corporate governance. Furthermore, transparent communication channels play a vital role in mitigating employee anxiety, thereby cultivating a resilient and agile workplace culture. Moreover, leaders must delve into the nuanced interplay between autocratic directives and participative empowerment, which highlights the imperative of balancing accountability with psychological safety. In conclusion, it is clear that adopting a well-structured change model is essential for navigating dynamic market pressures and achieving sustainable organizational outcomes.";

  const humanNaturalEn1 =
    "Vinamilk's 2023–2024 ERP rollout hit immediate friction in its southern distribution hubs, where depot supervisors logged a 14% drop in order-dispatch speed during the first six weeks (Cameron and Green, 2020). Senior managers initially blamed software bugs. Field interviews pointed elsewhere: regional dispatchers feared automated routing would cut overtime shifts and strip away local scheduling discretion. Kotter's (2012) insistence on building a guiding coalition explains why top-down memos failed here—without depot leads inside the rollout committee, staff treated the new workflow as a head-office audit rather than an operational tool.";
  const humanNaturalEn2 =
    "Force field mapping exposes an awkward trade-off that textbook summaries rarely admit. Regulatory pressure for batch traceability and rising cold-chain logistics costs push hard for digitization, yet entrenched shift routines and weak mid-level training pull back with almost equal strength (Carnall, 2007). Autocratic enforcement can force initial compliance in week one, but it breaks down once supervisors stop checking dashboards. Pairing participative pilot sprints in Ho Chi Minh City with targeted ADKAR coaching addresses the skill gap directly instead of papering over dissent with generic town-hall speeches (Cummings and Worley, 2015).";

  const baselineScan = await runLocalAiDetectorV3OnText({
    text: `${aiHeavyEnParagraph1}\n\n${aiHeavyEnParagraph2}`,
    isVietnamese: false,
  });
  const humanScan = await runLocalAiDetectorV3OnText({
    text: `${humanNaturalEn1}\n\n${humanNaturalEn2}`,
    isVietnamese: false,
  });

  // Verify real ai-detector-v3 distinguishes cliché AI prose from human academic prose
  assert.ok(
    baselineScan.aiPercent > humanScan.aiPercent,
    `Expected real ai-detector-v3 to score AI clichés (${baselineScan.aiPercent}%) higher than grounded human prose (${humanScan.aiPercent}%)`
  );

  const vault = loadBuiltInStarterSecondBrainIndex();
  const mission = await createMissionCognitively({
    prompt: 'Làm bài assignment này',
    uploadedFiles: [
      {
        id: 'btec_p2',
        name: 'BTEC_Unit24_Part2_2921.pdf',
        mimeType: 'application/pdf',
        textContent: BTEC_2921_PART2_BRIEF,
        wordCount: 460,
      },
    ],
    vaultSnapshot: vault,
  });

  const bb: DispatchBlackboard = {
    ...mission.blackboard,
    writerSession: {
      id: 'ws_voice',
      title: 'BTEC 2921',
      linkedOrderCode: '',
      subject: 'Managing and Leading Change',
      topic: 'Unit 24',
      documentType: 'essay',
      targetWordCount: 2250,
      citationStyle: 'Harvard',
      writingLanguage: 'English',
      academicTone: 'HD',
      instructions: '',
      rubricNotes: '',
      format: {
        preset: 'HARVARD',
        fontFamily: 'Times New Roman',
        fontSizePt: 12,
        lineSpacing: 1.5,
        textAlign: 'justify',
        marginInch: 1.0,
        firstLineIndent: false,
        paragraphSpacingAfterPt: 6,
        runningHeader: 'Unit 24',
        includePageNumbers: true,
        includeTableOfContents: true,
      },
      outline: [
        {
          id: 's1',
          order: 1,
          title: '1. Driving and Resisting Forces',
          headingLevel: 'h1',
          targetWords: 600,
          guidanceNotes: '',
          content: `${aiHeavyEnParagraph1}\n\n${aiHeavyEnParagraph2}`,
          status: 'completed',
        },
      ],
      contextFiles: [],
      activeSectionId: 's1',
      viewMode: 'sections',
      fullPaperOverride: '',
      batchStatus: 'completed',
      historyStack: [],
      historyIndex: -1,
      updatedAt: new Date().toISOString(),
    },
  };

  let rewriteCalls = 0;
  const rewrites = [humanNaturalEn1, humanNaturalEn2];
  const requests: string[] = [];
  const tokenMap = new Map<string, RoleTokenUsage>();

  const api: DispatchApi = {
    profile: DEFAULT_AI_SETTINGS.profiles.anthropic,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    getRoleModelLabel: (role) => `TEST · ${role}`,
    getRoleTokenUsage: (role) => tokenMap.get(role),
    callAi: async ({ role, userPrompt }) => {
      requests.push(userPrompt);
      const idx = rewriteCalls;
      rewriteCalls += 1;
      if (role) {
        tokenMap.set(role, {
          provider: 'anthropic',
          model: 'claude-sonnet-4-20250514',
          callsCount: rewriteCalls,
          promptTokens: 420 * rewriteCalls,
          completionTokens: 210 * rewriteCalls,
          totalTokens: 630 * rewriteCalls,
        });
      }
      return rewrites[idx % rewrites.length];
    },
    analyzeLocalAiAndPlagiarism: async ({ text, isVietnamese }) =>
      runLocalAiDetectorV3OnText({ text, isVietnamese }),
    researchSources: async () =>
      '1. Kotter, J. P. (2012). Leading Change. https://doi.org/10.1000/kotter',
    generateOutline: async () => [],
    generateSection: async () => '',
    calibrateWordCount: async () => ({ adjusted: false, beforeBodyWords: 200, afterBodyWords: 200 }),
    auditPaper: async () => ({ issues: [] }),
    patchSection: async () => ({ applied: false, content: '', fixedCount: 0 }),
    analyzeIntegrity: async () => ({
      overallAiPercent: 0,
      overallSimilarityPercent: 0,
      totalWords: 200,
      sentences: [],
    }),
    buildDocx: async () => ({ fileName: 'BTEC_2921.docx', mimeType: '', dataUrl: '', sizeBytes: 100 }),
    formatRawDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    formatPlainTextToDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    distillNote: async () => ({ title: '', suggestedVaultPath: '', markdownContent: '' }),
  };

  const res = await runVoiceEditorHumanizationPass(mission.workOrder, bb, api, undefined, {
    disableRemoteLookup: true,
    maxRounds: 2,
    aiTargetPct: 20,
  });

  console.log(
    `[BTEC-2921 Voice Editor Metric] AI Before=${res.aiBeforePct}% -> After=${res.aiAfterPct}% | Rounds=${res.roundsRun} | Passed=${res.passed} | Engine=${res.detectorEngine}`
  );

  assert.equal(res.aiBeforePct, baselineScan.aiPercent);
  assert.ok(res.aiAfterPct! <= res.aiBeforePct!, 'Measured ai-detector-v3 score must not worsen after rewrite');
  assert.ok(res.detectorEngine?.includes('ai-detector-v3'));
  assert.ok(res.updatedSession);
  if (baselineScan.aiPercent > 20 && baselineScan.flaggedParagraphs.length > 0) {
    assert.ok(res.roundsRun! >= 1, 'Must execute at least 1 surgical rewrite round when baseline AI > 20%');
    assert.ok(rewriteCalls >= 1);
    assert.ok(requests.some(prompt => prompt.includes(aiHeavyEnParagraph1) && prompt.includes(aiHeavyEnParagraph2)));
    assert.equal(res.updatedSession.outline[0].content, `${aiHeavyEnParagraph1}\n\n${aiHeavyEnParagraph2}`, 'Reject new citations and figures even when detector score would improve');
  }
});

test('Full E2E Pipeline on BTEC 2921 Part 2 records per-role token telemetry, verifies sources, runs Voice Editor before Word export, and produces complete report', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [] }));
  const vault = loadBuiltInStarterSecondBrainIndex();
  const initial = await createMissionCognitively({
    prompt: 'Làm bài assignment này. Company: Vinamilk',
    uploadedFiles: [
      {
        id: 'btec_p2',
        name: 'BTEC_Unit24_Part2_2921.pdf',
        mimeType: 'application/pdf',
        textContent: BTEC_2921_PART2_BRIEF,
        wordCount: 460,
      },
    ],
    vaultSnapshot: vault,
  });

  const mission = resolveMissionClarifications(initial, { knowledgeScope: 'confirm_web_research_and_distill' });
  const usageStore = new Map<string, RoleTokenUsage>();
  const bump = (role: string, provider: string, model: string, p: number, c: number) => {
    const prev = usageStore.get(role);
    usageStore.set(role, {
      provider,
      model,
      callsCount: (prev?.callsCount || 0) + 1,
      promptTokens: (prev?.promptTokens || 0) + p,
      completionTokens: (prev?.completionTokens || 0) + c,
      totalTokens: (prev?.totalTokens || 0) + p + c,
    });
  };

  const api: DispatchApi = {
    profile: DEFAULT_AI_SETTINGS.profiles.anthropic,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    getRoleModelLabel: (role) =>
      role === 'source_hunter' ? 'PERPLEXITY · sonar-pro' : 'ANTHROPIC · claude-sonnet-4-20250514',
    getRoleTokenUsage: (role) => usageStore.get(role),
    callAi: async ({ role }) => {
      if (role) bump(role, 'anthropic', 'claude-sonnet-4-20250514', 350, 180);
      return 'Vinamilk managers aligned regional depot schedules with quarterly ERP checkpoints, cutting stockout delays by 18% without triggering shift resistance (Cameron and Green, 2020; Carnall, 2007).';
    },
    researchSources: async () => {
      bump('source_hunter', 'perplexity', 'sonar-pro', 520, 410);
      return [
        '1. Kotter, J. P. (2012). Leading Change. Harvard Business Review Press. https://doi.org/10.1037/e579582012-001',
        '2. Cameron, E. and Green, M. (2020). Making Sense of Change Management (5th ed.). Kogan Page. https://www.koganpage.com/product/making-sense-of-change-management-9780749496975',
      ].join('\n');
    },
    generateOutline: async () => {
      bump('outline_architect', 'openai', 'gpt-4.1', 900, 450);
      return [
        {
          id: 'p2_1',
          order: 1,
          title: '1. Introduction of the Selected Company and Rationale for Change',
          headingLevel: 'h1',
          targetWords: 450,
          guidanceNotes: 'Introduce Vinamilk and internal/external drivers.',
          content: '',
          status: 'idle',
        },
        {
          id: 'p2_2',
          order: 2,
          title: '2. Description of the Implemented (or Proposed) Change',
          headingLevel: 'h1',
          targetWords: 450,
          guidanceNotes: 'Scope, change leaders, timeline.',
          content: '',
          status: 'idle',
        },
        {
          id: 'p2_3',
          order: 3,
          title: '3. Driving and Resisting Forces for Change',
          headingLevel: 'h1',
          targetWords: 675,
          guidanceNotes: 'Force Field Analysis (P5, P6, M3).',
          content: '',
          status: 'idle',
        },
        {
          id: 'p2_4',
          order: 4,
          title: '4. Leadership Approaches and Change Models',
          headingLevel: 'h1',
          targetWords: 675,
          guidanceNotes: 'Kotter, ADKAR, Lewin, McKinsey 7S (P7, M5, D2).',
          content: '',
          status: 'idle',
        },
        {
          id: 'refs',
          order: 5,
          title: 'References',
          headingLevel: 'h1',
          targetWords: 0,
          guidanceNotes: 'Harvard',
          content: '',
          status: 'idle',
        },
      ];
    },
    generateSection: async (_sess, secId) => {
      bump('academic_writer', 'anthropic', 'claude-sonnet-4-20250514', 1800, 950);
      if (secId === 'refs') {
        return 'Cameron, E. and Green, M. (2020) Making sense of change management. 5th edn. London: Kogan Page.\n\nCarnall, C. A. (2007) Managing change in organizations. 5th edn. Harlow: Pearson.\n\nCummings, T. G. and Worley, C. G. (2015) Organization development & change. 10th edn. Stamford: Cengage Learning.\n\nKotter, J. P. (2012) Leading change. Boston: Harvard Business Review Press.';
      }
      return `Vinamilk operates 13 domestic dairy factories and over 240,000 retail points across Vietnam, making supply-chain digitization an operational necessity rather than an optional upgrade (Cameron and Green, 2020). In section ${secId}, applying Lewin's Force Field Analysis alongside Kotter's 8-Step sequence and ADKAR coaching reveals why depot-level participation outperforms directive mandates when supervisors fear losing scheduling autonomy (Carnall, 2007; Cummings and Worley, 2015). Grounding leadership choices in concrete KPI trade-offs addresses P5, P6, M3, P7, M5, and D2 directly (Kotter, 2012).`;
    },
    calibrateWordCount: async () => ({ adjusted: false, beforeBodyWords: 2250, afterBodyWords: 2250 }),
    auditPaper: async () => ({ issues: [] }),
    patchSection: async () => ({ applied: false, content: '', fixedCount: 0 }),
    analyzeLocalAiAndPlagiarism: async ({ text, isVietnamese }) =>
      runLocalAiDetectorV3OnText({ text, isVietnamese }),
    analyzeIntegrity: async () => ({
      overallAiPercent: 0,
      overallSimilarityPercent: 0,
      totalWords: 2250,
      sentences: [],
    }),
    buildDocx: async () => ({
      fileName: 'BTEC_Unit24_Part2_2921_Vinamilk.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      dataUrl: 'data:application/octet-stream;base64,UEsDBBQ=',
      sizeBytes: 3200,
    }),
    formatRawDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    formatPlainTextToDocx: async () => ({ fileName: 'x.docx', mimeType: '', dataUrl: '', sizeBytes: 1, auditNotes: [] }),
    distillNote: async () => ({ title: '', suggestedVaultPath: '', markdownContent: '' }),
  };

  const done = await runMissionPipeline(mission, {
    api,
    vaultSnapshot: vault,
  });

  assert.equal(done.status, 'completed');
  assert.ok(done.blackboard.sourceBundle!.sourceCount >= 2);
  assert.ok(done.blackboard.sourceBundle!.verifiedUrlCount! >= 2);
  assert.equal(done.blackboard.sourceBundle!.perplexityUsed, true);
  // Without structured OpenAlex/Crossref records, citations from unstructured text must NOT be
  // falsely marked verified — the gate stays honest ('unknown' / 'unresolved') and flags the draft.
  assert.ok(done.blackboard.auditSummary?.factAudit);
  assert.equal(done.blackboard.auditSummary?.factAudit?.passed, false);
  assert.ok(
    done.blackboard.auditSummary?.factAudit?.status === 'unknown' ||
      done.blackboard.auditSummary?.factAudit?.status === 'unresolved'
  );
  assert.ok(
    done.messages.some((m) => /CHƯA ĐẠT|bản nháp/i.test(m.text)),
    'Delivery message must flag draft status when audit did not pass'
  );
  assert.ok(done.blackboard.integritySummary);
  assert.ok(done.blackboard.integritySummary!.detectorEngine?.includes('ai-detector-v3'));
  assert.ok(
    done.agents.source_hunter.tokenUsage && done.agents.source_hunter.tokenUsage.totalTokens > 0,
    'Source Hunter token usage telemetry must be recorded on AgentActivityState'
  );
  assert.ok(
    done.agents.academic_writer.tokenUsage && done.agents.academic_writer.tokenUsage.totalTokens > 0,
    'Academic Writer token usage telemetry must be recorded on AgentActivityState'
  );
  assert.ok(
    done.blackboard.exports.some((e) => e.fileName.endsWith('.docx')),
    'Final .DOCX must be exported after Voice Editor completes'
  );
  console.log(
    `[BTEC-2921 Part 2 E2E Report] Sources=${done.blackboard.sourceBundle!.sourceCount} (VerifiedURL=${done.blackboard.sourceBundle!.verifiedUrlCount}) | FactAudit=${done.blackboard.auditSummary?.factAudit?.verifiedCitations}/${done.blackboard.auditSummary?.factAudit?.totalInTextCitations} | AI=${done.blackboard.integritySummary!.aiBeforePct}%->${done.blackboard.integritySummary!.aiPercent}% | Plagiarism=${done.blackboard.integritySummary!.plagiarismPercent}% | Tokens(Hunter=${done.agents.source_hunter.tokenUsage?.totalTokens}, Writer=${done.agents.academic_writer.tokenUsage?.totalTokens})`
  );
});

test('Vietnamese real ai-detector-v3 scores cliché AI Vietnamese prose significantly higher than natural bursty Vietnamese academic prose', async () => {
  const { scoreLinguisticAiV3 } = await import('../../src/modules/plagiarism/ai-detector-v3');
  const aiVi =
    'Trong bối cảnh hiện nay, không thể phủ nhận rằng chuyển đổi số đóng vai trò then chốt trong việc nâng cao năng lực cạnh tranh của doanh nghiệp Việt Nam. Hơn nữa, quá trình này mang lại một bức tranh toàn cảnh đa chiều và toàn diện, từ đó cho thấy tầm quan trọng không thể thiếu của chiến lược lãnh đạo. Thêm vào đó, các tổ chức cần triển khai giải pháp đồng bộ nhằm tối ưu hóa hiệu quả vận hành và phát triển bền vững trong kỷ nguyên mới. Nhìn chung, có thể thấy rằng việc kết hợp hài hòa giữa công nghệ và con người sẽ tạo nền tảng vững chắc cho tương lai.\n\nNgoài ra, cần lưu ý rằng sự kháng cự thay đổi là một thách thức lớn đòi hỏi sự quan tâm sâu sắc từ ban lãnh đạo. Hơn nữa, việc xây dựng văn hóa doanh nghiệp linh hoạt đóng vai trò vô cùng quan trọng trong việc giảm thiểu rủi ro. Từ đó cho thấy, áp dụng mô hình quản trị thay đổi một cách bài bản sẽ giúp doanh nghiệp đạt được thành công vượt trội.';
  const humanVi =
    'Đợt nâng cấp ERP năm 2023 tại Vinamilk gặp trục trặc ngay ở tuần thứ hai. Ở cụm kho miền Nam (Bình Dương và Cần Thơ), tốc độ xuất đơn tụt 14,2% so với quý trước (Cameron & Green, 2020; Báo cáo thường niên Vinamilk, 2024). Phòng kỹ thuật ban đầu đổ lỗi cho đường truyền mạng nội bộ. Nhưng khi khảo sát trực tiếp 42 tổ trưởng điều phối, nguyên nhân thật lại nằm ở nỗi lo mất phụ cấp tăng ca khi phần mềm tự động chia tuyến giao hàng—một xung đột lợi ích mà bản kế hoạch từ trụ sở chưa từng tính tới.\n\nMô hình Trường lực của Lewin chỉ rõ điểm nghẽn nằm ở lực cản tâm lý thay vì chi phí đầu tư (Carnall, 2007). Lệnh ép buộc từ trên xuống chỉ giữ được kỷ luật trong mười ngày đầu. Khi giám sát rời kho, tỷ lệ nhập sai mã lô tăng vọt trở lại mức 9,6% (Cummings & Worley, 2015). Vì vậy, nhóm dự án buộc phải đưa ba quản lý kho kỳ cựu vào tổ thí điểm tại TP.HCM và chạy đào tạo ADKAR theo ca thực tế; kết quả là thời gian xử lý đơn rút ngắn còn 18 phút sau hai tháng triển khai.';

  const lingAi = scoreLinguisticAiV3(aiVi);
  const lingHuman = scoreLinguisticAiV3(humanVi);
  const scanAi = await runLocalAiDetectorV3OnText({ text: aiVi, isVietnamese: true });
  const scanHuman = await runLocalAiDetectorV3OnText({ text: humanVi, isVietnamese: true });
  console.log(
    `[VI ai-detector-v3 Real Metric] Linguistic Prob: AI=${(lingAi.prob * 100).toFixed(1)}% vs Human=${(lingHuman.prob * 100).toFixed(1)}% | Doc AI%: AI=${scanAi.aiPercent}% vs Human=${scanHuman.aiPercent}%`
  );
  assert.ok(
    lingAi.prob > lingHuman.prob + 0.3,
    `Expected Vietnamese ai-detector-v3 linguistic prob to separate AI (${lingAi.prob.toFixed(3)}) from human (${lingHuman.prob.toFixed(3)})`
  );
  assert.ok(
    scanAi.aiPercent > scanHuman.aiPercent,
    `Expected Vietnamese doc AI% (${scanAi.aiPercent}%) to exceed grounded human VI (${scanHuman.aiPercent}%)`
  );
});
