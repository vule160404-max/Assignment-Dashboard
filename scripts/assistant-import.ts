import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { buildSecondBrainIndex } from "../src/lib/secondBrain/markdownVaultParser.js";
import { readMemory, saveMemory } from "../server/assistantStore.js";
import { cards } from "../server/assistant.js";
const root = resolve(
  process.argv[2] || join(homedir(), "AssignMart-SecondBrain"),
);
const files = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((p) => p.endsWith(".md"))
  .map((relativePath) => ({
    relativePath,
    content: readFileSync(join(root, relativePath), "utf8"),
  }));
const index = buildSecondBrainIndex(files, "AssignMart-SecondBrain");
if (!index.noteCount) throw Error("Kho trống");
console.log({
  files: files.length,
  active: index.noteCount,
  staff: cards(index).filter((n) => n.path.startsWith("07_AssignMart_Office/"))
    .length,
});
if (process.argv.includes("--apply")) {
  const state = await readMemory();
  if (state.db.vault && !process.argv.includes("--replace"))
    throw Error("Kho riêng đã có bản nhập. Dùng --replace để cập nhật.");
  await saveMemory({ ...state.db, vault: index }, state.version);
  const verified = await readMemory();
  if (JSON.stringify(index) !== JSON.stringify(verified.db.vault))
    throw Error("Verification failed");
  console.log("Verified saved snapshot");
}
