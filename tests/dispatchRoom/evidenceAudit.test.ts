import test from 'node:test';
import assert from 'node:assert/strict';
import { auditEvidence, type EvidenceRecord } from '../../src/lib/dispatchRoom/evidenceAudit';

const kotter: EvidenceRecord = { id: 'k', authors: ['John P. Kotter'], year: 2012, title: 'Leading Change' };
const smith: EvidenceRecord = { id: 's', authors: ['Smith, J.'], year: 2020, title: 'Example study' };
const audit = (content: string, records = [kotter, smith]) =>
  auditEvidence([{ id: 'a', title: 'Analysis', content }], records);

test('author and year must belong to one record, not separate corpus tokens', () => {
  for (const text of ['Change (Kotter, 2020).', 'Kotter (2020) argues for change.',
    'Change (Kott, 2012).', 'Change (Kotter, 2012a).', 'Change (Kotter & Smith, 2012).']) {
    const result = audit(text);
    assert.equal(result.status, 'unresolved', text);
    assert.equal(result.verifiedCitations, 0);
    assert.equal(result.unverifiedCitations.length, 1);
    assert.equal(result.citations[0].sectionId, 'a');
  }
});

test('exact identity supports narrative, multi-citation and coauthor lists; ambiguous records fail closed', () => {
  const result = audit('Kotter (2012) proposed a model. Compare (Smith, 2020; Kotter, 2012).');
  assert.equal(result.passed, true);
  assert.ok(result.citations.some(c => c.recordId === 's'));
  assert.ok(result.citations.some(c => c.recordId === 'k'));
  assert.equal(result.claimStatus, 'not_assessed');
  const pair = { ...smith, authors: ['Kim Smith', 'Brown, D.'] };
  assert.equal(audit('Change (Smith & Brown, 2020).', [pair]).passed, true);
  assert.equal(audit('Change (Smith & Green, 2020).', [pair]).passed, false);
  assert.equal(audit('Change (Smith et al., 2020).', [{ ...pair, authors: [...pair.authors, 'D Green'] }]).passed, true);
  assert.equal(audit('Change (Smith, 2020).', [smith, { ...smith, id: 'other', title: 'Different work' }]).passed, false);
});

test('absent metadata, orphan URL and no citations are unknown, never verified', () => {
  for (const records of [[], [{ ...smith, title: 'https://example.invalid/smith/2020', authors: [] }]]) {
    const result = audit('Change (Smith, 2020).', records);
    assert.equal(result.status, 'unknown');
    assert.equal(result.passed, false);
    assert.equal(result.unverifiedCitations.length, 1);
  }
  assert.equal(audit('No evidence provided.').status, 'unknown');
  assert.equal(audit('No evidence provided.').passed, false);
});

test('each audit examines the current version including a newly fabricated replacement', () => {
  for (const [cite, amount] of [['Fakely, 2098', '87'], ['Invented, 2099', '99']]) {
    const result = audit(`Productivity improved by ${amount} percent (${cite}).`);
    assert.equal(result.passed, false);
    assert.ok(result.unverifiedCitations[0].includes(cite));
    assert.deepEqual(result.unresolvedClaims[0].values, [`${amount} percent`]);
  }
});

test('bibliographic match is not support for the claim or a number from another context', () => {
  for (const abstractSnippet of ['', 'Costs grew by 87 percent.', 'Productivity improved by 87 percent in another company.', 'Productivity improved by 99 percent.']) {
    const result = audit('Productivity improved by 87 percent (Kotter, 2012).', [
      { ...kotter, abstractSnippet }, { ...smith, abstractSnippet: 'Productivity improved by 87 percent.' },
    ]);
    assert.equal(result.verifiedCitations, 1);
    assert.equal(result.passed, false);
    assert.equal(result.claimStatus, 'unresolved');
    assert.equal(result.unresolvedClaims[0].sectionId, 'a');
  }
});

