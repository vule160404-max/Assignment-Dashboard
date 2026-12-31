import assert from 'node:assert/strict';
import test from 'node:test';
import * as workspaceClose from '../src/components/admin/orderWorkspaceClose';

test('closing a dirty workspace requires confirmation unless saving or previewing', () => {
  const initial = { dirty: false, busy: false, previewOpen: false };
  assert.equal(workspaceClose.getOrderWorkspaceCloseDecision(initial), 'close');
  assert.equal(workspaceClose.getOrderWorkspaceCloseDecision({ ...initial, dirty: true }), 'confirm');
  assert.equal(workspaceClose.getOrderWorkspaceCloseDecision({ ...initial, busy: true }), 'blocked');
  assert.equal(workspaceClose.getOrderWorkspaceCloseDecision({ ...initial, dirty: true, previewOpen: true }), 'blocked');
});

test('only a reply that differs from the saved value counts as an unsent change', () => {
  const draft = { rev1: 'Đã sửa theo yêu cầu.' };
  const revision = { id: 'rev1', adminReply: '' };
  assert.equal(workspaceClose.hasUnsentRevisionReplies([revision], draft), true);
  assert.equal(workspaceClose.hasUnsentRevisionReplies([{ ...revision, adminReply: draft.rev1 }], draft), false);
  assert.equal(workspaceClose.hasUnsentRevisionReplies([{ ...revision, adminReply: 'Câu trả lời cũ' }], { rev1: '' }), true);
  assert.equal(workspaceClose.hasUnsentRevisionReplies([revision], {}), false);
  assert.equal(workspaceClose.hasUnsentRevisionReplies([{ ...revision, adminReply: 'Cập nhật từ phiên khác' }], {}), false);
});
