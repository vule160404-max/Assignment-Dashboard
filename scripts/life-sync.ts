import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Life } from "../server/life.js";
import { pathToFileURL } from "node:url";
export async function mirror(dir: string, send: (a: any[]) => Promise<Life>) {
  fs.mkdirSync(dir, { recursive: true });
  if (fs.lstatSync(dir).isSymbolicLink()) throw Error();
  const changes = [],
    reads = new Map<string, string>();
  for (const name of fs.readdirSync(dir)) {
    const m = /^life-([a-z0-9-]{6,50})\.md$/.exec(name);
    if (!m) continue;
    const p = path.join(dir, name);
    if (!fs.lstatSync(p).isFile()) throw Error();
    const raw = fs.readFileSync(p, "utf8");
    reads.set(p, raw);
    const parts = /^<!-- private v(\d+) -->\r?\n/.exec(raw);
    changes.push({
      id: m[1],
      v: Number(parts?.[1] || 0),
      text: raw.slice(parts?.[0].length || 0),
    });
  }
  const b = await send(changes);
  const file = (id: string) => {
    if (!/^[a-z0-9-]{6,50}$/.test(id)) throw Error();
    return path.join(dir, "life-" + id + ".md");
  };
  const stable = (p: string) =>
    fs.existsSync(p)
      ? fs.lstatSync(p).isFile() && fs.readFileSync(p, "utf8") === reads.get(p)
      : !reads.has(p);
  for (const id of b.deleted) {
    const p = file(id);
    if (reads.has(p) && stable(p)) fs.unlinkSync(p);
  }
  for (const n of Object.values(b.items)) {
    const p = file(n.id),
      s = `<!-- private v${n.v} -->\n${n.text}`;
    if (!stable(p) || reads.get(p) === s) continue;
    const tmp = p + "." + crypto.randomUUID();
    fs.writeFileSync(tmp, s, { flag: "wx", mode: 0o600 });
    if (stable(p)) fs.renameSync(tmp, p);
    else fs.unlinkSync(tmp);
  }
  return b;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const run = async () => {
    const key = process.env.LIFE_SYNC_KEY;
    if (!key) throw Error("Missing key");
    const data = await mirror(
      path.join(os.homedir(), "AssignMart-SecondBrain", "08_Personal"),
      async (changes) => {
        const r = await fetch("https://assignmart.forum/api/assistant/sync", {
          method: "POST",
          redirect: "error",
          headers: {
            authorization: "Bearer " + key,
            "content-type": "application/json",
          },
          body: JSON.stringify({ changes }),
        });
        if (!r.ok) throw Error(String(r.status));
        return r.json();
      },
    );
    if (process.argv.includes("--export"))
      fs.writeFileSync(
        path.join(os.homedir(), "life-" + Date.now() + ".json"),
        JSON.stringify(data),
        { mode: 0o600, flag: "wx" },
      );
  };
  do {
    await run().catch(() => {
      console.error("Sync failed");
      process.exitCode = 1;
    });
    if (!process.argv.includes("--watch")) break;
    await new Promise((r) => setTimeout(r, 60000));
  } while (true);
}
