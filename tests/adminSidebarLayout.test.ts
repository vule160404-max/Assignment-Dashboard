import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldCollapseAdminSidebar } from '../src/components/admin/AdminPortalView';

test('admin sidebar collapses on a narrow first visit', () => {
  assert.equal(shouldCollapseAdminSidebar(null, 789), true);
  assert.equal(shouldCollapseAdminSidebar(null, 1280), false);
});

test('saved sidebar preference overrides responsive default', () => {
  assert.equal(shouldCollapseAdminSidebar('0', 789), false);
  assert.equal(shouldCollapseAdminSidebar('1', 1280), true);
});
