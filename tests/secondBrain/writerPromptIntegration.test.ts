import test from "node:test";
import assert from "node:assert/strict";
import { buildSecondBrainIndex } from "../../src/lib/secondBrain/markdownVaultParser.ts";
import {
  ACADEMIC_FORMAT_PRESETS,
  type WriterSession,
} from "../../src/components/admin/writer/types.ts";
import { buildSkillsAndContextSystemPrompt } from "../../src/lib/aiWriterClient.ts";

const TEST_VAULT = buildSecondBrainIndex(
  [
    {
      relativePath: "02_Theories_Frameworks/UTAUT2.md",
      content: `---
id: fw-utaut2
title: Mô hình UTAUT2 trong thương mại điện tử
category: framework
keywords: [chấp nhận công nghệ, ví điện tử, fintech, ý định sử dụng]
citation_keys:
  - "Venkatesh, V., Thong, J. Y., & Xu, X. (2012). Consumer acceptance and use of information technology: Extending the unified theory of acceptance and use of technology. MIS Quarterly, 36(1), 157-178."
---
## Các biến độc lập UTAUT2
Kỳ vọng hiệu quả, Kỳ vọng nỗ lực, Ảnh hưởng xã hội, Điều kiện thuận lợi, Động lực hưởng thụ, Giá trị chi phí, Thói quen.`,
    },
    {
      relativePath: "03_Research_Methods/SPSS_Regression.md",
      content: `---
id: method-spss-reg
title: Quy trình chạy Hồi quy bội và kiểm định VIF trên SPSS
category: method
keywords: [phương pháp nghiên cứu, định lượng, hồi quy tuyến tính, đa cộng tuyến VIF, cỡ mẫu]
---
## Kiểm định đa cộng tuyến và R bình phương hiệu chỉnh
Kiểm tra hệ số phóng đại phương sai VIF < 2 (hoặc < 10) và Durbin-Watson từ 1.5 đến 2.5.`,
    },
  ],
  "TestVault",
);

function makeMockSession(): WriterSession {
  return {
    id: "sess_1",
    title: "Đề tài Ví điện tử",
    linkedOrderCode: "",
    subject: "Thương mại điện tử",
    topic:
      "Các yếu tố ảnh hưởng đến ý định sử dụng ví điện tử của sinh viên theo UTAUT2",
    documentType: "vn_research",
    targetWordCount: 4000,
    citationStyle: "APA",
    writingLanguage: "Vietnamese",
    academicTone: "Chuẩn NCKH",
    instructions:
      "Nghiên cứu định lượng khảo sát sinh viên và chạy hồi quy SPSS.",
    rubricNotes: "",
    format: { ...ACADEMIC_FORMAT_PRESETS.APA7.config, runningHeader: "" },
    outline: [],
    contextFiles: [],
    activeSectionId: "",
    viewMode: "sections",
    secondBrain: { enabled: true, pinnedNoteIds: [], mutedNoteIds: [] },
    historyStack: [],
    historyIndex: -1,
    updatedAt: new Date().toISOString(),
  };
}

test("switches retrieved Obsidian chunks dynamically per outline section role and enforces maxCharsBudget", () => {
  const session = makeMockSession();

  const litPrompt = buildSkillsAndContextSystemPrompt(
    session,
    [],
    "body",
    "2. Cơ sở lý thuyết và Mô hình nghiên cứu UTAUT2",
    TEST_VAULT,
  );
  assert.ok(litPrompt.includes("Các biến độc lập UTAUT2"));
  assert.ok(litPrompt.includes("Venkatesh, V., Thong, J. Y., & Xu, X. (2012)"));

  const methodPrompt = buildSkillsAndContextSystemPrompt(
    session,
    [],
    "body",
    "3. Phương pháp nghiên cứu định lượng, cỡ mẫu và mô hình hồi quy SPSS",
    TEST_VAULT,
  );
  assert.ok(methodPrompt.includes("Kiểm định đa cộng tuyến"));

  const disabledSession: WriterSession = {
    ...session,
    secondBrain: { enabled: false, pinnedNoteIds: [], mutedNoteIds: [] },
  };
  const disabledPrompt = buildSkillsAndContextSystemPrompt(
    disabledSession,
    [],
    "outline",
    undefined,
    TEST_VAULT,
  );
  assert.equal(disabledPrompt.includes("SECOND BRAIN KNOWLEDGE"), false);
});
import { prepareWriterPrompt } from "../../src/lib/aiWriterClient";
import { auth } from "../../src/lib/firebase";
test("writer never requests assistant context, honors disable and omits legacy skill dump", async () => {
  const session = makeMockSession();
  const old = globalThis.fetch;
  const prev = Object.getOwnPropertyDescriptor(auth, "currentUser");
  let calls = 0;
  Object.defineProperty(auth, "currentUser", {
    configurable: true,
    value: { getIdToken: async () => "demo" },
  });
  try {
    globalThis.fetch = async (input, init) => {
      calls++;
      assert.match(String(input), /assistant\/assistant/);
      const { text } = JSON.parse(String(init?.body));
      assert.match(text, /SPSS/);
      return Response.json({
        personal: true,
        index: TEST_VAULT,
        exclude: [],
        notes: [
          {
            title: "Private",
            path: "x",
            id: "x",
            text: "simulation-rule-" + calls,
          },
        ],
      });
    };
    const skills = [
      { content: "obsolete-library-directive", enabled: true },
    ] as any;
    const first = await prepareWriterPrompt(session, skills, "outline");
    assert.doesNotMatch(first, /simulation-rule-1/);
    assert.doesNotMatch(first, /obsolete-library-directive/);
    const next = await prepareWriterPrompt(session, skills, "body", "Methods");
    assert.doesNotMatch(next, /simulation-rule-2/);
    assert.doesNotMatch(next, /simulation-rule-1/);
    session.secondBrain!.enabled = false;
    assert.doesNotMatch(
      await prepareWriterPrompt(session, skills, "body"),
      /simulation-rule/,
    );
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = old;
    if (prev) Object.defineProperty(auth, "currentUser", prev);
    else Reflect.deleteProperty(auth, "currentUser");
  }
});
