import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeBriefCognitively } from '../../src/lib/dispatchRoom/cognitiveDispatcher';

const analyze = (prompt: string, callAi?: () => Promise<string>) =>
  analyzeBriefCognitively({ prompt, uploadedFiles: [], callAi });

for (const [prompt, language, genre, method] of [
  ['Write a 1500 word English essay on memory in modern poetry. No empirical research.', 'English', 'essay', 'unspecified'],
  ['Viết tiểu luận 2000 từ bằng tiếng Việt về hình tượng người phụ nữ trong Truyện Kiều. Không dùng khảo sát, SPSS hay hồi quy.', 'Vietnamese', 'essay', 'unspecified'],
  ['Write a qualitative research report on museum curation, based on archival interviews only. 3000 words.', 'English', 'report', 'qualitative'],
  ['Write a report for trustees. Surveys and SPSS are not required. No Google Forms.', 'English', 'report', 'unspecified'],
  ['Báo cáo định tính. Không dùng phương pháp định lượng hoặc Google Form.\nCâu 1: So sánh tác phẩm', 'Vietnamese', 'report', 'qualitative'],
]) test(`neutral plan: ${prompt}`, async () => {
  const bp = await analyze(prompt);
  assert.equal(bp.writingLanguage, language);
  assert.equal(bp.genre, genre);
  assert.equal(bp.methodology, method);
  assert.equal(bp.dataStrategy, 'none');
  assert.equal(bp.dataModelPlan, undefined);
  assert.deepEqual(bp.hypotheses, []);
  assert.doesNotMatch([bp.researchQuestion, ...bp.scholarlySearchQueries, ...bp.exactSections.map(s => s.title), JSON.stringify(bp.delegatedTickets)].join(' '), /regression|\bOLS\b|empirical study|hồi quy|Likert|SPSS|Data Lab/i);
});

test('model cannot erase native constraints, add data or promote optional reading', async () => {
  const last = 'impact on communities affected by redevelopment';
  const brief = `Individual report for trustees. Recommended word limit is 2,000–2,500 words (+/-10%), excluding tables, graphs, diagrams, appendixes, and references. You will not be penalised for exceeding the total word limit.
(1) Overview of the institution
(2) Critically evaluate ${'local evidence and '.repeat(9)}${last}
- Apply SWOT to museum holdings.
- Address limitations of the archive. [D2]
Recommended resources
Kotter and Burke-Litwin
D2 Critically evaluate the archive limitations.`;
  const bp = await analyze(brief, async () => JSON.stringify({
    academicTitle: 'Museum holdings and the local archive', dataStrategy: 'both', hypotheses: ['H1: nonsense'],
    writingLanguage: 'Vietnamese', targetWordCount: 9500, requiredFrameworks: ['Kotter'],
    exactSections: [1, 2, 3].map(n => ({ title: `Replacement ${n}` })),
  }));
  assert.equal(bp.analyzedByLlm, true);
  assert.equal(bp.writingLanguage, 'English');
  assert.equal(bp.audience, 'trustees');
  assert.equal(bp.dataStrategy, 'none');
  assert.deepEqual(bp.hypotheses, []);
  assert.equal(bp.targetWordCount, 2250);
  assert.equal(bp.wordPolicy?.kind, 'recommended');
  assert.equal(bp.wordPolicy?.tolerancePercent, 10);
  assert.equal(bp.wordPolicy?.noOverLimitPenalty, true);
  assert.ok(bp.wordPolicy?.exclusions.includes('references'));
  assert.deepEqual(bp.requiredFrameworks, ['SWOT Analysis']);
  assert.match(bp.optionalResources!.join(' '), /Burke-Litwin/);
  assert.ok(bp.exactSections[1].title.endsWith(last));
  assert.equal(bp.exactSections[1].mandatoryElements.length, 2);
  assert.match(bp.exactSections[1].rubricCriteria!.join(' '), /D2: Critically/);
  assert.ok(bp.exactSections[1].targetWords > bp.exactSections[0].targetWords);
  assert.equal(bp.exactSections.reduce((n,s) => n + s.targetWords, 0), 2250);
});

