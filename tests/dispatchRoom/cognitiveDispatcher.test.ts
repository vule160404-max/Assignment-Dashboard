import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBriefCognitively,
  isGenericCommandPrompt,
} from '../../src/lib/dispatchRoom/cognitiveDispatcher';
import { buildWorkOrderFromPromptAndFiles } from '../../src/lib/dispatchRoom/chiefDispatcher';
import { loadBuiltInStarterSecondBrainIndex } from '../../src/lib/secondBrain/starterVault';

export const MNS1052_BRIEF_TEXT = `EXAMINATION
Big Assignment (Official)
Program: VNU
Course Code: MNS1052
Course Title: Research methodology
Level: Undergraduate
Time allowed: 02 weeks

Assessment Overview
In this final assessment, you will prepare a 2,000-word research report on one of the approved topic areas listed below. The report is built progressively: each of Questions 1 to 5 corresponds to one section of the report, and together your five answers form the complete report.
You are expected to choose one topic area, define a clear outcome of interest, identify the factors that may influence that outcome, collect or compile a suitable dataset, apply an appropriate quantitative method, estimate your model, interpret the results, and discuss what the results imply.
Either primary or secondary data may be used. Primary data must be collected through an instrument that you design and administer ethically, protecting respondents' anonymity where appropriate.

Approved Topic Areas
Area A: Investment decision — Financial literacy and investment behavior; risk tolerance and portfolio choice; trust in digital investment platforms.
Area B: Exports/imports — Exchange rate movements and export or import outcomes; FDI and trade outcomes.
Area C: Purchasing behavior — Online reviews or ratings and purchase decisions; social media or influencer marketing and purchasing behavior; pricing and promotions and consumer choice; factors influencing purchase intention. Possible data sources: Primary survey with Likert-scale items.
Area D: Business performance — Digital adoption and business performance; access to finance or credit constraints.

Questions
Q1. Introduction: Topic Importance, Research Question, and Literature Review (2 marks)
Q2. Data Collection, Data Description, Summary Statistics, and Visualization (2 marks)
- Provide a variable description table listing each variable's name, definition, unit or scale of measurement, and source.
- If you use primary data, attach the survey instrument (questionnaire) in the appendix.
- Present summary statistics (e.g., number of observations, mean, standard deviation, minimum, maximum) in a properly formatted table.
- Include at least two meaningful visualizations (e.g., histogram, scatter plot with a fitted line, time-series plot, or bar chart by group) and explain the main patterns they show.
Q3. Methodology (2 marks)
- Describe the empirical method or statistical model you use (e.g., OLS regression). Write out the model specification clearly, as an equation.
Q4. Model Estimation, Results, and Interpretation (2 marks)
- Report all estimation results in tables that you construct yourself.
- Do not insert screenshots from Stata, SPSS, R, Excel, Python, or any other statistical software.
- Number and title every table and use readable variable names (e.g., "Financial literacy score" rather than "fl_sc").
Q5. Policy Implications and Conclusion (2 marks)

Important Note
The main report should be 2,000 words (+/- 10%), excluding tables, captions, and references.
Write in a clear academic style and apply one referencing style consistently (e.g., APA 7th edition).
Number and title all tables and figures.
Results tables copied as images or screenshots from statistical software will not be accepted.
Total: 10 marks`;

test('isGenericCommandPrompt detects non-academic command prompts like "Làm bài assignment này"', () => {
  assert.equal(isGenericCommandPrompt('Làm bài assignment này'), true);
  assert.equal(isGenericCommandPrompt('Viết bài này giúp tôi'), true);
  assert.equal(isGenericCommandPrompt('Do this assignment'), true);
  assert.equal(
    isGenericCommandPrompt(
      'Impact of online consumer reviews on Generation Z e-commerce purchase intention in Vietnam'
    ),
    false
  );
});