test('numeric support requires matching excerpt in same cited record and sentence', () => {
  const records = [{ ...kotter, evidenceExcerpts: ['Productivity improved by 87 percent.'] }];
  const result = audit('Productivity improved by 87 percent (Kotter, 2012).', records);
  assert.equal(result.passed, true);
  assert.equal(result.claimStatus, 'excerpt_match');
  assert.equal(result.supportedClaims[0].recordId, 'k');
  assert.equal(audit('Productivity improved by 87 percent. Other claims (Kotter, 2012).', records).passed, false);
  assert.equal(audit('Productivity improved by 87 percent.').passed, false);
});

test('years, page ranges, labels, headings and references are not measurements', () => {
  const result = auditEvidence([
    { id: 'a', title: '2. Findings', content: '## 2.1 Review\nIn 2020, see Table 2 and Section 3.4 (Smith, 2020, pp. 23–24).\n1. Discuss LO2 and P1.' },
    { id: 'b', title: 'Results', content: '## 2 Findings\nSee sections 2 and 3, Figures 1–2 and Tables 4.1, 4.2.' },
    { id: 'ref', title: 'References', content: 'Smith, J. (2020). A study. 87–99. https://doi.org/10.1234/a' },
  ], [smith]);
  assert.deepEqual(result.unresolvedClaims, []);
  assert.equal(result.verifiedCitations, 1);
});

test('English and Vietnamese decimals, percentages, counts and statistics need evidence', () => {
  for (const text of ['Productivity improved by 87 percent.', 'Tỷ lệ tăng 8,5%.', 'N = 245.', 'N=2020.', '2021 respondents took part.', 'β = −0.256.', 'Sales fell by 1,500 units.', 'The sample covered 2021 participants.', '## Revenue rose by 45%', 'Table 2: Sales rose 90%.']) {
    const result = audit(text);
    assert.equal(result.unresolvedClaims.length, 1, text);
    assert.equal(result.passed, false);
  }
});

test('supplement search metadata only with independently matching DOI records', async () => {
  const { supplementReferenceRecords } = await import('../../src/lib/dispatchRoom/evidenceAudit');
  const doi = '10.1080/03075070600572090';
  const title = 'Formative assessment and self-regulated learning: a model and seven principles of good feedback practice';
  const outline = [{id:'a',title:'Analysis',content:'Feedback (Nicol & Macfarlane-Dick, 2006).'},
    {id:'r',title:'References',content:`Nicol, D. J., & Macfarlane‐Dick, D. (2006). ${title}. https://doi.org/${doi}`}];
  const metadata = { exists:true, doi, title, year:2006, authors:['Nicol','Macfarlane‐Dick'] };
  const records = await supplementReferenceRecords(outline, [smith], async () => metadata);
  assert.equal(auditEvidence(outline, records).passed, true);
  assert.equal(records.length, 2);
  for (const bad of [{doi:'10.9999/other'}, {year:2007}, {title:'Different title'}, {authors:['Nicol']}, {networkError:true}]) {
    const denied = await supplementReferenceRecords(outline, [smith], async () => ({...metadata,...bad}));
    assert.equal(auditEvidence(outline, denied).passed, false);
  }
  assert.deepEqual(await supplementReferenceRecords(outline, [smith], async () => {throw Error('offline');}), [smith]);
});

const feedbackRecord: EvidenceRecord = {
  id: '10.5555/feedback', authors: ['Jane Smith'], year: 2020,
  title: 'Formative feedback and student motivation in secondary schools',
  abstractSnippet: 'Formative feedback raises student motivation and engagement in secondary school classrooms.',
};

test('a real DOI about a different research object cannot support a qualitative claim', () => {
  const grounded = audit('Formative feedback raises student motivation and engagement (Smith, 2020).', [feedbackRecord]);
  assert.equal(grounded.verifiedCitations, 1);
  assert.equal(grounded.passed, true);
  const ok = grounded.claimLedger.find(entry => entry.kind === 'qualitative');
  assert.equal(ok?.status, 'supported');
  assert.equal(ok?.evidenceLevel, 'abstract');
  assert.equal(ok?.recordIds[0], feedbackRecord.id);

  const wrong = audit('Urban heat islands increase building energy demand in dense city centres (Smith, 2020).', [feedbackRecord]);
  assert.equal(wrong.verifiedCitations, 1, 'author and year still match the real record');
  assert.equal(wrong.status, 'verified');
  assert.equal(wrong.passed, false, 'bibliographic identity is not content support');
  assert.equal(wrong.claimStatus, 'unresolved');
  assert.equal(wrong.unresolvedQualitativeClaims.length, 1);
  const bad = wrong.claimLedger.find(entry => entry.kind === 'qualitative');
  assert.equal(bad?.status, 'unresolved');
  assert.equal(bad?.evidenceLevel, 'abstract');
});