test('marks, strict cap, table rubric, optional examples and appended rubric after long resources', async () => {
  const bp = await analyze(`Report. Maximum 1800 words.\nQ1: Context (1 mark)\nQ2: Compare approaches (2 marks)\n- Apply a framework (e.g. ADKAR).\nFurther reading:\n${'a'.repeat(18000)}\nP1 Context | M1 Compare approaches | D1: Critically compare approaches`);
  assert.equal(bp.wordPolicy?.kind, 'hard');
  assert.equal(bp.wordRange?.max, 1800);
  assert.deepEqual(bp.exactSections.slice(0, 2).map(s => s.targetWords), [600, 1200]);
  assert.equal(bp.rubricCriteria?.length, 3);
  assert.ok(!bp.requiredFrameworks?.length);
});

test('method is not a dataset; hypothetical choices do not select a survey', async () => {
  const bp = await analyze('Quantitative report. Either primary or secondary data may be used. If you use primary data, attach the survey instrument.');
  assert.equal(bp.methodology, 'quantitative');
  assert.equal(bp.dataStrategy, 'none');
  assert.equal(bp.dataModelPlan, undefined);
  assert.equal(bp.briefConstraints.requireQuestionnaireAppendix, false);
  assert.equal((await analyze('Conduct a survey of readers.')).dataStrategy, 'primary_survey_spss');
});

test('fallback is visible without exposing exception details', async () => {
  for (const ai of [undefined, async () => '{}', async () => { throw new Error('private'); }]) {
    const bp = await analyze('Write an essay on mythology', ai);
    assert.equal(bp.analyzedByLlm, false);
    assert.ok(bp.fallbackReason);
    assert.doesNotMatch(bp.fallbackReason, /private/);
  }
});

test('company reuse drops only the overview, not the rationale or required evidence', async () => {
  const bp = await analyzeBriefCognitively({ prompt: 'Write the report', uploadedFiles: [{
    id: 'p2', name: 'Part 2.docx', mimeType: 'application/docx', wordCount: 24,
    selectedCaseEntity: 'Orchard', caseReuse: 'same',
    textContent: '(1)Introduction of the Selected Company and Rationale for Change\nProvide an overview of the company.\nExplain why the company needs change.\n(2)Description of change',
  }] });
  assert.equal(bp.selectedCaseEntity, 'Orchard');
  assert.match(bp.exactSections[0].title, /rationale/i);
  assert.doesNotMatch(bp.exactSections[0].title, /introduction/i);
  assert.deepEqual(bp.exactSections[0].mandatoryElements, ['Explain why the company needs change.']);
  assert.match(bp.briefConstraints.specialRules.join(' '), /do not repeat/i);
});

test('same-sentence negation leaves genre and affirmative method intact', async () => {
  const bp = await analyze('Write a qualitative report without surveys or regression. Apply SWOT rather than ADKAR.');
  assert.equal(bp.genre, 'report');
  assert.equal(bp.methodology, 'qualitative');
  assert.equal(bp.dataStrategy, 'none');
  assert.deepEqual(bp.requiredFrameworks, ['SWOT Analysis']);
});

test('explicit design-only and secondary analysis cannot trigger a primary survey', async () => {
  for (const prompt of ['Design only: a quantitative survey questionnaire. Do not collect data.', 'Write a quantitative report using published survey data only.']) {
    const bp = await analyze(prompt);
    assert.equal(bp.dataStrategy, 'none');
    assert.equal(bp.needsDataset, !prompt.startsWith('Design only'));
  }
});

test('Vietnamese consulting brief and unrelated AI title retain the actual assignment', async () => {
  const bp = await analyze('Viết báo cáo tư vấn chiến lược cho Vinamilk, không cần bảng hỏi hay khảo sát định lượng, 1800 từ.');
  assert.equal(bp.genre, 'report');
  assert.equal(bp.dataStrategy, 'none');
  const essay = await analyze('Write a 1500-word essay in English on climate ethics. Do not use surveys, regression, hypotheses or SPSS. Use Harvard referencing.', async () => JSON.stringify({ academicTitle: 'Invented survey of business data' }));
  assert.match(essay.academicTitle, /climate ethics/i);
  assert.equal(essay.analyzedByLlm, false);
});

