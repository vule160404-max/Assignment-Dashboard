import { method } from "./dispatchRoom/officeBrain";
import type { SecondBrainIndexSnapshot as Index } from "./secondBrain/types";
export type Personal = {
  personal?: boolean;
  index: Index;
  exclude: string[];
  overrides?: { path: string; title: string; text: string }[];
  notes: { title: string; text: string; id: string; path: string }[];
};
export function assemble(
  index: Index,
  remote: Personal | undefined,
  query: string,
  outline: boolean,
  muted: string[],
  cue = "",
) {
  const source =
    remote?.personal === false
      ? {
          ...index,
          notes: [
            ...new Map(
              [...remote.index.notes, ...index.notes].map((n) => [
                n.vaultPath,
                n,
              ]),
            ).values(),
          ],
        }
      : remote?.index || index;
  const skips = new Set(
    source.notes.filter((n) => muted.includes(n.id)).map((n) => n.vaultPath),
  );
  const notes = source.notes.filter(
    (n) => !skips.has(n.vaultPath) && !remote?.exclude.includes(n.vaultPath),
  );
  const roles = outline
    ? [
        "chief_dispatcher-intake",
        "outline_architect-work",
        "rubric_auditor-check",
      ]
    : ["academic_writer-work", "integrity_humanizer-check"];
  if (/spss|thống kê|dữ liệu|hồi quy|survey|data analysis/i.test(query))
    roles.unshift("data_specialist-work");
  if (/citation|nguồn|reference|trích dẫn/i.test(query))
    roles.unshift("source_hunter-work");
  if (/slide|trình chiếu/i.test(query)) roles.unshift("slide_architect-work");
  if (/format|định dạng/i.test(query)) roles.unshift("word_formatter-work");
  if (/tổng quan|literature/i.test(query))
    roles.unshift("knowledge_curator-work");
  const parts = (remote?.notes || [])
    .filter((n) => !skips.has(n.path))
    .map((n) => ({ title: n.title, text: n.text }));
  const [title, ...guidance] = cue.split(/\r?\n/);
  const selected = method(source, {
    title: title || query,
    guidanceNotes: guidance.join(" "),
  });
  if (selected.key) roles.unshift(selected.key);
  for (const role of roles.slice(0, 5)) {
    const path = "07_AssignMart_Office/" + role + ".md";
    if (skips.has(path) || remote?.notes.some((n) => n.path === path)) continue;
    const override = remote?.overrides?.find((n) => n.path === path);
    if (override) {
      parts.push({ title: override.title, text: override.text });
      continue;
    }
    const n = notes.find(
      (x) =>
        x.status === "active" &&
        x.vaultPath === `07_AssignMart_Office/${role}.md`,
    );
    if (n)
      parts.push({
        title: n.title,
        text: n.chunks
          .map((c) => c.content)
          .join(" ")
          .slice(0, 420),
      });
  }
  return { index: { ...source, notes }, parts };
}