test('metadata only confirms identity; an explicit inference is recorded as inference, not evidence', () => {
  const claim = 'Formative feedback raises student motivation and engagement (Smith, 2020).';
  const metadataOnly = audit(claim, [{ ...smith, title: 'Formative feedback and student motivation in secondary schools' }]);
  assert.equal(metadataOnly.verifiedCitations, 1);
  assert.equal(metadataOnly.passed, false);
  const entry = metadataOnly.claimLedger.find(item => item.kind === 'qualitative');
  assert.equal(entry?.status, 'unresolved');
  assert.equal(entry?.evidenceLevel, 'metadata');

  const inferred = audit('Taken together with prior evidence, it can be inferred that formative feedback may raise student motivation (Smith, 2020).', [smith]);
  assert.equal(inferred.verifiedCitations, 1);
  assert.equal(inferred.passed, true);
  assert.equal(inferred.supportedClaims.length, 0);
  const inf = inferred.claimLedger.find(item => item.kind === 'qualitative');
  assert.equal(inf?.status, 'inference');
  assert.equal(inf?.evidenceLevel, 'inference');
  assert.match(inf?.inferenceMarker ?? '', /it can be inferred/i);
});

test('evidence levels separate abstract, full text, supporting excerpt and conflicting sources', () => {
  const sentence = 'Formative feedback raises student motivation and engagement (Smith, 2020).';
  const base = { ...smith, title: 'Formative feedback and student motivation' };
  const withAbstract = audit(sentence, [{ ...base, abstractSnippet: 'Formative feedback raises student motivation and engagement in classrooms.' }]);
  assert.equal(withAbstract.claimLedger.find(e => e.kind === 'qualitative')?.evidenceLevel, 'abstract');
  assert.equal(withAbstract.passed, true);
  const withFullText = audit(sentence, [{ ...base, fullText: 'Introduction. Formative feedback raises student motivation and engagement in classrooms. End.' }]);
  assert.equal(withFullText.claimLedger.find(e => e.kind === 'qualitative')?.evidenceLevel, 'full_text');
  assert.equal(withFullText.passed, true);
  const withExcerpt = audit(sentence, [{ ...base, evidenceExcerpts: ['Formative feedback raises student motivation and engagement in classrooms.'] }]);
  assert.equal(withExcerpt.claimLedger.find(e => e.kind === 'qualitative')?.evidenceLevel, 'supporting_excerpt');
  assert.equal(withExcerpt.passed, true);

  const pro: EvidenceRecord = {
    ...base, id: 'pro', authors: ['Jane Smith'], year: 2020,
    abstractSnippet: 'Formative feedback raises student motivation and engagement.', conflictsWith: ['con'],
  };
  const con: EvidenceRecord = {
    id: 'con', authors: ['John Brown'], year: 2021, title: 'Formative feedback and student motivation',
    abstractSnippet: 'Formative feedback does not raise student motivation and engagement.', conflictsWith: ['pro'],
  };
  const unacknowledged = audit('Formative feedback raises student motivation and engagement (Smith, 2020; Brown, 2021).', [pro, con]);
  const conflict = unacknowledged.claimLedger.find(e => e.kind === 'qualitative');
  assert.equal(conflict?.evidenceLevel, 'conflicting_sources');
  assert.equal(conflict?.status, 'unresolved');
  assert.equal(unacknowledged.passed, false);

  const acknowledged = audit('Formative feedback raises student motivation (Smith, 2020), whereas Brown (2021) disagrees about engagement.', [pro, con]);
  const balanced = acknowledged.claimLedger.find(e => e.kind === 'qualitative');
  assert.equal(balanced?.evidenceLevel, 'conflicting_sources');
  assert.equal(balanced?.status, 'conflict_acknowledged');
  assert.equal(acknowledged.passed, true);
});

