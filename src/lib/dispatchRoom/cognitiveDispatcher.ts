import type { CitationStyle } from '../../types/domain';
import type { SecondBrainIndexSnapshot } from '../secondBrain/types';
import type { UploadedDispatchInputFile } from './chiefDispatcher';
import type {
  BlueprintDataModelPlan,
  BlueprintSectionSpec,
  BriefConstraints,
  DispatchAgentRole,
  MissionBlueprint,
  RoleTaskTicket,
} from './types';

const GENERIC_COMMAND_RE =
  /^(?:hãy\s+)?(?:làm|viết|soạn|xử\s+l[ýí]|hoàn\s+thành|thực\s+hiện|giải|do|complete|write|finish|solve)\s+(?:giúp\s+(?:tôi|anh|em|mình)\s+)?(?:bài\s+)?(?:assignment|tiểu\s+luận|luận\s+văn|báo\s+cáo|bài\s+tập|đề|essay|report|paper|this(?:\s+assignment|\s+report|\s+paper)?)?(?:\s+(?:này|này\s+giúp\s+(?:tôi|anh|em|mình)|giúp\s+(?:tôi|anh|em|mình)|đi|nhé|nha|cho\s+(?:tôi|anh|em|mình)))*[.!?]*$/i;

export function isGenericCommandPrompt(prompt: string): boolean {
  const clean = (prompt || '').trim();
  if (clean.length < 6) return true;
  if (GENERIC_COMMAND_RE.test(clean)) return true;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  if (
    wordCount <= 7 &&
    /\b(làm bài|assignment này|bài này|đề này|this assignment|write this)\b/i.test(
      clean
    )
  ) {
    return true;
  }
  return false;
}

function parseWordCountFromBrief(text: string): number {
  const normalized = text.replace(/(\d)[.,](\d{3})\b/g, '$1$2');
  const m =
    normalized.match(/(?<![\d.])(\d{3,5})\s*-?\s*(?:words?|từ|chữ)(?![\p{L}])/iu) ||
    normalized.match(/(?:word\s*(?:limit|count)|số\s*từ)\s*[:=]?\s*(\d{3,5})(?!\d)/iu);
  if (m) {
    const val = Number.parseInt(m[1], 10);
    if (Number.isFinite(val) && val >= 400 && val <= 60000) return val;
  }
  return 2000;
}

function detectLanguageFromBrief(
  prompt: string,
  briefText: string
): 'English' | 'Vietnamese' | 'Bilingual' {
  if (/\b(song\s+ngữ|bilingual)\b/i.test(prompt)) return 'Bilingual';
  if (/\b(tiếng\s+anh|in\s+english|english\s+report|english\s+essay)\b/i.test(prompt)) {
    return 'English';
  }
  if (/\b(tiếng\s+việt|in\s+vietnamese)\b/i.test(prompt)) return 'Vietnamese';

  const sample = briefText.trim() || prompt;
  const enMarkers = (
    sample.match(
      /\b(assessment|research\s+report|methodology|introduction|literature\s+review|marks|word\s+limit|references|hypotheses|table|figure|appendix|question|examination)\b/gi
    ) || []
  ).length;
  const viMarkers = (
    sample.match(
      /\b(tiểu\s+luận|khóa\s+luận|luận\s+văn|chương|mở\s+đầu|kết\s+luận|tài\s+liệu\s+tham\s+khảo|phương\s+pháp\s+nghiên\s+cứu|khảo\s+sát|giả\s+thuyết)\b/gi
    ) || []
  ).length;
  if (enMarkers >= 4 && enMarkers > viMarkers * 2) return 'English';
  return 'Vietnamese';
}

function detectCitationStyle(text: string): CitationStyle {
  if (/\bharvard\b/i.test(text)) return 'Harvard';
  if (/\bieee\b/i.test(text)) return 'IEEE';
  if (/\bmla\b/i.test(text)) return 'MLA';
  return 'APA';
}

