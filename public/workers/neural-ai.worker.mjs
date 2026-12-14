/**
 * Dedicated Web Worker for Turnitin-Exact v4.0 Neural AI Detection (AIW-2 + AIR-1).
 * Runs all ONNX Runtime WebAssembly downloads, compilations, and Transformer forward
 * passes 100% off the main UI thread so 10,000–30,000 word scans stay 60fps smooth!
 */

const NEURAL_AI_MODEL_ID = "onnx-community/tmr-ai-text-detector-ONNX";
const SECONDARY_NEURAL_AI_MODEL_ID =
  "onnx-community/e5-small-lora-ai-generated-detector-ONNX";
const TRANSFORMERS_CDN_URL =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/transformers.min.js";
const TRANSFORMERS_CDN_FALLBACK_URL =
  "https://unpkg.com/@huggingface/transformers@3.5.1/dist/transformers.min.js";

let cachedPrimaryPromise = null;
let cachedSecondaryPromise = null;
let cachedModPromise = null;

async function loadTransformersMod() {
  if (cachedModPromise) return cachedModPromise;
  cachedModPromise = (async () => {
    let mod;
    try {
      mod = await import(TRANSFORMERS_CDN_URL);
    } catch {
      mod = await import(TRANSFORMERS_CDN_FALLBACK_URL);
    }
    if (mod && mod.env) {
      mod.env.allowLocalModels = false;
      mod.env.useBrowserCache = true;
    }
    return mod;
  })();
  return cachedModPromise;
}

async function getPrimaryPipe(onProgress) {
  if (cachedPrimaryPromise) return cachedPrimaryPromise;
  cachedPrimaryPromise = (async () => {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        onProgress?.(
          attempt === 1
            ? "Đang khởi tạo mô hình Neural AIW-2 (TMR-RoBERTa ONNX)..."
            : "Đang thử tải lại mô hình Neural AIW-2..."
        );
        const mod = await loadTransformersMod();
        const pipe = await mod.pipeline("text-classification", NEURAL_AI_MODEL_ID, {
          dtype: "q8",
          progress_callback: (ev) => {
            if (!onProgress) return;
            if (ev?.status === "progress" && typeof ev.progress === "number") {
              const pct = Math.max(1, Math.min(99, Math.round(ev.progress)));
              onProgress(`Đang tải mô hình Neural AIW-2 vào bộ nhớ nền (${pct}%)...`);
            } else if (ev?.status === "ready") {
              onProgress("Mô hình Neural AIW-2 (TMR-RoBERTa) đã sẵn sàng.");
            }
          },
        });
        return pipe;
      } catch {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }
    cachedPrimaryPromise = null;
    return null;
  })();
  return cachedPrimaryPromise;
}

async function getSecondaryPipe() {
  if (cachedSecondaryPromise) return cachedSecondaryPromise;
  cachedSecondaryPromise = (async () => {
    try {
      const mod = await loadTransformersMod();
      return await mod.pipeline("text-classification", SECONDARY_NEURAL_AI_MODEL_ID, {
        dtype: "q8",
      });
    } catch {
      cachedSecondaryPromise = null;
      return null;
    }
  })();
  return cachedSecondaryPromise;
}

function truncateWindow(text, maxWords = 200, maxChars = 1250) {
  // Always collapse newlines to single spaces to avoid TMR-RoBERTa's `\n\n` RAID artifact
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  let sliced = words.length <= maxWords ? words.join(" ") : words.slice(0, maxWords).join(" ");
  if (sliced.length > maxChars) {
    const cut = sliced.slice(0, maxChars);
    const lastSpace = cut.lastIndexOf(" ");
    sliced = lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut;
  }
  return sliced.trim();
}

function extractAiProb(output) {
  if (!output) return null;
  const items = Array.isArray(output) ? output : [output];
  let aiScore = null;
  let humanScore = null;
  for (const item of items) {
    const lbl = String(item?.label ?? "").trim().toLowerCase();
    const score = typeof item?.score === "number" && Number.isFinite(item.score) ? item.score : null;
    if (score === null) continue;
    if (
      lbl === "ai" ||
      lbl === "fake" ||
      lbl === "generated" ||
      lbl === "machine" ||
      lbl === "chatgpt" ||
      lbl === "llm" ||
      lbl === "label_1" ||
      lbl === "1"
    ) {
      aiScore = score;
    } else if (
      lbl === "human" ||
      lbl === "real" ||
      lbl === "original" ||
      lbl === "label_0" ||
      lbl === "0"
    ) {
      humanScore = score;
    }
  }
  if (aiScore !== null && humanScore !== null) {
    const sum = aiScore + humanScore;
    return sum > 0 ? Math.max(0, Math.min(1, aiScore / sum)) : Math.max(0, Math.min(1, aiScore));
  }
  if (aiScore !== null) return Math.max(0, Math.min(1, aiScore));
  if (humanScore !== null) return Math.max(0, Math.min(1, 1 - humanScore));
  return null;
}

