import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('prepareWriterPrompt forwards its resolved second-brain result instead of rescanning', () => {
  const source = readFileSync(new URL('../../src/lib/aiWriterClient.ts', import.meta.url), 'utf8');
  assert.match(source, /buildSkillsAndContextSystemPrompt\(session,skills,mode,cue,index,matches\)/);
  assert.match(source, /preResolvedSecondBrainResult\?: SecondBrainRetrievalResult/);
  assert.match(source, /const secondBrainResult = preResolvedSecondBrainResult \|\| resolveSessionSecondBrainMatches/);
});
