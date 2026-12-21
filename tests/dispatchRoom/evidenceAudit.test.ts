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