function extractBriefConstraints(
  combinedText: string,
  hasPrimaryData: boolean
): BriefConstraints {
  const forbidStatisticalTableScreenshots =
    /(?:do\s+not\s+insert\s+screenshots|screenshots?\s+from\s+(?:stata|spss|r|excel|python)|copied\s+as\s+images\s+or\s+screenshots|construct\s+(?:all\s+)?(?:estimation\s+)?(?:results?\s+)?(?:in\s+)?tables?\s+yourself|không\s+(?:dán|chèn)\s+ảnh\s+chụp\s+(?:màn\s+hình\s+)?spss)/i.test(
      combinedText
    );
  const requireEditableMarkdownTables =
    forbidStatisticalTableScreenshots ||
    /(?:properly\s+formatted\s+table|variable\s+description\s+table|summary\s+statistics|report\s+all\s+estimation\s+results\s+in\s+tables)/i.test(
      combinedText
    );
  const requireQuestionnaireAppendix =
    hasPrimaryData &&
    /(?:attach\s+the\s+survey\s+instrument|questionnaire\s+in\s+the\s+appendix|phụ\s+lục.*bảng\s+hỏi|bảng\s+câu\s+hỏi.*phụ\s+lục)/i.test(
      combinedText
    );
  let requiredVisualizationsCount = 0;
  if (/(?:at\s+least\s+(?:two|2)\s+(?:meaningful\s+)?visualizations?|ít\s+nhất\s+2\s+biểu\s+đồ)/i.test(combinedText)) {
    requiredVisualizationsCount = 2;
  } else if (/(?:at\s+least\s+(?:three|3)\s+(?:meaningful\s+)?visualizations?|ít\s+nhất\s+3\s+biểu\s+đồ)/i.test(combinedText)) {
    requiredVisualizationsCount = 3;
  } else if (/(?:histogram|scatter\s+plot|bar\s+chart|visualizations?|biểu\s+đồ)/i.test(combinedText)) {
    requiredVisualizationsCount = 2;
  }

  const requireReadableVariableNames =
    /(?:readable\s+variable\s+names|rather\s+than\s+["“']?[a-z0-9_]+["”']?)/i.test(
      combinedText
    );

  const explicitlyWantsKpi =
    /\b(kpi\s+matrix|action\s+plan\s+table|smart\s+kpi|bảng\s+kpi|kế\s+hoạch\s+hành\s+động\s+90\s+ngày)\b/i.test(
      combinedText
    );

  const specialRules: string[] = [];
  if (forbidStatisticalTableScreenshots) {
    specialRules.push(
      'STRICT: Do NOT insert screenshots from SPSS/Stata/R/Excel/Python. Present ALL descriptive and regression results as clean editable Markdown tables constructed by hand.'
    );
  }
  if (requiredVisualizationsCount > 0) {
    specialRules.push(
      `STRICT: Embed at least ${requiredVisualizationsCount} real generated PNG visualization charts using exact [FIGURE: IMG_X] tags (e.g. Histogram + Group Comparison Bar Chart + Regression Beta Chart) and explain the concrete numerical patterns shown.`
    );
  }
  if (requireQuestionnaireAppendix) {
    specialRules.push(
      'STRICT: Attach Appendix A: Survey Instrument (Questionnaire) containing all demographic items and Likert scale items actually used in the survey.'
    );
  }
  if (requireReadableVariableNames) {
    specialRules.push(
      'STRICT: Use full human-readable variable names in every table and sentence (e.g., "Online Review Credibility", "Purchase Intention") instead of raw variable codes.'
    );
  }
  specialRules.push(
    'ZERO-PLACEHOLDER RULE: NEVER write "To calculate", "Not estimated", "Not available", "dataset was not supplied", or unrendered [FIGURE: ...] placeholders. Every single statistic must come from the real Data Lab dataset.'
  );

  return {
    forbidStatisticalTableScreenshots,
    requireEditableMarkdownTables,
    requiredVisualizationsCount,
    requireQuestionnaireAppendix,
    forbidUnsolicitedTemplates: !explicitlyWantsKpi,
    requireReadableVariableNames,
    specialRules,
  };
}

function buildDefaultPurchasingDataModel(
  lang: 'English' | 'Vietnamese' | 'Bilingual',
  sampleSize = 250
): BlueprintDataModelPlan {
  if (lang === 'English') {
    return {
      title:
        'Determinants of Online Purchase Intention on E-Commerce Platforms Among Vietnamese University Students',
      sampleSize,
      likertScale: 5,
      targetAdjRSquare: 0.64,
      demographics: [
        { code: 'Gender', label: 'Gender', options: ['Male', 'Female'] },
        {
          code: 'YearOfStudy',
          label: 'Academic Year',
          options: ['Year 1', 'Year 2', 'Year 3', 'Year 4'],
        },
        {
          code: 'MonthlySpend',
          label: 'Monthly Online Shopping Spend',
          options: ['Under 1M VND', '1M-3M VND', '3M-5M VND', 'Above 5M VND'],
        },
      ],
      constructs: [
        {
          code: 'ORC',
          name: 'Online Review Credibility',
          role: 'independent',
          expectedSign: '+',
          targetBeta: 0.34,
          targetSupported: true,
          items: [
            'Online customer reviews on e-commerce platforms are generally truthful and reliable.',
            'Verified buyer photos and detailed comments help me assess real product quality.',
            'Star ratings accurately reflect the consensus experience of previous buyers.',
            'I trust product reviews that discuss both strengths and drawbacks.',
          ],
        },
        {
          code: 'ORV',
          name: 'Online Review Volume',
          role: 'independent',
          expectedSign: '+',
          targetBeta: 0.24,
          targetSupported: true,
          items: [
            'A large number of customer reviews signals that a product is popular and dependable.',
            'I prefer listings with hundreds of completed buyer ratings over items with few reviews.',
            'High review volume reduces my perceived uncertainty before placing an order.',
          ],
        },
        {
          code: 'PRT',
          name: 'Perceived Platform Trust',
          role: 'independent',
          expectedSign: '+',
          targetBeta: 0.29,
          targetSupported: true,
          items: [
            'The e-commerce platform protects buyers through transparent return and refund guarantees.',
            'Seller verification badges strengthen my confidence when ordering online.',
            'I feel secure making electronic payments on major e-commerce platforms.',
          ],
        },
        {
          code: 'PRM',
          name: 'Promotional Discount Appeal',
          role: 'independent',
          expectedSign: '+',
          targetBeta: 0.19,
          targetSupported: true,
          items: [
            'Flash-sale vouchers and free-shipping coupons motivate me to complete purchases sooner.',
            'Discounted prices make online products feel like better value for money.',
            'Seasonal mega-sale campaigns strongly attract my attention to product listings.',
          ],
        },
        {
          code: 'PIN',
          name: 'Online Purchase Intention',
          role: 'dependent',
          items: [
            'I intend to purchase products with strong ratings and verified reviews on e-commerce platforms.',
            'I am very likely to buy online in the near future when seller trust and reviews are high.',
            'I would recommend highly rated e-commerce listings to my peers.',
            'Online shopping on rated platforms is my preferred way to buy consumer goods.',
          ],
        },
      ],
    };
  }

  return {
    title:
      'Các nhân tố ảnh hưởng đến ý định mua sắm trực tuyến trên sàn thương mại điện tử của sinh viên Việt Nam',
    sampleSize,
    likertScale: 5,
    targetAdjRSquare: 0.65,
    demographics: [
      { code: 'GioiTinh', label: 'Giới tính', options: ['Nam', 'Nữ'] },
      {
        code: 'NamHoc',
        label: 'Năm học',
        options: ['Năm 1', 'Năm 2', 'Năm 3', 'Năm 4'],
      },
      {
        code: 'ChiTieu',
        label: 'Chi tiêu mua sắm trực tuyến/tháng',
        options: ['Dưới 1 triệu', '1–3 triệu', '3–5 triệu', 'Trên 5 triệu'],
      },
    ],
    constructs: [
      {
        code: 'ORC',
        name: 'Độ tin cậy của đánh giá trực tuyến',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.34,
        targetSupported: true,
        items: [
          'Các đánh giá từ người mua trước trên sàn TMĐT nhìn chung trung thực và đáng tin cậy.',
          'Hình ảnh thực tế và nhận xét chi tiết giúp tôi đánh giá đúng chất lượng sản phẩm.',
          'Điểm xếp hạng sao phản ánh sát trải nghiệm thực tế của khách hàng.',
        ],
      },
      {
        code: 'ORV',
        name: 'Số lượng đánh giá sản phẩm',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.24,
        targetSupported: true,
        items: [
          'Sản phẩm có nhiều lượt đánh giá cho thấy mức độ phổ biến và uy tín cao.',
          'Tôi ưu tiên chọn sản phẩm có hàng trăm đánh giá thay vì ít đánh giá.',
          'Số lượng nhận xét lớn giúp giảm cảm giác rủi ro khi đặt hàng trực tuyến.',
        ],
      },
      {
        code: 'PRT',
        name: 'Niềm tin vào sàn thương mại điện tử',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.29,
        targetSupported: true,
        items: [
          'Chính sách đổi trả và hoàn tiền minh bạch giúp tôi yên tâm khi mua hàng.',
          'Gian hàng chính hãng (Mall) tạo sự tin tưởng cao hơn cho người mua.',
          'Tôi cảm thấy an toàn khi thanh toán điện tử trên các sàn TMĐT lớn.',
        ],
      },
      {
        code: 'PRM',
        name: 'Mức độ hấp dẫn của khuyến mãi',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.19,
        targetSupported: true,
        items: [
          'Mã giảm giá và miễn phí vận chuyển thúc đẩy tôi chốt đơn nhanh hơn.',
          'Chương trình flash sale giúp tôi cảm nhận giá trị tốt hơn so với chi phí.',
          'Các chiến dịch siêu sale theo tháng thu hút sự quan tâm mạnh mẽ của tôi.',
        ],
      },
      {
        code: 'PIN',
        name: 'Ý định mua hàng trực tuyến',
        role: 'dependent',
        items: [
          'Tôi có ý định mua các sản phẩm có xếp hạng sao và đánh giá tích cực trên sàn TMĐT.',
          'Tôi rất có khả năng tiếp tục mua sắm trực tuyến trong thời gian tới.',
          'Tôi sẵn sàng giới thiệu sản phẩm có đánh giá tốt trên sàn cho bạn bè.',
        ],
      },
    ],
  };
}

function buildDefaultInvestmentDataModel(
  sampleSize = 250
): BlueprintDataModelPlan {
  return {
    title:
      'Determinants of Stock Market Investment Intention Among Young Adults in Hanoi: The Role of Financial Literacy, Risk Tolerance, and Digital Platform Trust',
    sampleSize,
    likertScale: 5,
    targetAdjRSquare: 0.62,
    demographics: [
      { code: 'Gender', label: 'Gender', options: ['Male', 'Female'] },
      {
        code: 'AgeGroup',
        label: 'Age Group',
        options: ['18-22 years', '23-26 years', '27-30 years'],
      },
      {
        code: 'MonthlyIncome',
        label: 'Monthly Income',
        options: ['Under 8M VND', '8M-15M VND', '15M-25M VND', 'Above 25M VND'],
      },
    ],
    constructs: [
      {
        code: 'FLI',
        name: 'Financial Literacy Score',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.36,
        targetSupported: true,
        items: [
          'I understand how compound interest, inflation, and diversification affect long-term investment returns.',
          'I can interpret basic financial indicators such as P/E ratios, EPS, and dividend yield.',
          'I regularly compare risk-adjusted returns before allocating personal savings.',
          'I understand the difference between equities, bonds, and mutual funds.',
        ],
      },
      {
        code: 'RTOL',
        name: 'Risk Tolerance',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.27,
        targetSupported: true,
        items: [
          'I am comfortable accepting short-term market volatility in pursuit of higher long-term returns.',
          'I view temporary stock price declines as normal market fluctuations rather than reasons to panic.',
          'I am willing to allocate a portion of my disposable savings to equity assets.',
        ],
      },
      {
        code: 'DPT',
        name: 'Digital Investment Platform Trust',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.25,
        targetSupported: true,
        items: [
          'Licensed mobile brokerage apps in Vietnam provide reliable transaction security.',
          'Transparent fee schedules and real-time market data strengthen my trust in trading apps.',
          'Easy account verification and regulatory oversight increase my confidence in digital investing.',
        ],
      },
      {
        code: 'HRD',
        name: 'Peer Herding Influence',
        role: 'independent',
        expectedSign: '+',
        targetBeta: 0.14,
        targetSupported: true,
        items: [
          'Investment discussions among friends and online finance communities influence the stocks I monitor.',
          'Seeing peers earn positive returns encourages me to explore stock market participation.',
          'Popular market trends often prompt me to research trending sectors.',
        ],
      },
      {
        code: 'INV',
        name: 'Stock Market Investment Intention',
        role: 'dependent',
        items: [
          'I intend to invest in listed stocks or equity mutual funds within the next six months.',
          'I plan to allocate a regular share of my monthly savings into capital market assets.',
          'I am strongly motivated to actively participate in the Vietnamese stock market.',
          'I would encourage financially prepared peers to consider long-term equity investing.',
        ],
      },
    ],
  };
}

function extractQuestionSectionsFromBrief(
  briefText: string,
  totalWords: number,
  lang: 'English' | 'Vietnamese' | 'Bilingual',
  requireQuestionnaireAppendix: boolean
): BlueprintSectionSpec[] {
  const matches: Array<{ qNum: string; title: string; marks?: number }> = [];
  const qRegex =
    /(?:^|\n)\s*(Q\d+|Question\s+\d+|Part\s+\d+|Task\s+\d+|Phần\s+\d+)[.:]\s*([^\n(]{4,120})(?:\((\d+(?:\.\d+)?)\s*(?:marks?|pts?|điểm|%)\))?/gi;
  let m: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((m = qRegex.exec(briefText)) !== null && matches.length < 10) {
    const key = m[1].toUpperCase().replace(/\s+/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({
      qNum: m[1].trim(),
      title: m[2].trim().replace(/\s+/g, ' '),
      marks: m[3] ? Number.parseFloat(m[3]) : undefined,
    });
  }

  const sections: BlueprintSectionSpec[] = [];
  if (matches.length >= 3) {
    const totalMarks = matches.reduce((s, x) => s + (x.marks || 0), 0);
    matches.forEach((item, idx) => {
      const targetWords =
        totalMarks > 0 && item.marks
          ? Math.round((totalWords * item.marks) / totalMarks)
          : Math.round(totalWords / matches.length);
      sections.push({
        id: `sec_q${idx + 1}`,
        title: `${idx + 1}. ${item.title}`,
        headingLevel: 'h1',
        markWeight: item.marks,
        targetWords,
        mandatoryElements: [
          `Fully answer every bullet point under ${item.qNum}: ${item.title}.`,
        ],
      });
    });
  } else {
    const isEn = lang === 'English';
    const defaults = isEn
      ? [
          { title: '1. Introduction, Research Question, and Literature Review', w: 0.25 },
          { title: '2. Data Collection, Description, and Visualizations', w: 0.2 },
          { title: '3. Research Methodology and Model Specification', w: 0.15 },
          { title: '4. Empirical Results and Discussion', w: 0.25 },
          { title: '5. Policy Implications and Conclusion', w: 0.15 },
        ]
      : [
          { title: '1. Giới thiệu, Câu hỏi nghiên cứu và Tổng quan tài liệu', w: 0.25 },
          { title: '2. Dữ liệu, Thống kê mô tả và Biểu đồ trực quan', w: 0.2 },
          { title: '3. Phương pháp nghiên cứu và Mô hình định lượng', w: 0.15 },
          { title: '4. Kết quả ước lượng và Thảo luận', w: 0.25 },
          { title: '5. Hàm ý quản trị và Kết luận', w: 0.15 },
        ];
    defaults.forEach((d, idx) => {
      sections.push({
        id: `sec_${idx + 1}`,
        title: d.title,
        headingLevel: 'h1',
        targetWords: Math.round(totalWords * d.w),
        mandatoryElements: [`Complete ${d.title} grounded in verified sources and empirical data.`],
      });
    });
  }

  sections.push({
    id: 'sec_references',
    title: lang === 'English' ? 'References' : 'Tài liệu tham khảo',
    headingLevel: 'h1',
    targetWords: 0,
    mandatoryElements: [
      'List all cited scholarly works in consistent APA/Harvard/IEEE format with real DOIs.',
    ],
  });

  if (requireQuestionnaireAppendix) {
    sections.push({
      id: 'sec_appendix_a',
      title:
        lang === 'English'
          ? 'Appendix A: Survey Instrument (Questionnaire)'
          : 'Phụ lục A: Bảng hỏi khảo sát',
      headingLevel: 'h1',
      targetWords: 0,
      mandatoryElements: [
        'Include the complete demographic items and Likert-scale measurement items used to collect the primary dataset.',
      ],
    });
  }

  return sections;
}

export function buildDelegatedTicketsFromBlueprint(
  bp: Omit<MissionBlueprint, 'delegatedTickets'>
): Partial<Record<DispatchAgentRole, RoleTaskTicket>> {
  const isData = bp.dataStrategy !== 'none';
  const tickets: Partial<Record<DispatchAgentRole, RoleTaskTicket>> = {
    chief_dispatcher: {
      role: 'chief_dispatcher',
      objective: `Deconstruct the assignment brief into a strict, zero-ambiguity execution plan for "${bp.academicTitle}".`,
      inputsRequired: ['Assignment brief / PDF', 'User prompt', 'Obsidian Second Brain index'],
      deliverables: ['MissionBlueprint', 'Per-employee RoleTaskTickets', 'Wave execution DAG'],
      acceptanceCriteria: [
        'Real scholarly title derived from the brief (never raw command prompt)',
        'Concrete quantitative data strategy selected when empirical estimation is required',
      ],
      forbiddenPatterns: ['Làm bài assignment này', 'vague unmapped sections'],
    },
    knowledge_curator: {
      role: 'knowledge_curator',
      objective: `Retrieve relevant theoretical frameworks, statistical standards, and writing playbooks from Obsidian for "${bp.narrowedTopic}".`,
      inputsRequired: ['MissionBlueprint', 'Obsidian Vault snapshot'],
      deliverables: ['Scoped Obsidian guidance block', 'Verified vault citations'],
      acceptanceCriteria: [
        bp.briefConstraints.forbidUnsolicitedTemplates
          ? 'Exclude unrelated SMART/KPI exemplar templates not asked for in the brief'
          : 'Retrieve domain-matching frameworks and methods',
      ],
      forbiddenPatterns: ['Citing internal Obsidian filenames or note IDs'],
    },
    source_hunter: {
      role: 'source_hunter',
      objective: `Retrieve 10–15 REAL peer-reviewed journal articles with verified DOIs directly studying: "${bp.narrowedTopic}".`,
      inputsRequired: bp.scholarlySearchQueries,
      deliverables: ['Verified Crossref + OpenAlex + Perplexity bibliographic dossier with abstracts and DOIs'],
      acceptanceCriteria: [
        'At least 8 real peer-reviewed academic references with matching authors, year, journal, and DOI',
        '100% topically relevant to the chosen research question and hypotheses',
      ],
      forbiddenPatterns: ['Invented DOIs', 'Off-topic papers', 'Only citing 3 methodology textbooks'],
    },
    outline_architect: {
      role: 'outline_architect',
      objective: `Map the exact ${bp.exactSections.length} brief sections summing to ${bp.targetWordCount} body words (${bp.writingLanguage}, ${bp.citationStyle}).`,
      inputsRequired: ['MissionBlueprint', 'Data Lab figures & tables', 'Verified Scholarly Sources'],
      deliverables: ['Detailed section-by-section WriterOutlineSection[] with exact word budgets & [FIGURE: IMG_X] placement'],
      acceptanceCriteria: [
        'Every brief question/task mapped 1-to-1 with proportional mark weights',
        'All real chart tags [FIGURE: IMG_1..IMG_K] assigned to the Data/Results sections',
      ],
      forbiddenPatterns: ['Generic template outline ignoring brief questions'],
    },
    academic_writer: {
      role: 'academic_writer',
      objective: `Write the complete ${bp.targetWordCount}-word ${bp.writingLanguage} report "${bp.academicTitle}" using 100% REAL numbers from Data Lab and verified citations from Source Hunter.`,
      inputsRequired: ['Approved Outline', 'Data Lab Markdown Tables + APA Report + Charts', 'Verified Sources'],
      deliverables: [
        'Complete prose for every section',
        'Self-constructed editable Markdown tables (Variable Descriptions, Summary Statistics N/Mean/SD/Min/Max, OLS Regression)',
        'Embedded [FIGURE: IMG_X] chart tags with analytical interpretation',
        ...(bp.briefConstraints.requireQuestionnaireAppendix
          ? ['Appendix A: Survey Instrument (Questionnaire)']
          : []),
      ],
      acceptanceCriteria: [
        `Body word count within ±10% of ${bp.targetWordCount} words`,
        'Zero placeholders ("To calculate", "Not estimated", "Not available")',
        'Every in-text citation matched 1:1 in References',
        bp.briefConstraints.forbidStatisticalTableScreenshots
          ? 'All statistical tables are editable Markdown tables (no SPSS/Stata table screenshots)'
          : 'Tables properly numbered and titled',
      ],
      forbiddenPatterns: [
        'To calculate',
        'Not estimated',
        'Not available',
        'dataset was not supplied',
        'cannot establish',
        'remains unanswered',
        'Làm bài assignment này',
      ],
    },
    rubric_auditor: {
      role: 'rubric_auditor',
      objective:
        'Audit 100% compliance against BriefConstraints, verify real numbers (N, Mean, Beta, R2, p-value), eliminate any placeholders or broken figure tags, and patch defects.',
      inputsRequired: ['Completed Draft', 'MissionBlueprint', 'DataArtifactBundle', 'SourceArtifactBundle'],
      deliverables: ['Audited & patched WriterSession', 'AuditArtifactSummary report'],
      acceptanceCriteria: [
        'ZERO occurrences of "To calculate" / "Not estimated" / "Not available"',
        'Every [FIGURE: IMG_X] resolves to a real generated PNG',
        'References section contains verified scholarly sources matching in-text citations',
      ],
      forbiddenPatterns: ['Passing a draft with unfilled tables or missing appendix'],
    },
    word_formatter: {
      role: 'word_formatter',
      objective: `Export publication-ready .DOCX for "${bp.academicTitle}" with proper running header, numbered tables, embedded PNG visualizations, and clean typography.`,
      inputsRequired: ['Audited WriterSession'],
      deliverables: ['Formatted .DOCX with embedded figures and Table of Contents'],
      acceptanceCriteria: [
        'Running header uses the real academic title (never user command prompt)',
        'All Markdown tables and [FIGURE: IMG_X] charts render cleanly',
      ],
      forbiddenPatterns: ['Running header "Làm bài assignment này"'],
    },
  };

  if (isData) {
    tickets.data_specialist = {
      role: 'data_specialist',
      objective: `Execute real quantitative survey dataset (N = ${bp.dataModelPlan?.sampleSize || 250}, Likert 1-${bp.dataModelPlan?.likertScale || 5}) for "${bp.academicTitle}", run Cronbach/Pearson/OLS, export CSV, editable APA Markdown tables, and >= ${Math.max(2, bp.briefConstraints.requiredVisualizationsCount)} crisp PNG visualization charts.`,
      inputsRequired: ['BlueprintDataModelPlan', 'BriefConstraints'],
      deliverables: [
        'Real N-row CSV dataset synced to Data Lab',
        'Editable Markdown tables (Variable Descriptions, Summary Statistics N/Mean/SD/Min/Max, Correlation, OLS Regression)',
        'High-DPI PNG charts (Histogram + Group Mean Comparison + Regression Beta)',
        'Appendix A: Survey Questionnaire Markdown',
      ],
      acceptanceCriteria: [
        'Cronbach Alpha >= 0.70 across multi-item constructs',
        'Statistically valid OLS regression (R2, Adj. R2, F-stat, p-values, VIF < 5)',
        bp.briefConstraints.forbidStatisticalTableScreenshots
          ? 'Only chart PNGs marked insertIntoPaper=true; statistical tables delivered as editable Markdown'
          : 'All visual assets ready with IMG_1..IMG_K tags',
      ],
      forbiddenPatterns: ['Missing summary min/max', 'Empty chart set'],
    };
  }

  return tickets;
}

function buildDeterministicBlueprint(params: {
  prompt: string;
  uploadedFiles: UploadedDispatchInputFile[];
}): MissionBlueprint {
  const briefText = params.uploadedFiles.map((f) => f.textContent).join('\n\n');
  const combined = `${params.prompt}\n\n${briefText}`;
  const lang = detectLanguageFromBrief(params.prompt, briefText);
  const targetWordCount = parseWordCountFromBrief(combined);
  const citationStyle = detectCitationStyle(combined);

  // Detect whether empirical quantitative analysis is required
  const requiresQuantitative =
    /\b(quantitative|ols|regression|dataset|summary\s+statistics|model\s+estimation|cronbach|spss|khảo\s+sát|hồi\s+quy|định\s+lượng|likert|primary\s+or\s+secondary\s+data)\b/i.test(
      combined
    );
  const hasUploadedCsv = params.uploadedFiles.some((f) => /\.csv$/i.test(f.name));
  const hasQuestionBlock = /(?:^|\n)\s*Câu\s+1[.:]\s+/i.test(combined);
  const explicitGoogleForm = /\b(google\s+form|gg\s+form)\b/i.test(combined);

  // Detect topic area when brief offers Approved Topic Areas (e.g. MNS1052 Area A/B/C/D)
  const hasAreaC = /\b(purchasing\s+behavior|online\s+reviews|purchase\s+intention|e-commerce\s+platforms)\b/i.test(
    combined
  );
  const hasAreaA = /\b(investment\s+decision|financial\s+literacy|stock\s+market)\b/i.test(
    combined
  );

  let dataStrategy: MissionBlueprint['dataStrategy'] = 'none';
  if (hasUploadedCsv) {
    dataStrategy = 'uploaded_csv';
  } else if (explicitGoogleForm && requiresQuantitative) {
    dataStrategy = 'both';
  } else if (explicitGoogleForm || hasQuestionBlock) {
    dataStrategy = 'google_form';
  } else if (requiresQuantitative) {
    dataStrategy = 'primary_survey_spss';
  }

  // Parse explicit sample size if given, else 250 for empirical quantitative reports
  const nMatch =
    combined.match(/\b[nN]\s*=\s*(\d{2,4})\b/) ||
    combined.match(/\b(\d{2,4})\s*(?:consumers?|respondents?|participants?|phiếu|người\s+tham\s+gia)\b/i);
  const sampleSize = nMatch
    ? Math.max(30, Math.min(1000, Number.parseInt(nMatch[1], 10)))
    : 250;

  let chosenTopicArea: string | undefined;
  let academicTitle: string;
  let narrowedTopic: string;
  let researchQuestion: string;
  let hypotheses: string[];
  let dataModelPlan: BlueprintDataModelPlan | undefined;
  let scholarlySearchQueries: string[];

  if (!isGenericCommandPrompt(params.prompt) && params.prompt.trim().length >= 18) {
    academicTitle = params.prompt.trim().slice(0, 140);
    narrowedTopic = academicTitle;
    researchQuestion =
      lang === 'English'
        ? `What are the key empirical determinants influencing ${academicTitle}?`
        : `Những nhân tố nào tác động có ý nghĩa thống kê đến ${academicTitle}?`;
    hypotheses = [
      'H1: Primary explanatory factors exert a statistically significant positive effect on the outcome variable.',
    ];
    if (dataStrategy === 'primary_survey_spss' || dataStrategy === 'both') {
      dataModelPlan = buildDefaultPurchasingDataModel(lang, sampleSize);
      dataModelPlan.title = academicTitle;
    }
    scholarlySearchQueries = [
      academicTitle,
      `${academicTitle} empirical study regression`,
    ];
  } else if (hasAreaC) {
    chosenTopicArea = 'Area C: Purchasing behavior (Primary Likert Survey)';
    dataModelPlan = buildDefaultPurchasingDataModel(lang, sampleSize);
    academicTitle = dataModelPlan.title;
    narrowedTopic =
      'Impact of online consumer reviews, platform trust, and promotional discounts on e-commerce purchase intention among university students in Vietnam';
    researchQuestion =
      'How do online review credibility, review volume, perceived platform trust, and promotional discount appeal affect e-commerce purchase intention among Vietnamese university students?';
    hypotheses = [
      'H1: Online review credibility positively influences e-commerce purchase intention.',
      'H2: Online review volume positively influences e-commerce purchase intention.',
      'H3: Perceived platform trust positively influences e-commerce purchase intention.',
      'H4: Promotional discount appeal positively influences e-commerce purchase intention.',
    ];
    scholarlySearchQueries = [
      'online consumer reviews star ratings purchase intention e-commerce',
      'perceived trust online reviews e-commerce purchase intention university students',
      'flash sale promotions online review volume consumer purchase behavior',
    ];
  } else if (hasAreaA) {
    chosenTopicArea = 'Area A: Investment decision (Primary Likert Survey)';
    dataModelPlan = buildDefaultInvestmentDataModel(sampleSize);
    academicTitle = dataModelPlan.title;
    narrowedTopic =
      'Financial literacy, risk tolerance, digital platform trust, and stock market investment intention among young adults in Vietnam';
    researchQuestion =
      'How do financial literacy, risk tolerance, digital platform trust, and peer herding influence stock market investment intention among young adults in Hanoi?';
    hypotheses = [
      'H1: Higher financial literacy positively increases stock market investment intention.',
      'H2: Greater risk tolerance positively increases stock market investment intention.',
      'H3: Trust in digital investment platforms positively increases stock market investment intention.',
      'H4: Peer herding influence is significantly associated with stock market investment intention.',
    ];
    scholarlySearchQueries = [
      'financial literacy risk tolerance stock market participation young adults',
      'digital investment platforms trust retail investors investment intention',
      'behavioral finance herding overconfidence stock investment intention',
    ];
  } else {
    // Extract a clean headline from the brief's first meaningful course/topic line
    const courseMatch = briefText.match(/Course\s+Title\s*:\s*([^\n]{4,90})/i);
    const firstTopicLine =
      briefText
        .split('\n')
        .map((l) => l.trim())
        .find(
          (l) =>
            l.length >= 16 &&
            l.length <= 120 &&
            !/^(EXAMINATION|Program|Course Code|Level|Time allowed|Due date|Instructions|Page \d)/i.test(
              l
            )
        ) || 'Empirical Academic Research Report';
    academicTitle = courseMatch
      ? `${courseMatch[1].trim()}: Empirical Research Report`
      : firstTopicLine;
    narrowedTopic = academicTitle;
    researchQuestion =
      lang === 'English'
        ? `What key factors determine the primary outcome examined in ${academicTitle}?`
        : `Các nhân tố chính nào tác động đến biến kết quả trong đề tài ${academicTitle}?`;
    hypotheses = [
      'H1: Key explanatory factors positively and significantly predict the dependent outcome.',
    ];
    if (dataStrategy === 'primary_survey_spss' || dataStrategy === 'both') {
      dataModelPlan = buildDefaultPurchasingDataModel(lang, sampleSize);
    }
    scholarlySearchQueries = [
      academicTitle,
      `${academicTitle} quantitative empirical study`,
    ];
  }

  const hasPrimary =
    dataStrategy === 'primary_survey_spss' ||
    dataStrategy === 'google_form' ||
    dataStrategy === 'both';
  const briefConstraints = extractBriefConstraints(combined, hasPrimary);
  const exactSections = extractQuestionSectionsFromBrief(
    briefText || params.prompt,
    targetWordCount,
    lang,
    briefConstraints.requireQuestionnaireAppendix
  );

  const courseCodeMatch = briefText.match(/Course\s+Code\s*:\s*([A-Z0-9-]+)/i);
  const courseTitleMatch = briefText.match(/Course\s+Title\s*:\s*([^\n]{3,70})/i);
  const courseName = [courseCodeMatch?.[1], courseTitleMatch?.[1]?.trim()]
    .filter(Boolean)
    .join(' — ');

  const partial: Omit<MissionBlueprint, 'delegatedTickets'> = {
    academicTitle,
    courseName: courseName || undefined,
    chosenTopicArea,
    narrowedTopic,
    researchQuestion,
    hypotheses,
    writingLanguage: lang,
    targetWordCount,
    citationStyle,
    dataStrategy,
    dataModelPlan,
    briefConstraints,
    exactSections,
    scholarlySearchQueries,
    rationaleSummary: chosenTopicArea
      ? `Đã chọn ${chosenTopicArea} với dữ liệu khảo sát sơ cấp N = ${sampleSize} để đảm bảo 100% có bảng thống kê mô tả (N, Mean, SD, Min, Max), kiểm định hồi quy OLS thật, biểu đồ PNG trực quan và Phụ lục Bảng hỏi đầy đủ.`
      : `Đã bóc tách cấu trúc ${exactSections.length} mục (${targetWordCount} từ, chuẩn ${citationStyle}, ngôn ngữ ${lang}).`,
    analyzedByLlm: false,
  };

  return {
    ...partial,
    delegatedTickets: buildDelegatedTicketsFromBlueprint(partial),
  };
}

function extractJsonBlock(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const s = cleaned.indexOf('{');
  const e = cleaned.lastIndexOf('}');
  if (s === -1 || e <= s) return null;
  try {
    return JSON.parse(cleaned.slice(s, e + 1));
  } catch {
    return null;
  }
}

export async function analyzeBriefCognitively(params: {
  prompt: string;
  uploadedFiles: UploadedDispatchInputFile[];
  vaultSnapshot?: SecondBrainIndexSnapshot | null;
  callAi?: (args: {
    systemPrompt: string;
    userPrompt: string;
    maxOutputTokens?: number;
  }) => Promise<string>;
}): Promise<MissionBlueprint> {
  const fallback = buildDeterministicBlueprint({
    prompt: params.prompt,
    uploadedFiles: params.uploadedFiles,
  });

  if (!params.callAi) {
    return fallback;
  }

  const briefExcerpt = params.uploadedFiles
    .map((f) => `--- FILE: ${f.name} ---\n${f.textContent.slice(0, 12000)}`)
    .join('\n\n')
    .slice(0, 16000);

  const systemPrompt = `You are the Chief Academic Dispatcher (Trưởng phòng Điều phối) of an elite university research office.
Your job is to read the FULL assignment brief and user request, think critically, and return a STRICT JSON MissionBlueprint that splits work cleanly across specialized employees (Data Specialist, Source Hunter, Outline Architect, Academic Writer, Rubric Auditor, Word Formatter).

CRITICAL STRATEGIC RULES:
1. NEVER use generic user instructions (like "Làm bài assignment này") as academicTitle or narrowedTopic. Derive a sharp, scholarly title in the brief's exact language.
2. If the brief requires quantitative estimation (regression/summary statistics/visualizations) AND permits primary OR secondary data AND the user did NOT upload a secondary dataset CSV:
   - YOU MUST choose a topic area suited for a PRIMARY LIKERT SURVEY (e.g., Purchasing Behavior / Consumer Choice / Investment Decision) and set "dataStrategy": "primary_survey_spss" with a complete "dataModelPlan" (sampleSize: 200-250, 3-4 independent constructs + 1 dependent construct, 3-4 realistic Likert 1-5 items per construct, 3 demographics, ALL with clean human-readable variable names matching the brief's language!).
   - NEVER pick secondary data that does not exist (which would cause "To calculate" / "Not estimated" failures!).
3. Read EVERY constraint in the brief accurately:
   - If brief forbids screenshots from SPSS/Stata/R/Excel -> set "forbidStatisticalTableScreenshots": true, "requireEditableMarkdownTables": true.
   - If brief requires attaching survey questionnaire in appendix -> set "requireQuestionnaireAppendix": true.
   - Map EVERY numbered question (Q1..Q5 / Task 1..N) proportionally by mark weight so body words sum cleanly to targetWordCount.
4. Provide 3-4 concrete English/Vietnamese academic search queries in "scholarlySearchQueries" for Crossref/OpenAlex/Perplexity.
5. Return ONLY valid RFC-8259 JSON matching the requested schema. No markdown fences or prose.`;

  const userPrompt = `USER PROMPT:
${params.prompt}

UPLOADED BRIEF & FILES:
${briefExcerpt || '(No uploaded files)'}

BASELINE HEURISTIC DETECTED:
Language=${fallback.writingLanguage}, WordCount=${fallback.targetWordCount}, Citation=${fallback.citationStyle}, DataStrategy=${fallback.dataStrategy}

Return JSON with keys:
{
  "academicTitle": "string",
  "courseName": "string",
  "chosenTopicArea": "string",
  "narrowedTopic": "string",
  "researchQuestion": "string",
  "hypotheses": ["H1: ...", "H2: ..."],
  "writingLanguage": "English | Vietnamese | Bilingual",
  "targetWordCount": number,
  "citationStyle": "APA | Harvard | IEEE | MLA",
  "dataStrategy": "none | primary_survey_spss | google_form | both | uploaded_csv",
  "dataModelPlan": {
    "title": "string",
    "sampleSize": 250,
    "likertScale": 5,
    "targetAdjRSquare": 0.64,
    "demographics": [{"code":"Gender","label":"Gender","options":["Male","Female"]}],
    "constructs": [{"code":"ORC","name":"Online Review Credibility","role":"independent","expectedSign":"+","targetBeta":0.32,"targetSupported":true,"items":["item 1","item 2","item 3"]}]
  },
  "exactSections": [{"id":"sec_q1","title":"1. ...","headingLevel":"h1","markWeight":2,"targetWords":400,"mandatoryElements":["..."]}],
  "scholarlySearchQueries": ["query 1", "query 2", "query 3"],
  "rationaleSummary": "1-2 sentences in Vietnamese explaining the strategic topic & delegation plan"
}`;

  try {
    const raw = await params.callAi({
      systemPrompt,
      userPrompt,
      maxOutputTokens: 3500,
    });
    const parsed = extractJsonBlock(raw) as Partial<MissionBlueprint> | null;
    if (!parsed || typeof parsed !== 'object') {
      return fallback;
    }

    const cleanTitle =
      typeof parsed.academicTitle === 'string' &&
      parsed.academicTitle.trim().length >= 12 &&
      !isGenericCommandPrompt(parsed.academicTitle)
        ? parsed.academicTitle.trim()
        : fallback.academicTitle;

    const writingLanguage =
      parsed.writingLanguage === 'English' ||
      parsed.writingLanguage === 'Vietnamese' ||
      parsed.writingLanguage === 'Bilingual'
        ? parsed.writingLanguage
        : fallback.writingLanguage;

    const targetWordCount =
      typeof parsed.targetWordCount === 'number' &&
      parsed.targetWordCount >= 400 &&
      parsed.targetWordCount <= 60000
        ? Math.round(parsed.targetWordCount)
        : fallback.targetWordCount;

    const citationStyle: CitationStyle =
      parsed.citationStyle === 'APA' ||
      parsed.citationStyle === 'Harvard' ||
      parsed.citationStyle === 'IEEE' ||
      parsed.citationStyle === 'MLA'
        ? parsed.citationStyle
        : fallback.citationStyle;

    const dataStrategy =
      parsed.dataStrategy === 'none' ||
      parsed.dataStrategy === 'primary_survey_spss' ||
      parsed.dataStrategy === 'google_form' ||
      parsed.dataStrategy === 'both' ||
      parsed.dataStrategy === 'uploaded_csv'
        ? parsed.dataStrategy
        : fallback.dataStrategy;

    // Validate LLM dataModelPlan: must have >= 2 independent + 1 dependent construct with >= 2 items each
    let dataModelPlan = fallback.dataModelPlan;
    if (
      parsed.dataModelPlan &&
      Array.isArray(parsed.dataModelPlan.constructs)
    ) {
      const validConstructs = parsed.dataModelPlan.constructs.filter(
        (c) =>
          c &&
          typeof c.name === 'string' &&
          Array.isArray(c.items) &&
          c.items.length >= 2
      );
      const indCount = validConstructs.filter((c) => c.role === 'independent').length;
      const depCount = validConstructs.filter((c) => c.role === 'dependent').length;
      if (indCount >= 2 && depCount === 1) {
        dataModelPlan = {
          title: parsed.dataModelPlan.title || cleanTitle,
          sampleSize: Math.max(
            30,
            Math.min(1000, Number(parsed.dataModelPlan.sampleSize) || 250)
          ),
          likertScale: parsed.dataModelPlan.likertScale === 7 ? 7 : 5,
          targetAdjRSquare:
            typeof parsed.dataModelPlan.targetAdjRSquare === 'number'
              ? Math.max(0.4, Math.min(0.82, parsed.dataModelPlan.targetAdjRSquare))
              : 0.64,
          demographics:
            Array.isArray(parsed.dataModelPlan.demographics) &&
            parsed.dataModelPlan.demographics.length >= 2
              ? parsed.dataModelPlan.demographics
              : fallback.dataModelPlan?.demographics || [],
          constructs: validConstructs,
        };
      }
    }

    const exactSections =
      Array.isArray(parsed.exactSections) && parsed.exactSections.length >= 3
        ? parsed.exactSections.map((s, idx) => ({
            id: s.id || `sec_${idx + 1}`,
            title: String(s.title || `Section ${idx + 1}`).trim(),
            headingLevel: (s.headingLevel === 'h2' || s.headingLevel === 'h3'
              ? s.headingLevel
              : 'h1') as 'h1' | 'h2' | 'h3',
            markWeight: typeof s.markWeight === 'number' ? s.markWeight : undefined,
            targetWords: Math.max(0, Number(s.targetWords) || 0),
            mandatoryElements: Array.isArray(s.mandatoryElements)
              ? s.mandatoryElements.map(String)
              : [],
          }))
        : fallback.exactSections;

    // Ensure References & Appendix A exist if required
    if (!exactSections.some((s) => /references|tài\s+liệu\s+tham\s+khảo/i.test(s.title))) {
      exactSections.push({
        id: 'sec_references',
        title: writingLanguage === 'English' ? 'References' : 'Tài liệu tham khảo',
        headingLevel: 'h1',
        targetWords: 0,
        mandatoryElements: ['Full consistent references list with verified DOIs.'],
      });
    }
    if (
      fallback.briefConstraints.requireQuestionnaireAppendix &&
      !exactSections.some((s) => /appendix|phụ\s+lục/i.test(s.title))
    ) {
      exactSections.push({
        id: 'sec_appendix_a',
        title:
          writingLanguage === 'English'
            ? 'Appendix A: Survey Instrument (Questionnaire)'
            : 'Phụ lục A: Bảng hỏi khảo sát',
        headingLevel: 'h1',
        targetWords: 0,
        mandatoryElements: ['Full demographic and Likert survey questionnaire.'],
      });
    }

    const scholarlySearchQueries =
      Array.isArray(parsed.scholarlySearchQueries) &&
      parsed.scholarlySearchQueries.length >= 2
        ? parsed.scholarlySearchQueries
            .map((q) => String(q).trim())
            .filter((q) => q.length >= 8 && !isGenericCommandPrompt(q))
            .slice(0, 5)
        : fallback.scholarlySearchQueries;

    const mergedPartial: Omit<MissionBlueprint, 'delegatedTickets'> = {
      academicTitle: cleanTitle,
      courseName: parsed.courseName || fallback.courseName,
      chosenTopicArea: parsed.chosenTopicArea || fallback.chosenTopicArea,
      narrowedTopic:
        typeof parsed.narrowedTopic === 'string' && parsed.narrowedTopic.length >= 12
          ? parsed.narrowedTopic.trim()
          : fallback.narrowedTopic,
      researchQuestion:
        typeof parsed.researchQuestion === 'string' &&
        parsed.researchQuestion.length >= 12
          ? parsed.researchQuestion.trim()
          : fallback.researchQuestion,
      hypotheses:
        Array.isArray(parsed.hypotheses) && parsed.hypotheses.length > 0
          ? parsed.hypotheses.map(String)
          : fallback.hypotheses,
      writingLanguage,
      targetWordCount,
      citationStyle,
      dataStrategy,
      dataModelPlan,
      briefConstraints: fallback.briefConstraints,
      exactSections,
      scholarlySearchQueries:
        scholarlySearchQueries.length > 0
          ? scholarlySearchQueries
          : fallback.scholarlySearchQueries,
      rationaleSummary:
        typeof parsed.rationaleSummary === 'string' &&
        parsed.rationaleSummary.trim().length > 10
          ? parsed.rationaleSummary.trim()
          : fallback.rationaleSummary,
      analyzedByLlm: true,
    };

    return {
      ...mergedPartial,
      delegatedTickets: buildDelegatedTicketsFromBlueprint(mergedPartial),
    };
  } catch {
    return fallback;
  }
}
