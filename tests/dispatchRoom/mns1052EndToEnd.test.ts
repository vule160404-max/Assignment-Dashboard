import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMissionCognitively,
  runMissionPipeline,
} from '../../src/lib/dispatchRoom/orchestrator';
import { MNS1052_BRIEF_TEXT } from './cognitiveDispatcher.test';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';
import type { DispatchApi } from '../../src/lib/dispatchRoom/dispatchApi';
import type { GeneratedDataChart } from '../../src/lib/dataLabCharts';

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('MNS1052 Full End-to-End Pipeline: fixes every defect from the user sample (real English title, N=250 real stats, editable Markdown tables, >=2 chart PNGs, real Crossref/OpenAlex papers, Appendix A questionnaire, and Zero-Placeholder Auditor catches & patches "To calculate")', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();
  const mission = await createMissionCognitively({
    prompt: 'Làm bài assignment này',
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
    // Deliberately inject broken placeholder + broken figure tag in Q2 to prove Rubric Auditor catches and patches it!
    generateSection: async (sess, secId) => {
      if (secId === 'q2') {
        return 'Data collected from N = 250 students.\nTable 2: Summary Statistics | To calculate |\n[FIGURE: Revenue-growth histogram]';
      }
      if (secId === 'q4') {
        return 'OLS regression results on N = 250 show all predictors are statistically significant (p < 0.05).';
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
        content: `Primary survey collected from N = 250 university students.\n\n${mdTables}\n\n[FIGURE: IMG_1]\n\n[FIGURE: IMG_2]`,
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
  assert.ok(db.markdownTablesBlock!.includes('Table 2: Summary Statistics'));
  assert.ok(db.markdownTablesBlock!.includes('Table 4: OLS Multiple Regression Results'));
  assert.ok(db.questionnaireAppendixMarkdown!.includes('Part A: Respondent Background Information'));
  assert.equal(
    db.contextImages.filter((i) => i.insertIntoPaper).length,
    2,
    'Only the 2 real visualization charts may be marked insertIntoPaper=true when brief forbids SPSS table screenshots'
  );

  // Verify FREE OpenAlex + Crossref Source Hunter fetched real peer-reviewed papers with DOIs!
  const sb = finished.blackboard.sourceBundle!;
  assert.ok(
    sb.sourceCount >= 5,
    `Expected >= 5 real peer-reviewed papers from OpenAlex/Crossref, got ${sb.sourceCount}`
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
  assert.ok(
    finalSess.outline.some((s) => /Appendix A/i.test(s.title) && s.content.includes('Part B: Measurement Scale Items')),
    'Appendix A Survey Questionnaire must be included with real measurement items'
  );
});
