import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_AI_SETTINGS } from '../../src/components/admin/writer/types';
import type { RoleModelRoutingMap } from '../../src/lib/dispatchRoom/types';
import {
  createLiveDispatchApi,
  loadRoleModelRouting,
  resolveProfileForRole,
} from '../../src/lib/dispatchRoom/liveDispatchApi';

test('persisted routing keeps valid custom models and drops malformed entries', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let stored = '';
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: { getItem: () => stored } },
  });
  try {
    stored = JSON.stringify({
      chief_dispatcher: { provider: 'openai', model: ' gpt-future ' },
      academic_writer: { provider: 'custom_openai', model: 'vendor/custom-v2' },
      source_hunter: { provider: 'perplexity', model: 'sonar-pro' },
      outline_architect: { provider: 'gemini', model: 'gemini-future' },
      rubric_auditor: { provider: 'anthropic', model: 'claude-future' },
      data_specialist: { provider: 'openai', model: 42 },
      integrity_humanizer: { provider: 'unknown', model: 'whatever' },
      word_formatter: { provider: 'openai', model: '  ' },
      slide_architect: ['openai', 'gpt-4.1'],
      knowledge_curator: null,
      nonexistent_role: { provider: 'openai', model: 'gpt-4.1' },
      constructor: { provider: 'openai', model: 'gpt-4.1' },
    });
    assert.deepEqual(loadRoleModelRouting(), {
      chief_dispatcher: { provider: 'openai', model: 'gpt-future' },
      academic_writer: { provider: 'custom_openai', model: 'vendor/custom-v2' },
      source_hunter: { provider: 'perplexity', model: 'sonar-pro' },
      outline_architect: { provider: 'gemini', model: 'gemini-future' },
      rubric_auditor: { provider: 'anthropic', model: 'claude-future' },
    });
    for (const raw of ['null', '[]', '42', '"text"', '{']) {
      stored = raw;
      assert.deepEqual(loadRoleModelRouting(), {});
    }
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('malformed routing cannot break role profile or label fallback', () => {
  for (const entry of [
    { provider: 'openai', model: 42 },
    { provider: 42, model: 'gpt-4.1' },
    { provider: 'constructor', model: 'gpt-4.1' },
    { provider: 'openai', model: null },
    { provider: 'openai', model: ' ' },
  ]) {
    const roleRouting = { academic_writer: entry } as unknown as RoleModelRoutingMap;
    const fallback = DEFAULT_AI_SETTINGS.profiles.openai;
    assert.equal(resolveProfileForRole('academic_writer', DEFAULT_AI_SETTINGS, fallback, roleRouting), fallback);
    const api = createLiveDispatchApi(DEFAULT_AI_SETTINGS, [], undefined, { roleRouting, serverKeysConfigured: {} });
    const getLabel = api.getRoleModelLabel;
    assert.ok(getLabel);
    assert.doesNotThrow(() => getLabel('academic_writer'));
    assert.doesNotMatch(getLabel('academic_writer'), /undefined|constructor|42/);
  }
});

test('valid routing keeps missing-key error and readable label', () => {
  const roleRouting: RoleModelRoutingMap = { academic_writer: { provider: 'openai', model: 'gpt-future' } };
  const settings = structuredClone(DEFAULT_AI_SETTINGS);
  settings.profiles.openai.apiKey = '';
  assert.throws(() => resolveProfileForRole('academic_writer', settings, settings.profiles.perplexity, roleRouting, {}), /chưa có API Key/);
  const api = createLiveDispatchApi(settings, [], undefined, { roleRouting, serverKeysConfigured: {} });
  assert.equal(api.getRoleModelLabel?.('academic_writer'), 'OPENAI · gpt-future (thiếu key)');
});