test('assign shared and inflected rubric terms to relevant sections without inventing matches', async () => {
  const bp = await analyze(`Individual report
(1) Leadership approaches and models
(2) Evaluate the impact of change on individuals and teams
(3) Identifying the drivers of change
LO2 Evaluate the impact of change on organizational behaviour
P2 Compare drivers for change and their influence on organisational change.
P4 Evaluate measures that can be taken to minimise negative impacts of change on organisational behaviour.
M5 Analyse the use of leadership approaches and models for supporting the management of change initiatives.
D7 Assess unrelated material`);
  assert.match(bp.exactSections[0].rubricCriteria!.join(' '), /M5/);
  assert.match(bp.exactSections[1].rubricCriteria!.join(' '), /LO2.*P4/);
  assert.match(bp.exactSections[2].rubricCriteria!.join(' '), /P2/);
  assert.ok(!bp.exactSections.some(s => s.rubricCriteria?.some(c => c.startsWith('D7'))));
});

test('rubric table keeps clean criteria, column heading and original location', async () => {
  const text = `Assignment brief. Write a 1500-word report in English.
| Distinction | Pass |
| D1 Evaluate long-term impacts of change. | P1 Compare drivers for change. |`;
  const bp = await analyzeBriefCognitively({ prompt: '', uploadedFiles: [{
    id: 'brief', name: 'Brief.docx', mimeType: 'application/docx', wordCount: 24, textContent: text,
  }] });
  assert.deepEqual(bp.rubricCriteria, [
    'D1: Evaluate long-term impacts of change.',
    'P1: Compare drivers for change.',
  ]);
  const d1 = bp.rubricLocations?.find(l => l.criterion === 'D1: Evaluate long-term impacts of change.');
  const p1 = bp.rubricLocations?.find(l => l.criterion === 'P1: Compare drivers for change.');
  assert.equal(d1?.fileName, 'Brief.docx');
  assert.equal(d1?.line, 3);
  assert.equal(d1?.excerpt, 'D1 Evaluate long-term impacts of change.');
  assert.deepEqual(d1?.table, { row: 1, column: 1, header: 'Distinction' });
  assert.deepEqual(p1?.table, { row: 1, column: 2, header: 'Pass' });
  assert.equal(p1?.excerpt, 'P1 Compare drivers for change.');
});

test('PDF page starts map each criterion to its original page and line', async () => {
  const bp = await analyzeBriefCognitively({ prompt: '', uploadedFiles: [{
    id: 'pdf', name: 'Exam.pdf', mimeType: 'application/pdf', wordCount: 60,
    pageStarts: [{ page: 1, line: 1 }, { page: 2, line: 5 }],
    textContent: `Assignment brief
Write a 2000-word report in English.

Questions
D1 Evaluate long-term impacts of change.
P1 Compare drivers for change.`,
  }] });
  const d1 = bp.rubricLocations?.find(l => l.criterion === 'D1: Evaluate long-term impacts of change.');
  const p1 = bp.rubricLocations?.find(l => l.criterion === 'P1: Compare drivers for change.');
  assert.equal(d1?.fileName, 'Exam.pdf');
  assert.equal(d1?.page, 2);
  assert.equal(d1?.line, 5);
  assert.equal(p1?.page, 2);
  assert.equal(p1?.line, 6);
});

test('criteria typed in the request keep prompt provenance', async () => {
  const bp = await analyzeBriefCognitively({
    prompt: 'Write a 1200-word report in English.\nP1 Compare drivers for change.',
    uploadedFiles: [],
  });
  const p1 = bp.rubricLocations?.find(l => l.criterion === 'P1: Compare drivers for change.');
  assert.equal(p1?.fileName, '__prompt__');
  assert.equal(p1?.line, 2);
});
