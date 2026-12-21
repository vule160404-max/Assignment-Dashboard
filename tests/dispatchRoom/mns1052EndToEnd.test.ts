import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMissionCognitively,
  resolveMissionClarifications,
  runMissionPipeline,
} from '../../src/lib/dispatchRoom/orchestrator';
import { MNS1052_BRIEF_TEXT } from './cognitiveDispatcher.test';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { GeneratedDataChart } from '../../src/lib/dataLabCharts';

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('MNS1052 synthetic rehearsal (N=250, editable tables, charts, offline sources, Appendix A; auditor catches & patches "To calculate")', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => Response.json({
    results: url.includes('openalex.org') ? Array.from({ length: 6 }, (_, i) => ({
      doi: `10.0000/test-fixture-${i}`, title: `Offline purchase intention fixture ${i}`,
      publication_year: 2022, authorships: [{ author: { display_name: 'Offline Fixture' } }],
      primary_location: { source: { display_name: 'Test Journal' } },
    })) : [],
  }));
  const vault = loadBuiltInStarterSecondBrainIndex();
  const initial = await createMissionCognitively({
    prompt: 'Simulate a primary survey of online purchase intention with Likert-5 items, N=250. Practice only.',
    uploadedFiles: [
      {
        id: 'pdf_mns1052',
        name: 'MNS1052_Research_Methodology.pdf',
        mimeType: 'application/pdf',
        textContent: MNS1052_BRIEF_TEXT,
        wordCount: 540,
      },
    ],
    vaultSnapshot: vault,
  });

  const mission = resolveMissionClarifications(initial, { knowledgeScope: 'confirm_web_research_and_distill' });
  // Explicit synthetic fixture: the brief itself provides neither a model nor data.
  mission.workOrder.blueprint!.dataModelPlan = {
    title:
      'Determinants of Online Purchase Intention on E-Commerce Platforms Among Vietnamese University Students',
    sampleSize: 250,
    likertScale: 5,
    targetAdjRSquare: 0.64,
    demographics: [
      { code: 'Gender', label: 'Gender', options: ['Male', 'Female'] },
      {
        code: 'YearOfStudy',
        label: 'Academic Year',
        options: ['Year 1', 'Year 2', 'Year 3', 'Year 4'],
      },
      {
        code: 'MonthlySpend',
        label: 'Monthly Online Shopping Spend',
        options: ['Under 1M VND', '1M-3M VND', '3M-5M VND', 'Above 5M VND'],
      },
    ],
    constructs: [
      {
        code: 'ORC',
        name: 'Online Review Credibility',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.34,
        targetSupported: true,
        items: [
          'Online customer reviews on e-commerce platforms are generally truthful and reliable.',
          'Verified buyer photos and detailed comments help me assess real product quality.',
          'Star ratings accurately reflect the consensus experience of previous buyers.',
          'I trust product reviews that discuss both strengths and drawbacks.',
        ],
      },
      {
        code: 'ORV',
        name: 'Online Review Volume',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.24,
        targetSupported: true,
        items: [
          'A large number of customer reviews signals that a product is popular and dependable.',
          'I prefer listings with hundreds of completed buyer ratings over items with few reviews.',
          'High review volume reduces my perceived uncertainty before placing an order.',
        ],
      },
      {
        code: 'PRT',
        name: 'Perceived Platform Trust',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.29,
        targetSupported: true,
        items: [
          'The e-commerce platform protects buyers through transparent return and refund guarantees.',
          'Seller verification badges strengthen my confidence when ordering online.',
          'I feel secure making electronic payments on major e-commerce platforms.',
        ],
      },
      {
        code: 'PRM',
        name: 'Promotional Discount Appeal',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.19,
        targetSupported: true,
        items: [
          'Flash-sale vouchers and free-shipping coupons motivate me to complete purchases sooner.',
          'Discounted prices make online products feel like better value for money.',
          'Seasonal mega-sale campaigns strongly attract my attention to product listings.',
        ],
      },
      {
        code: 'PIN',
        name: 'Online Purchase Intention',
        role: 'dependent',
        items: [
          'I intend to purchase consumer products on e-commerce platforms in the near future.',
          'I am very likely to place an online order on a major e-commerce platform within the next month.',
          'I would recommend purchasing through e-commerce platforms to my peers.',
          'Online shopping on e-commerce platforms is my preferred way to buy consumer goods.',
        ],
      },
    ],
  };

  // 1. Real academic title & ready to dispatch with data_specialist + source_hunter
  assert.ok(!mission.title.toLowerCase().includes('làm bài assignment'));
  assert.equal(mission.status, 'ready_to_dispatch');
  assert.ok(mission.workOrder.blueprint);
  assert.equal(mission.workOrder.blueprint!.briefConstraints.forbidStatisticalTableScreenshots, true);
  assert.equal(mission.workOrder.blueprint!.briefConstraints.requireQuestionnaireAppendix, true);

  let patchedCalled = false;

  const api: DispatchApi = {
    profile: DEFAULT_AI_SETTINGS.profiles.openai,
    researchProfile: DEFAULT_AI_SETTINGS.profiles.perplexity,
    skills: [],
    getRoleModelLabel: (r) => `TEST-${r}`,
    callAi: async () => '{}',
    // Simulate Perplexity unavailable so FREE OpenAlex + Crossref search MUST carry Source Hunter!
    researchSources: async () => '',
    generateOutline: async (sess) => [
      {
        id: 'q1',
        order: 1,
        title: '1. Introduction: Topic Importance, Research Question, and Literature Review',
        headingLevel: 'h1',
        targetWords: 400,
        guidanceNotes: 'Q1',
        content: '',
        status: 'idle',
      },
      {
        id: 'q2',
        order: 2,
        title: '2. Data Collection, Data Description, Summary Statistics, and Visualization',
        headingLevel: 'h1',
        targetWords: 400,
        guidanceNotes: 'Q2',
        content: '',
        status: 'idle',
      },
      {
        id: 'q3',
        order: 3,
        title: '3. Methodology',
        headingLevel: 'h1',
        targetWords: 400,
        guidanceNotes: 'Q3',
        content: '',
        status: 'idle',
      },
      {
        id: 'q4',
        order: 4,
        title: '4. Model Estimation, Results, and Interpretation',
        headingLevel: 'h1',
        targetWords: 400,
        guidanceNotes: 'Q4',
        content: '',
        status: 'idle',
      },
      {
        id: 'q5',
        order: 5,
        title: '5. Policy Implications and Conclusion',
        headingLevel: 'h1',
        targetWords: 400,
        guidanceNotes: 'Q5',
        content: '',
        status: 'idle',
      },
      {
        id: 'refs',
        order: 6,
        title: 'References',
        headingLevel: 'h1',
        targetWords: 0,
        guidanceNotes: 'APA 7th',
        content: '',
        status: 'idle',
      },
    ],
    // Deliberately inject broken placeholder + broken figure tag in Q2, plus inline [FIGURE: IMG_2], "Figure IMG_1", "four demographic items", and stray \* in Q4 to verify Rubric Auditor repairs all!
    generateSection: async (sess, secId) => {
      if (secId === 'q2') {
        return 'Data collected from N = 250 students. The questionnaire contained four demographic items.\nTable 2: Summary Statistics | To calculate |\n[FIGURE: Revenue-growth histogram]';
      }
      if (secId === 'q4') {
        return 'OLS regression results on N = 250 show all predictors are statistically significant (p < 0.05). [FIGURE: IMG_2] ranks the standardized betas. Figure IMG_1 illustrates the distribution.\n*Note:* \\ p < .05, \\\\* p < .01 (two-tailed).';
      }
      return `Academic section ${secId} grounded in ${sess.topic}.`;
    },
    calibrateWordCount: async () => ({
      adjusted: false,
      beforeBodyWords: 2000,
      afterBodyWords: 2000,
    }),
    auditPaper: async () => ({ issues: [] }),
    patchSection: async (sess, secId, issues) => {
      patchedCalled = true;
      assert.equal(secId, 'q2');
      assert.ok(issues.some((i) => i.id === 'zero_placeholder_q2'));
      const mdTables =
        sess.contextFiles.find((f) => f.id === 'datalab_markdown_tables')?.content || '';
      return {
        applied: true,
        content: `Simulated survey with N = 250 synthetic observations.\n\n${mdTables}\n\n[FIGURE: IMG_1]\n\n[FIGURE: IMG_2]`,
        fixedCount: 1,
      };
    },
    analyzeIntegrity: async () => ({
      overallAiPercent: 8,
      overallSimilarityPercent: 4,
      totalWords: 2000,
      sentences: [],
    }),
    buildDocx: async (sess) => {
      // Verify runningHeader is real English title, NOT "Làm bài assignment này"!
      assert.ok(!sess.format.runningHeader.toLowerCase().includes('làm bài'));
      // Verify SPSS table screenshots are NOT in sess.contextImages (forbidStatisticalTableScreenshots=true)
      assert.ok(
        (sess.contextImages || []).every((img) => img.insertIntoPaper === true)
      );
      return {
        fileName: 'MNS1052_Final_Report.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        dataUrl: 'data:application/octet-stream;base64,UEsDBBQ=',
        sizeBytes: 2400,
      };
    },
    formatRawDocx: async () => {
      throw new Error('unused');
    },
    formatPlainTextToDocx: async () => {
      throw new Error('unused');
    },
    distillNote: async () => ({
      title: 'Note',
      suggestedVaultPath: '06_Distilled_Exemplars/Note.md',
      markdownContent: '# Note',
    }),
  };

  const finished = await runMissionPipeline(mission, {
    api,
    vaultSnapshot: vault,
    dataDepsOverride: {
      cropTables: async () => [
        {
          id: 'crop_t1',
          tag: 'IMG_T1',
          fileName: 'table-1-cronbach.png',
          caption: 'SPSS Table 1',
          sourceKind: 'datalab_table_crop',
          mimeType: 'image/png',
          dataUrl: PNG_1PX,
          width: 800,
          height: 400,
          sizeBytes: 100,
        },
      ],
      renderCharts: (): GeneratedDataChart[] => [
        {
          id: 'chart_dep_histogram',
          fileName: 'Chart_Histogram_PIN.png',
          caption: 'Distribution of Online Purchase Intention Scores (N = 250)',
          dataUrl: PNG_1PX,
          width: 1200,
          height: 680,
        },
        {
          id: 'chart_group_comparison',
          fileName: 'Chart_GroupComparison_Gender.png',
          caption: 'Mean Online Purchase Intention by Gender (N = 250)',
          dataUrl: PNG_1PX,
          width: 1200,
          height: 680,
        },
      ],
      persist: () => undefined,
    },
  });

  assert.equal(finished.status, 'completed');

  // Verify real Data Lab bundle: N=250, editable Markdown tables, Questionnaire Appendix, and chart-only insertIntoPaper
  const db = finished.blackboard.dataBundle!;
  assert.equal(db.sampleSize, 250);
  assert.ok(db.markdownTablesBlock!.includes('Table 1: Variable Descriptions'));
  assert.ok(db.markdownTablesBlock!.includes('Demographic (Robustness check)'));
  assert.ok(!db.markdownTablesBlock!.includes('Demographic / Control'));
  assert.ok(db.markdownTablesBlock!.includes('Table 2: Summary Statistics'));
  assert.ok(db.markdownTablesBlock!.includes('Table 4: OLS Multiple Regression Results'));
  assert.ok(db.markdownTablesBlock!.includes('Canonical OLS Regression Equation'));
  assert.ok(!db.markdownTablesBlock!.includes('\\*'), 'No escaped Markdown asterisks allowed in table notes');
  assert.ok(db.questionnaireAppendixMarkdown!.includes('Part A: Respondent Background Information'));
  assert.ok(!/strong ratings and verified reviews/i.test(db.questionnaireAppendixMarkdown!), 'PIN1 must not overlap with ORC/ORV');
  assert.ok(!/seller trust and reviews/i.test(db.questionnaireAppendixMarkdown!), 'PIN2 must not overlap with PRT/ORC');
  assert.equal(
    db.contextImages.filter((i) => i.insertIntoPaper).length,
    2,
    'Only the 2 real visualization charts may be marked insertIntoPaper=true when brief forbids SPSS table screenshots'
  );

  // Verify FREE OpenAlex + Crossref Source Hunter parsed offline fixture papers with DOIs!
  const sb = finished.blackboard.sourceBundle!;
  assert.ok(
    sb.sourceCount >= 5,
    `Expected >= 5 fixture papers from OpenAlex/Crossref, got ${sb.sourceCount}`
  );
  assert.ok(sb.formattedSourcesBlock.includes('https://doi.org/'));

  // Verify Rubric Auditor caught & patched "To calculate", repaired [FIGURE: Revenue-growth histogram], and attached Appendix A!
  assert.equal(patchedCalled, true);
  const finalSess = finished.blackboard.writerSession!;
  const q2Content = finalSess.outline.find((s) => s.id === 'q2')!.content;
  assert.ok(!/to calculate/i.test(q2Content), 'Zero-Placeholder Guard must eliminate "To calculate"');
  assert.ok(
    !q2Content.includes('[FIGURE: Revenue-growth histogram]'),
    'Broken figure placeholder must be repaired'
  );
  assert.ok(q2Content.includes('[FIGURE: IMG_1]'));
  const q4Content = finalSess.outline.find((s) => s.id === 'q4')!.content;
  assert.ok(
    /^\[FIGURE:\s*IMG_2\]$/m.test(q4Content),
    'Inline [FIGURE: IMG_2] must be extracted onto its own standalone line so docxBuilder renders the PNG'
  );
  assert.ok(
    !q4Content.includes('Figure IMG_1'),
    'Raw prose reference "Figure IMG_1" must be rewritten to sequential "Figure 1"'
  );
  assert.ok(q4Content.includes('Figure 1'));
  assert.ok(
    !/\\{1,2}\*/.test(q4Content),
    'Stray backslash escapes in table notes must be cleaned'
  );
  assert.ok(
    !finalSess.format.runningHeader.endsWith('Platfo'),
    `Running header must break at word boundary, got "${finalSess.format.runningHeader}"`
  );
  assert.ok(
    finalSess.outline.some((s) => /Appendix A/i.test(s.title) && s.content.includes('Part B: Measurement Scale Items')),
    'Appendix A Survey Questionnaire must be included with real measurement items'
  );
});
