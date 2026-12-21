// Reject changes to protected literals in order, including additions. This is not a semantic proof.
const evidencePatterns = [
  /[+–−-]?\d+(?:[.,]\d+)*(?:\s*%|\s*percent\b|\s*phần trăm)?/giu,
  /\([^()\n]*\b(?:19|20)\d{2}[a-z]?\b[^()\n]*\)|\[[^\]\n]+\]|https?:\/\/\S+/giu,
  /\p{Lu}[\p{L}’'-]+(?:\s+(?:(?:and|&|và)\s+\p{Lu}[\p{L}’'-]+|et al\.|và cộng sự))?\s*\((?:19|20)\d{2}[a-z]?\)/gu,
  /\b(?:not|no|never|without|may|might|could|unlikely|likely|possibly|perhaps|cannot|only|limited|suggests?|appears?|potentially|associated|correlated|causes?|proves?|always|significant(?:ly)?|insufficient|uncertain|tentative|approximately|at least|at most|[a-z]+n['’]t)\b|không|chưa|có thể|chỉ|dường như|gợi ý|hạn chế|tương quan|gây ra|chứng minh|ít nhất|tối đa|xấp xỉ/giu,
  /[<>≤≥=]|\b(?:B|Beta|N|SD)\b|β|\bR²/gu,
];

export function preservesVoiceEvidence(original: string, revision: string): boolean {
  return evidencePatterns.every(pattern => {
    const before = original.match(pattern) ?? [];
    const after = revision.match(pattern) ?? [];
    return before.length === after.length && before.every((value, i) => value === after[i]);
  });
}