test('numeric support records whether the exact excerpt came from abstract, full text or supporting excerpt', () => {
  const sentence = 'Productivity improved by 87 percent (Kotter, 2012).';
  const cases: Array<[Partial<EvidenceRecord>, string]> = [
    [{ abstractSnippet: 'Productivity improved by 87 percent.' }, 'abstract'],
    [{ fullText: 'Intro. Productivity improved by 87 percent. End.' }, 'full_text'],
    [{ evidenceExcerpts: ['Productivity improved by 87 percent.'] }, 'supporting_excerpt'],
  ];
  for (const [field, level] of cases) {
    const result = audit(sentence, [{ ...kotter, ...field }]);
    assert.equal(result.passed, true);
    assert.equal(result.supportedClaims[0]?.evidenceLevel, level);
  }
});

test('an evidence appeal without citation is unresolved; an explicit uncited inference is recorded as inference', () => {
  const appeal = audit('Research shows that formative feedback raises student motivation.');
  const appealEntry = appeal.claimLedger.find(e => e.kind === 'qualitative');
  assert.equal(appealEntry?.status, 'unresolved');
  assert.equal(appealEntry?.evidenceLevel, 'none');
  assert.equal(appeal.passed, false);
  const inferred = audit('It can be inferred that formative feedback may raise student motivation.');
  const inferenceEntry = inferred.claimLedger.find(e => e.kind === 'qualitative');
  assert.equal(inferenceEntry?.status, 'inference');
  assert.equal(inferenceEntry?.evidenceLevel, 'inference');
  assert.equal(inferred.unresolvedQualitativeClaims.length, 0);
});

test('persisted claim ledger clips long text and caps the number of entries', async () => {
  const { summarizeEvidenceAudit } = await import('../../src/lib/dispatchRoom/evidenceAudit');
  const longSentence = `Formative feedback raises student motivation and engagement ${'in secondary schools '.repeat(40)}(Smith, 2020).`;
  const longAbstract = `Formative feedback raises student motivation and engagement ${'in secondary school classrooms '.repeat(40)}.`;
  const single = auditEvidence([{ id: 'a', title: 'Analysis', content: longSentence }], [{ ...feedbackRecord, abstractSnippet: longAbstract }]);
  assert.equal(single.claimLedger[0].evidenceLevel, 'abstract');
  const summary = summarizeEvidenceAudit(single, 1);
  assert.equal(summary.claimLedger?.length, 1);
  assert.ok((summary.claimLedger?.[0].sentence.length ?? 0) <= 400);
  assert.ok((summary.claimLedger?.[0].excerpt?.length ?? 0) <= 300);

  const manyContent = Array.from(
    { length: 100 },
    (_, i) => `Formative feedback raises student motivation and engagement item${i} (Smith, 2020).`
  ).join(' ');
  const many = auditEvidence([{ id: 'a', title: 'Analysis', content: manyContent }], [feedbackRecord]);
  assert.equal(many.claimLedger.length, 100);
  const capped = summarizeEvidenceAudit(many, 1);
  assert.equal(capped.claimLedger?.length, 60);
  assert.equal(capped.unresolvedClaimCount, 0);
  assert.equal(capped.supportedClaimCount, 100);
});

test('a percentage formula with a zero-denominator note is not an observed value', () => {
  const formula = '((actual spending - approved budget) / approved budget) x 100; positive = overspend; match scope and period.';
  const row = (cell: string) => `| KPI | Formula |\n| --- | --- |\n| Budget variance | ${cell} |`;
  for (const note of ['Zero denominator: undefined.', 'Undefined at zero denominator.', '']) {
    const cell = `${formula} ${note}`.trim();
    assert.deepEqual(audit(row(cell), []).unresolvedClaims, []);
    const mixed = audit(row(`${cell} Actual spending increased by 12%.`), []);
    assert.ok(mixed.unresolvedClaims.some(c => c.sentence.includes('12%')));
  }
  assert.ok(audit(row(formula.replace('100', '127')), []).unresolvedClaims.length);
});
