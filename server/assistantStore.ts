import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSharedR2Client, streamToBuffer } from "./serverAuthAndStorage.js";
import { empty, type Memory } from "./assistant.js";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
const Key = "assistant/private/v1.json";
const file = () =>
  path.join(os.homedir(), ".assignmart-private", "assistant.json");
export async function readMemory(): Promise<{ db: Memory; version?: string }> {
  const r = getSharedR2Client();
  if (!r && (process.env.VERCEL || process.env.NODE_ENV === "production"))
    throw Error("R2 required");
  try {
    if (!r) {
      const raw = await fs.readFile(file(), "utf8");
      return JSON.parse(raw);
    }
    const out = await r.client.send(
      new GetObjectCommand({ Bucket: r.config.bucket, Key }),
    );
    if (!out.ETag) throw Error("Missing ETag");
    return {
      db: JSON.parse((await streamToBuffer(out.Body)).toString()),
      version: out.ETag,
    };
  } catch (e: any) {
    if (e.code === "ENOENT" || e.name === "NoSuchKey") return { db: empty() };
    throw e;
  }
}
export async function saveMemory(db: Memory, version?: string) {
  const r = getSharedR2Client();
  const Body = JSON.stringify(db);
  if (Buffer.byteLength(Body) > 10000000) throw Error("Quota");
  if (r) {
    await r.client.send(
      new PutObjectCommand({
        Bucket: r.config.bucket,
        Key,
        Body,
        ContentType: "application/json",
        ...(version ? { IfMatch: version } : { IfNoneMatch: "*" }),
      }),
    );
    return;
  }
  if (process.env.VERCEL || process.env.NODE_ENV === "production")
    throw Error("R2 required");
  await fs.mkdir(path.dirname(file()), { recursive: true, mode: 0o700 });
  const lock = await fs.open(file() + ".lock", "wx");
  try {
    if ((await readMemory()).version !== version) throw Error("Conflict");
    const tmp = file() + "." + randomUUID();
    await fs.writeFile(tmp, JSON.stringify({ db, version: randomUUID() }), {
      mode: 0o600,
    });
    await fs.rename(tmp, file());
  } finally {
    await lock.close();
    await fs.unlink(file() + ".lock");
  }
}