test('Cognitive Dispatcher extracts real English academic title, unresolved dataset, Q1-Q5 sections, brief constraints, and role task tickets from MNS1052 PDF even when user types "Làm bài assignment này"', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();
  const blueprint = await analyzeBriefCognitively({
    prompt: 'Làm bài assignment này',
    uploadedFiles: [
      {
        id: 'pdf_1',
        name: 'MNS1052_Research_Methodology_Big_Assignment.pdf',
        mimeType: 'application/pdf',
        textContent: MNS1052_BRIEF_TEXT,
        wordCount: 540,
      },
    ],
    vaultSnapshot: vault,
  });

  // Never uses generic Vietnamese prompt as title
  assert.ok(
    !blueprint.academicTitle.toLowerCase().includes('làm bài assignment'),
    `Title must be real academic title, got: ${blueprint.academicTitle}`
  );
  assert.equal(blueprint.writingLanguage, 'English');
  assert.equal(blueprint.targetWordCount, 2000);
  assert.deepEqual(blueprint.wordRange, { min: 1800, max: 2200 });
  assert.equal(blueprint.citationStyle, 'APA');

  // This is a choice, not proof of a primary survey or an approved sample size.
  assert.equal(blueprint.dataStrategy, 'none');
  assert.equal(blueprint.needsDataset, true);
  assert.equal(blueprint.dataModelPlan, undefined);
  assert.equal(blueprint.chosenTopicArea, undefined);

  // Brief constraints accurately captured
  assert.equal(blueprint.briefConstraints.forbidStatisticalTableScreenshots, true);
  assert.equal(blueprint.briefConstraints.requireEditableMarkdownTables, true);
  assert.equal(blueprint.briefConstraints.requireQuestionnaireAppendix, false);
  assert.ok(blueprint.briefConstraints.requiredVisualizationsCount >= 2);
  assert.equal(blueprint.briefConstraints.forbidUnsolicitedTemplates, true);

  // Exact Q1-Q5 sections mapped with word counts summing to ~2000
  assert.ok(blueprint.exactSections.length >= 6); // Q1..Q5 + References (+ Appendix)
  const bodyWords = blueprint.exactSections
    .filter((s) => !/references|appendix/i.test(s.title))
    .reduce((sum, s) => sum + s.targetWords, 0);
  assert.ok(bodyWords >= 1900 && bodyWords <= 2100, `Expected ~2000 body words, got ${bodyWords}`);

  // Crisp academic search queries (not "Làm bài assignment này")
  assert.ok(blueprint.scholarlySearchQueries.length >= 2);
  assert.ok(
    blueprint.scholarlySearchQueries.every(
      (q) => !q.toLowerCase().includes('làm bài')
    )
  );

  // Concrete delegated tickets per employee
  assert.equal(blueprint.delegatedTickets.data_specialist, undefined);
  assert.ok(blueprint.delegatedTickets.source_hunter);
  assert.ok(blueprint.delegatedTickets.academic_writer);
  assert.ok(blueprint.delegatedTickets.rubric_auditor);
});

test('buildWorkOrderFromPromptAndFiles integrates cognitive blueprint so work order never has generic title and activates data_specialist', async () => {
  const vault = loadBuiltInStarterSecondBrainIndex();
  const uploaded = [
    {
      id: 'pdf_1',
      name: 'MNS1052.pdf',
      mimeType: 'application/pdf',
      textContent: MNS1052_BRIEF_TEXT,
      wordCount: 540,
    },
  ];
  const blueprint = await analyzeBriefCognitively({
    prompt: 'Simulate a primary survey of online purchase intention with Likert-5 items, N=250.',
    uploadedFiles: uploaded,
    vaultSnapshot: vault,
  });

  const order = buildWorkOrderFromPromptAndFiles({
    prompt: 'Simulate a primary survey of online purchase intention with Likert-5 items, N=250.',
    uploadedFiles: uploaded,
    vaultSnapshot: vault,
    blueprint,
  });

  assert.equal(order.title, blueprint.academicTitle);
  assert.equal(order.writingLanguage, 'English');
  assert.equal(order.targetWordCount, 2000);
  assert.equal(order.dataSpec.required, true);
  assert.equal(order.dataSpec.sampleSize, 250);
  assert.ok(order.assignedRoster.includes('data_specialist'));
  assert.ok(order.assignedRoster.includes('source_hunter'));
  assert.ok(order.assignedRoster.includes('academic_writer'));
  assert.ok(order.assignedRoster.includes('rubric_auditor'));
});
