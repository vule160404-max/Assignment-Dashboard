export function getOrderWorkspaceCloseDecision(input: {
  dirty: boolean;
  busy: boolean;
  previewOpen: boolean;
}): 'blocked' | 'confirm' | 'close' {
  if (input.busy || input.previewOpen) return 'blocked';
  return input.dirty ? 'confirm' : 'close';
}

export function hasUnsentRevisionReplies(
  revisions: readonly { id: string; adminReply?: string }[],
  drafts: Readonly<Partial<Record<string, string>>>,
): boolean {
  return revisions.some(({ id, adminReply }) => {
    const draft = drafts[id];
    return draft !== undefined && draft.trim() !== (adminReply ?? '').trim();
  });
}