function fuseDual(primaryProb, secondaryProb) {
  if (primaryProb === null && secondaryProb === null) return null;
  if (primaryProb === null) {
    return secondaryProb >= 0.78 ? secondaryProb : Math.max(0, (secondaryProb - 0.55) * 1.1);
  }
  if (secondaryProb === null) return primaryProb;
  if (primaryProb <= 0.18) return primaryProb;
  if (primaryProb >= 0.82) {
    return secondaryProb >= 0.65 ? Math.min(0.99, Math.max(primaryProb, secondaryProb)) : primaryProb;
  }
  if (primaryProb >= 0.58) {
    if (secondaryProb >= 0.62) {
      return Math.min(0.96, Math.max(primaryProb, 0.55 * primaryProb + 0.45 * secondaryProb));
    }
    if (secondaryProb < 0.35) {
      return Math.round((0.62 * primaryProb + 0.38 * secondaryProb) * 10000) / 10000;
    }
    return primaryProb;
  }
  if (secondaryProb >= 0.74) {
    return Math.min(0.92, Math.round((0.45 * primaryProb + 0.55 * secondaryProb) * 10000) / 10000);
  }
  return primaryProb;
}

function buildInterleavedOrder(length) {
  const order = [];
  for (let i = 0; i < length; i += 2) order.push(i);
  for (let i = 1; i < length; i += 2) order.push(i);
  return order;
}

async function runPipe(pipe, texts, indices, deadlineMs, progressLabel, onProgress) {
  const probs = new Array(texts.length).fill(null);
  let anyScored = false;
  for (let step = 0; step < indices.length; step += 1) {
    if (deadlineMs && Date.now() >= deadlineMs && anyScored) break;
    const i = indices[step];
    const snippet = truncateWindow(texts[i], 240, 1450);
    if (snippet.split(/\s+/).length < 12) continue;
    if (onProgress && (step === 0 || step % 3 === 0)) {
      onProgress(`${progressLabel} (${step + 1}/${indices.length} cửa sổ)...`);
    }
    try {
      const raw = await pipe(snippet, { top_k: 2, truncation: true, max_length: 512 });
      const item = Array.isArray(raw) && Array.isArray(raw[0]) ? raw[0] : raw;
      const p = extractAiProb(item);
      probs[i] = p;
      if (p !== null) anyScored = true;
    } catch {
      try {
        const shorter = truncateWindow(snippet, 160, 950);
        const raw2 = await pipe(shorter, { top_k: 2, truncation: true, max_length: 512 });
        const item2 = Array.isArray(raw2) && Array.isArray(raw2[0]) ? raw2[0] : raw2;
        const p2 = extractAiProb(item2);
        probs[i] = p2;
        if (p2 !== null) anyScored = true;
      } catch {
        probs[i] = null;
      }
    }
  }
  return { probs, anyScored };
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === "prewarm") {
    const p = await getPrimaryPipe();
    if (p) void getSecondaryPipe();
    return;
  }

  if (msg.type === "score") {
    const { requestId, texts = [], inferBudgetMs = 90000 } = msg;
    const postProgress = (message) => {
      self.postMessage({ type: "progress", requestId, message });
    };

    try {
      const primaryPipe = await getPrimaryPipe(postProgress);
      if (!primaryPipe) {
        self.postMessage({
          type: "result",
          requestId,
          result: {
            probs: new Array(texts.length).fill(null),
            modelId: NEURAL_AI_MODEL_ID,
            usedNeural: false,
          },
        });
        return;
      }

      const deadlineMs = Date.now() + inferBudgetMs;
      const stage1Deadline = Date.now() + Math.max(15000, Math.round(inferBudgetMs * 0.68));
      const order = buildInterleavedOrder(texts.length);

      const pRes = await runPipe(
        primaryPipe,
        texts,
        order,
        stage1Deadline,
        "Đang chấm tầng 1 AIW-2 (TMR-RoBERTa)",
        postProgress
      );

      const stage2Indices = order.filter((idx) => {
        const p = pRes.probs[idx];
        return p === null || p >= 0.28;
      });

      let secondaryProbs = new Array(texts.length).fill(null);
      let anySecondary = false;
      let usedSecondaryModel = false;

      if (stage2Indices.length > 0 && Date.now() < deadlineMs - 2500) {
        const secondaryPipe = await Promise.race([
          getSecondaryPipe(),
          new Promise((r) => setTimeout(() => r(null), 18000)),
        ]);
        if (secondaryPipe) {
          usedSecondaryModel = true;
          const sRes = await runPipe(
            secondaryPipe,
            texts,
            stage2Indices,
            deadlineMs,
            "Đang xác minh tầng 2 AIR-1 (E5-Small Paraphrase)",
            postProgress
          );
          secondaryProbs = sRes.probs;
          anySecondary = sRes.anyScored;
        }
      }

      const fusedProbs = texts.map((_, i) => fuseDual(pRes.probs[i], secondaryProbs[i]));
      self.postMessage({
        type: "result",
        requestId,
        result: {
          probs: fusedProbs,
          primaryProbs: pRes.probs,
          secondaryProbs,
          modelId: usedSecondaryModel
            ? `${NEURAL_AI_MODEL_ID}+${SECONDARY_NEURAL_AI_MODEL_ID}`
            : NEURAL_AI_MODEL_ID,
          usedNeural: pRes.anyScored || anySecondary,
        },
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
};
