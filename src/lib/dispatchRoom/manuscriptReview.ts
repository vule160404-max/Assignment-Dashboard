import { excerptPreview, fingerprintSession } from './manuscriptFingerprint';
import { courseLocators, courseNote, hasInlineCourseLocator, isCourseReference } from './courseLocators';
import { missingTables } from './requiredTables';
import type { WriterSession } from '../../components/admin/writer/types';
import type { DispatchMission, DispatchWorkOrder, ManuscriptReview } from './types';
import { analyzeInTextCitations, isReferencesSectionTitle } from '../aiWriterClient';
import { countWords } from '../wordHumanizer';
import { normalizeHeading } from './writerContract';

/** Include brief attachments only. Never treat an answer draft as assignment evidence. */
export function assignmentText(order: Pick<DispatchWorkOrder, "rawPrompt">, session: WriterSession) {
  const briefs = (session.contextFiles ?? []).filter(
    (file) =>
      !/(?:draft|answer|solution|response|bản nháp|bài làm)/i.test(file.name) &&
      (/(?:^|[ _.-])(?:brief|đề bài)(?:[ _.-]|$)/i.test(file.name) ||
        /^\s*(?:assignment brief|đề bài)\s*$/im.test(file.content.slice(0, 1000))),
  );
  return [order.rawPrompt, ...briefs.map((file) => file.content)].join('\n');
}

export function caseOpening(assignment: string) {
  const sections = assignment.match(
    /(?:^|\n)[ \t]*(Case study:[^\r\n]{1,160})\r?\n\s*([^\r\n]{20,1100})/i,
  );
  return sections ? { heading: sections[1].trim(), facts: sections[2].trim() } : undefined;
}

/** Optional row-level guidance. Qualitative plans are allowed and may be justified elsewhere. */
// Repair only simple proposed ratios and future checkpoints. Preserve reported definitions.
export function proposedFormulaRepair(text: string, brief: string) {
  if (!/\b(?:proposed indicators|proposed KPIs|design (?:four KPIs|a control system))\b/i.test(text+'\n'+brief) ||
      /\b(?:observed|actual results|historical|reported company|last year)\b/i.test(text)) return text;
  const advice = planningTableAdvice(text);
  const quarter = /\b(?:next 90 days|90[- ]day (?:action|management|improvement|plan))\b/i.test(brief);
  return text.replace(/^\|[^\r\n]+(?:\r?\n\|[^\r\n]+)+/gm, block => {
    const lines = block.split(/\r?\n/);
    const header = lines[0].split('|').map(cell => cell.trim().toLowerCase());
    const out = header.indexOf('expected outcome');
    if (quarter && out > 0 && ['action','owner','timing','kpi'].every(key=>header.includes(key)) &&
        lines[1].split('|').length === header.length && /^\|(?:\s*:?-+:?\s*\|)+$/.test(lines[1])) {
      return lines.map((line, index) => {
        const cells = line.split('|');
        if (index < 2 || cells.length !== header.length || !cells[header.indexOf('kpi')].trim()) return line;
        const goal = cells[out].trim();
        if (!/^(?:reduce|decrease|increase|cut|improve) [a-z -]{2,60} by \d+(?:\.\d+)?% within (?:[4-9]|[1-9]\d+) months\.?$/i.test(goal)) return line;
        cells[out] = ` Proposed day 90 check: compare ${goal.split(/ by \d/i)[0].replace(/^\w+ /, '')} in the last complete month with the pre-launch baseline month. Seek ${/^(?:reduce|decrease|cut)/i.test(goal) ? 'a decrease' : 'an improvement'}. Defer judgement if either period lacks data. Longer-term proposal: ${goal} `;
        return cells.join('|');
      }).join(block.includes('\r\n') ? '\r\n' : '\n');
    }
    if (!/^\|\s*KPI\s*\|\s*Formula\s*\|\s*Why it matters\s*\|$/i.test(lines[0]) || !/^\|(?:\s*:?-+:?\s*\|){3}$/.test(lines[1])) return block;
    for (let i = 2; i < lines.length; i++) {
      const cells = lines[i].split('|');
      if (cells.length !== 5) continue;
      const name = cells[1].trim().toLowerCase();
      const formula = cells[2].replace(/[()]/g, '').trim().toLowerCase();
      if (/^(?:staff|employee) turnover$/.test(name) && formula === 'number of employees who left the company / total number of employees' &&
          advice.some(a => a.includes(`“${name}”`))) {
        cells[2] = ' Proposed monthly rate (%) = 100 × employees leaving that month / average headcount for that month ';
      }
      if (name === 'customer satisfaction' && formula === 'number of satisfied customers / total number of customers' && advice.some(a => a.startsWith('KPI hài lòng'))) {
        cells[2] = ' Proposed monthly rate (%) = 100 × satisfied respondents / all respondents with valid responses that month ';
      }
      if (/^stock[ -]?outs?$/.test(name) && formula === 'number of stock-outs / total number of items') {
        cells[2] = ' Proposed weekly rate (%) = 100 × item-store checks with no stock / completed scheduled item-store checks. Report missed checks separately. ';
      }
      if (name === 'delivery delays' && formula === 'number of delayed deliveries / total number of deliveries') {
        cells[2] = ' Proposed weekly rate (%) = 100 × orders due that week not delivered by their deadline / all orders due that week. ';
      }
      lines[i] = cells.join('|');
    }
    return lines.join(block.includes('\r\n') ? '\r\n' : '\n');
  });
}

export function planningTableAdvice(text: string) {
  const advice: string[] = [];
  const tables = (text.match(/^\|[^\r\n]+(?:\r?\n\|[^\r\n]+)*/gm) ?? []).map(block =>
    block.split(/\r?\n/).map(line => line.trim().slice(1,-1).split('|').map(cell => cell.trim().toLowerCase()))
  ).filter(([, divider]) => divider?.every(cell => /^:?-+:?$/.test(cell)));
  const definitions = new Set<string>();
  for (const [head, , ...rows] of tables) {
    if (!head.includes('formula') || !head.includes('kpi')) continue;
    for (const row of rows) {
      const name = row[head.indexOf('kpi')];
      if (name && row[head.indexOf('formula')]) definitions.add(name);
    }
  }
  const withinQuarter = /\b90[ –-]days?\b/i.test(text);
  for (const [head, , ...rows] of tables) {
    const team = head.findIndex(h=>/^team(?: actions?)?$/.test(h));
    const target = head.findIndex(h=>/^(?:proposed )?target$/.test(h));
    const outcome = head.indexOf('expected outcome');
    for (const row of rows) {
      if (row.length !== head.length) continue;
      const dept = head.findIndex(h => /^department(?:al)?(?: actions?)?$/.test(h));
      const action = row[head.indexOf('action')];
      const timing = row[head.indexOf('timing')] ?? '';
      const start = timing.match(/\bstart(?:s|ing)?(?: on)? day (\d+)\b/);
      const baseline = row[outcome]?.match(/\b(?:below|above|against|versus|vs\.?) (?:days? )?(\d+)[–-](\d+)\b/);
      if (action && start && baseline && Number(start[1]) <= Number(baseline[2])) {
        advice.push(`Hoạt động “${action}” bắt đầu ngày ${start[1]}. Kỳ so sánh ${baseline[1]}–${baseline[2]} đã chịu tác động. Cần tách số liệu trước khi bắt đầu hoặc nêu rõ giới hạn so sánh.`);
      }
      const formula = row[head.indexOf('formula')] ?? '';
      const metric = row[head.indexOf('kpi')] ?? '';
      if (action && outcome >= 0 && withinQuarter) {
        const horizon = row[outcome].match(/\b(?:within|in|after|by) ((?:[4-9]|[1-9]\d+) months?|(?:one|\d+) years?)\b/);
        if (horizon && !/\b(?:day (?:[1-8]?\d|90)|week (?:[1-9]|1[0-2])|month [123]|(?:30|60|90) days?)\b/.test(row[outcome])) {
          advice.push(`Hoạt động “${action}” chỉ nêu kết quả sau ${horizon[1]}. Bổ sung kết quả đo được trong 90 ngày.`);
        }
        if (metric && definitions.size && !definitions.has(metric)) {
          for (const name of metric.split(/\s*(?:[;,]|\band\b)\s*/)) {
            if (name && !definitions.has(name)) advice.push(`Kiểm tra “${name}” của hoạt động “${action}”. Dùng tên trong bảng KPI hoặc giải thích cách quy đổi.`);
          }
        }
      }
      if (formula && /^(?:(?:staff|employee|voluntary) )?turnover(?: rate)?$/.test(metric)) {
        const rule = text.split(/\r?\n/).filter(line => !line.trim().startsWith('|') && /\bturnover\b/i.test(line)).join(' ');
        const basis = `${formula} ${rule}`;
        if (!/\b(?:weekly|monthly|annual(?:ly)?|quarterly|weeks?|months?|years?|quarters?|[1-9]\d*[ \u2010\u2011\u2013-]days?)\b/i.test(basis) ||
            !/\b(?:average|avg|mean|opening|closing|start of|end of|beginning of)\b/i.test(basis)) {
          advice.push(`KPI “${metric}” cần xác định kỳ đo và cách tính quy mô nhân sự cho cùng kỳ, chẳng hạn dùng quân số trung bình trong tháng.`);
        }
      }
      if (/\bcustomer satisfaction\b/.test(metric) && /(?:\/|divided by)\s*\(?(?:total (?:number of )?|all )customers\)?(?:\s*$|\s*[×*x])/i.test(formula) &&
          !/\b(?:all customers (?:responded|answered|were surveyed with full response)|(?:survey )?response rate (?:of |was |is )?100%)/i.test(text)) {
        advice.push('KPI hài lòng cần làm rõ số người phản hồi. Dùng phản hồi hợp lệ làm mẫu số hoặc giải thích vì sao có thể tính trên toàn bộ khách hàng.');
      }
      if (/complaints?/.test(formula) && /cohort|linked to orders|concerning .*orders/.test(formula) &&
          !/\b(?:within|after|allow|allowing|wait) (?:a |an )?(?:\d+|one|two|seven|fourteen) (?:hours?|days?|weeks?)\b/i.test(text)) {
        advice.push('KPI khiếu nại theo nhóm đơn cần cùng thời hạn tiếp nhận sau đặt hoặc giao hàng. Ghi riêng phản ánh muộn và chỉ so sánh kỳ đủ thời gian quan sát.');
      }
      if (dept >= 0 && head.includes('goal') && /\d+\s*%/.test(row[target] ?? '') &&
          !/\b(?:every|each|all|no|zero|at least|per shift|per day)\b|\d/i.test(row[dept])) {
        advice.push(`Mục tiêu “${row[head.indexOf('goal')]}” chưa nêu chỉ tiêu đóng góp của phòng ban. Ghi rõ mức đề xuất hoặc cách xác định sau thử nghiệm.`);
      }
      if (head.includes('goal') && team >= 0 && /\d+\s*%/.test(row[target] ?? '') &&
          !/\b(?:every|each|all|no|zero|at least|per shift|per day)\b|\d/i.test(row[team])) {
        advice.push(`Mục tiêu “${row[head.indexOf('goal')]}” có tỷ lệ nhưng chưa rõ ngưỡng ở cấp nhóm. Cân nhắc ghi phạm vi hoặc tần suất kiểm tra nếu khả thi.`);
      }
      if (outcome >= 0 && /\b(?:pilot|trial)\b/.test(row[head.indexOf('action')] ?? '') &&
          /\b(?:documented|decision|review|report|verified|summary)\b/.test(row[outcome]) &&
          !/\b(?:above|below|lower|higher|falls?|rises?|fewer|improves?|decreases?|no worse|at least|at most|without increasing)\b|\d+%/.test(row[outcome])) {
        advice.push(`Thử nghiệm “${row[head.indexOf('action')]}” nêu mốc rà soát. Nên ghi ngay trong ô kết quả điều kiện tiếp tục theo KPI nếu có.`);
      }
    }
  }
  return advice;
}

export function hasResourceRisk(explanation: string) {
  return /\b(?:competes? with|displac\w*|crowd\w* out|at the expense of)\b/i.test(explanation) &&
      /\b(?:replac\w* duties|reallocat\w*|reschedul\w*|protect\w* coverage|limit\w* (?:hours|workload)|cap\w* (?:hours|workload))\b/i.test(explanation);
}

export function hasReportingRisk(explanation:string) {
  return /\bcould (?:raise|inflate|distort|reduce) (?:the )?(?:reported|recorded|observed)\b/i.test(explanation) && /\b(?:check|compare|verify|audit|reconcile)\b/i.test(explanation);
}

/** Extract explicit workforce change targets; a KPI mention alone is not a target. */
function workforceTargets(body: string) {
  const metric = String.raw`(?:(?:employee|staff|workforce|personnel)\s+)?(retention|turnover|attrition)(?:\s+rate)?`;
  const amount = String.raw`(\d+(?:\.\d+)?)\s*(%|percent(?:age points?)?)`;
  const verb = String.raw`(increase|improve|raise|boost|reduce|decrease|lower|cut)`;
  const direct = new RegExp(String.raw`\b${verb}\s+(?:the\s+)?${metric}\s+by\s+(?:a\s+)?(?:relative\s+)?${amount}`, 'gi');
  const nominal = new RegExp(String.raw`\b${amount}\s+(?:relative\s+)?(increase|improvement|rise|reduction|decrease|cut)\s+in\s+(?:the\s+)?${metric}`, 'gi');
  return body.split(/\r?\n/).flatMap(paragraph => {
    // Do not turn reported results or quoted examples into proposed commitments.
    if (/\b(?:observed|historical|last year|for example|illustrative example)\b/i.test(paragraph) && !/\b(?:proposed|target|goal)\b/i.test(paragraph)) return [];
    const targets: {paragraph: string; metric: string; amount: string; unit: string; claim: string}[] = [];
    for (const [pattern, reversed] of [[direct, false], [nominal, true]] as const) {
      pattern.lastIndex = 0;
      for (const match of paragraph.matchAll(pattern)) {
        const [direction, name, value, unit] = reversed
          ? [match[3], match[4], match[1], match[2]] : match.slice(1);
        if (!/\b(?:employee|staff|workforce|personnel|HR)\b/i.test(paragraph)) continue;
        const up = /^(?:increase|improve|improvement|raise|boost|rise)$/.test(direction.toLowerCase());
        if ((name.toLowerCase() === 'retention') !== up) continue;
        const prefix = paragraph.slice(Math.max(0, match.index! - 45), match.index);
        if (/\b(?:not|never|reject|rather than|instead of)\s*$/i.test(prefix)) continue;
        targets.push({paragraph, metric: name.toLowerCase() === 'retention' ? 'retention' : 'turnover', amount: value, unit: unit.toLowerCase(), claim: match[0]});
      }
    }
    return targets;
  });
}
export function argumentChecks(requirements: string[], text: string, priorText = '') {
  const checks: { paragraph: string; problem: string; instruction: string }[] = [];
  if (requirements.some(r=>/\btable\b/i.test(r))) {
    for (const block of text.match(/^\|[^\r\n]+(?:\r?\n\|[^\r\n]+)*/gm)??[]) {
      const [header]=block.split(/\r?\n/);
      if(/^\|[ :|-]+\|\s*$/.test(header))checks.push({paragraph:block,problem:'Dòng bảng bị tách khỏi tiêu đề. Kiểm tra các dòng lặp.',instruction:'Check the original table and remove only duplicated rows. Keep all unique entries.'});
    }
  }
  const currentWorkforce = workforceTargets(text);
  if (currentWorkforce.length) {
    const earlier = workforceTargets(priorText);
    const all = [...earlier, ...currentWorkforce];
    const explains = (priorText + '\n' + text).split(/\r?\n/).some(line =>
      /\bretention\b/i.test(line) && /\b(?:turnover|attrition)\b/i.test(line) &&
      /\b(?:cohort|opening (?:staff|workforce|headcount)|staff at the start)\b/i.test(line) &&
      /\b(?:average|mean) (?:staff|workforce|headcount)\b/i.test(line) &&
      /\b(?:separate|independent|distinct|not equivalent|different|separately)\b/i.test(line));
    if (!explains) for (const target of currentWorkforce) {
      const other = all.find(t => t.metric !== target.metric && Number(t.amount) === Number(target.amount) &&
        !/point/.test(t.unit) && !/point/.test(target.unit));
      if (!other) continue;
      const prose = text.split(/\r?\n/).find(line => !/^\s*\|/.test(line) && /\b(?:staff|employee|workforce|personnel|HR)\b/i.test(line) && /\b(?:retention|turnover|attrition)\b/i.test(line));
      checks.push({paragraph:prose ?? target.paragraph,problem:'Cần phân biệt mục tiêu retention và turnover cùng tỷ lệ.',
        instruction:`The targets “${other.claim}” and “${target.claim}” are not equivalent. Do not replace either target. Distinguish the opening cohort for retention from average headcount for turnover. Require separate baseline measures before judging feasibility.`});
      break;
    }
  }
  // Compare only explicit first-period benchmarks for an overlapping measure.
  const windows = (body: string) => body.split(/\r?\n/).flatMap(paragraph => {
    if (/^\s*\|/.test(paragraph)) return [];
    return paragraph.split(/[.!?;]/).flatMap(clause => {
      if (!/\bbaselines?\b/i.test(clause) || /\b(?:preliminary|interim|provisional|pilot)\b/i.test(clause)) return [];
      const periods = clause.match(/\bfirst[- ](?:(?:one|two|three|four|\d+|full) )?(?:days?|weeks?|months?|quarters?|years?)\b/gi);
      if (periods?.length !== 1) return [];
      const period = periods[0];
      const key = period.toLowerCase().replace('-', ' ').replace(/\b(?:full|one|1) /, '').replace(/s$/, '');
      const terms = (clause.replace(period, '').toLowerCase().match(/[a-z]{4,}/g) ?? [])
        .filter(t => !/^(?:baselines?|records?|initial|official|establish\w*|data|uses?|would|will|from|with|during|collected|against|compar\w*|time|rate|measure\w*|report\w*|standard\w*|this|that|their|should|these|define\w*|periods?)$/.test(t))
        .map(t => t.replace(/s$/, ''));
      return [{paragraph, period, key, terms}];
    });
  });
  const previous = windows(priorText);
  for (const current of windows(text)) {
    const other = previous.find(w => w.key !== current.key && w.terms.some(t => current.terms.includes(t)));
    if (other) checks.push({paragraph: current.paragraph, problem:'Cần làm rõ hai kỳ dùng làm mốc cho cùng một chỉ số.',
      instruction:`An earlier baseline refers to the ${other.period}. Reconcile it with the ${current.period} in this paragraph. Identify preliminary checks only if the proposal supports this distinction. Otherwise flag an unresolved choice. Retain goals, measurement rules and unrelated windows. Do not invent a decision.`});
  }
  const flagAssumptions = requirements.some((line) =>
    /label (?:any |each )?assumed external/i.test(line),
  );
  const paragraphs = text.split(/\r?\n/).filter(p=>p.trim() && !/^\s*\|/.test(p));
  if (requirements.some(r=>/future benefits?/i.test(r))) {
    for (const paragraph of paragraphs) {
      if (!/\d+\s*[-–]\s*\d+\s*%/.test(paragraph) || !/\b(?:would|will|increase|reduce|lower|raise|boost|cut)\w*\b/i.test(paragraph))continue;
      if (/\b(?:target|goal|assumption|scenario|baseline|estimate based on|calculated from)\b|\([^)]*, (?:19|20)\d{2}/i.test(paragraph))continue;
      checks.push({paragraph,problem:'Dự báo lợi ích bằng khoảng phần trăm chưa nêu cơ sở.',instruction:'Remove unsupported numerical forecasts. Describe what operational change might produce the benefit and how it would be measured. Do not add figures or sources.'});
    }
  }
  if (requirements.some(r => /planning,? organi[sz]ing,? leading.*controlling.*(?:cycle|connect|link)/i.test(r))) {
    const list = paragraphs.find(p => /\bplanning,? organi[sz]ing,? (?:and )?leading,? (?:and )?controlling\b/i.test(p));
    // A list can introduce a valid explanation in the following paragraphs.
    const feedback = /\b(?:results|outcomes|findings) shape (?:the next|future|subsequent) plans?\b|\b(?:adjust|revis|chang|updat|adapt|inform|feed|return|rethink|correct|refin|modify|alter|replan|reset)\w*\b[^.!?]{0,95}\b(?:plans?|planning|priorities|targets?|goals?|schedules?|standards?|allocations?)\b|\b(?:feedback loop|close[sd]? the loop|plans? (?:are|is) (?:revised|updated|adjusted))\b/i;
    const glossary = paragraphs.find(p => ['Planning','Organi[sz]ing','Leading','Controlling'].every(term=>new RegExp(`\\b${term} (?:involves|means|is|refers to)\\b`,'i').test(p)));
    if (glossary && !feedback.test(glossary) && !/\b(?:for example|for instance|if|unless|when)\b/i.test(glossary)) {
      checks.push({paragraph:glossary,problem:'Còn tách rời bốn chức năng quản trị.',instruction:'Use one incident from the case as a hypothetical example, not a new fact. In 90 words link planning a service standard, organising staff, leading the team and controlling results in sequence. Show how a missed standard changes the next plan and why one missing link can defeat it. Use the actual departments.'});
    } else if (list && !feedback.test(paragraphs.join(' '))) checks.push({
      paragraph:list, problem:'Mới liệt kê các chức năng quản lý, chưa chỉ ra cách kết quả kiểm tra làm thay đổi kế hoạch.',
      instruction:'Use one concrete problem from this case. In 95 words explain how planning sets a target, organising assigns responsibility, leading supports the team, and controlling compares outcomes. Explain why missing any link undermines the others. End with a specific example of how the manager revises the next plan if the problem persists. Keep the response hypothetical.'
    });
  }
  if(requirements.some(r=>/decision-making biases|group decision-making problems/i.test(r))) {
    for(const paragraph of paragraphs) {
      if(/\bgroupthink\b/i.test(paragraph) && /\b(?:loudest|bandwagon)\b/i.test(paragraph) &&
         !/\b(?:hypothes\w*|risk|may|could|might|unclear|insufficient|not (?:established|proven|demonstrated|show\w*))\b/i.test(paragraph.replace(/\b(?:can|could|may) lead to\b/gi,''))) {
        checks.push({paragraph,problem:'Chưa đủ dữ kiện kết luận nhóm tìm đồng thuận.',instruction:'Describe each decision-making problem using only observable behaviour from the case. In 80 words contrast reliance on habit with dominance by the loudest voice. Show what evidence each can hide, how to test it and how to invite dissent. Omit unproven psychological labels.'});
      }
    }
  }
  if (requirements.some(r=>/for each method.*who makes the decision.*communicate and follow up/i.test(r))) {
    // A paragraph can contain both methods. A later edit must not collapse them into the same one.
    const procedures = paragraphs.flatMap(p => p.split(/(?<=[.!?])\s+(?=(?:the |for the )?(?:first|second)(?: method\b|(?:ly)?,))/i))
      .map(paragraph => ({paragraph, method: paragraph.match(/(?:\b(first|second) method\b|^\s*(first|second)(?:ly)?,)/i)?.slice(1).find(Boolean)?.toLowerCase()}))
      .filter(({paragraph,method}) => {
        if(!method)return false;
        if(/\b(?:first|second) method\b/i.test(paragraph))return true;
        // Numbered explanations and recommendations can share a section.
        const firstSentence=paragraph.split(/[.!?]/,1)[0];
        return !/^\s*(?:first|second)(?:ly)?,\s+(?:the |a |an )?(?:habit\w*|dominant (?:speaker|voice)\w*|groupthink|confirmation bias|anchoring|bias\w*|reliance on|pressure to|lack of)\b/i.test(firstSentence);
      });
    const singleLabel = new Set(procedures.map(p=>p.method)).size === 1;
    const expectsPair = requirements.some(r=>/\b(?:two|2) (?:practical |improvement )*methods\b/i.test(r));
    for (const [i,{paragraph,method}] of procedures.entries()) {
      if (expectsPair && singleLabel && (i === 1 || procedures.length === 1) &&
        !/\b(?:another method|alternative approach|method (?:two|2)|second approach)\b/i.test(text)) {
        const missing = method === 'first' ? 'second' : 'first';
        const preserve = procedures.length === 1 ? 'Keep the existing method and add the other one in the same paragraph.' : `Replace the duplicate. Do not repeat this method: ${procedures[0].paragraph}`;
        checks.push({paragraph,problem:'Chưa phân biệt đủ hai biện pháp ra quyết định.',
          instruction:`${preserve} Write The ${missing} method and describe a different decision process with two named departments. Identify who approves, who records and who reviews the result. Use a different problem and response.`});
        continue;
      }
      const previousMethod = procedures.slice(0,i).find(item=>item.method===method)?.paragraph;
      if(previousMethod && /\b(?:manager|supervisor|lead)\b[^.!?]{0,30}\bapprov\w*/i.test(previousMethod) &&
         /\bhead office\b[^.!?]{0,40}\b(?:approv|decid|authori)\w*/i.test(paragraph) &&
         !/\b(?:only|except\w*|escalat\w*|above|beyond|unless|exceed\w*|outside|threshold)\b/i.test(paragraph)){
        checks.push({paragraph,problem:'Chưa thống nhất thẩm quyền phê duyệt của cùng biện pháp.',instruction:`Start with The ${method} method. Preserve the method. Use the existing approval and recording roles in this earlier passage: ${previousMethod}. Explain in 60 words when only exceptions go to head office, who can act locally and how the response is checked. Do not change any roles.`});
        continue;
      }
      const assigned = /\b(?:approves?|decides?|authori[sz]es?|signs? off|selects?|allocates?)\b/i.test(paragraph);
      const communicated = /\b(?:logs?|records?|shares?|sends?|reports?|emails?|meetings?|dashboard|briefing|notifies|updates?)\b/i.test(paragraph);
      const reviewed = /\b(?:checks?|reviews?|follow[s -]*up|verif\w*|reassess\w*|monitor\w*)\b/i.test(paragraph);
      if(!(assigned && communicated && reviewed) || /\ba specific decision\b/i.test(paragraph)) checks.push({paragraph,
        problem:`Cần phân công và theo dõi riêng biện pháp ${method}.`,
        instruction:`Start with The ${method} method. Preserve the method. In 70 words give a concrete example using an actual problem from the case and two named departments. State which department manager approves the action and who performs it. Explain how teams use a shared log and who reviews outcomes weekly. Use active verbs approves, records, reviews.`});
    }
  }
  if (requirements.some(r=>/strategic,? tactical,? and operational planning/i.test(r)) && requirements.some(r=>/apply|application|example/i.test(r))) {
    for(const paragraph of paragraphs) {
      if(['strategic','tactical','operational'].every(level=>new RegExp(`\\b${level} planning\\b`,'i').test(paragraph)) &&
        /long.term|time horizon/i.test(paragraph) && !/\b(?:example|could|might|would|pilot|shift|capacity|rota|staffing|routes?|complaints?|deliver\w*)\b/i.test(paragraph)) {
        checks.push({paragraph,problem:'Chưa vận dụng ba cấp kế hoạch vào cùng một quyết định.',instruction:'Use one incident from the case to illustrate all three levels of planning in 85 words. Relate the long-term strategic choice to a tactical departmental resource decision and an operational shift action. Explain a trade-off and what the team checks to trigger replanning. Use conditional verbs.'});
      }
    }
  }
  if (requirements.some(r=>/two practical leadership actions.*retention/i.test(r))) {
    for(const paragraph of paragraphs){
      const action=paragraph.match(/^The (first|second) action\b/i);
      if(action && /\b(?:feedback|decision.making|support)\b/i.test(paragraph) && !/\b(?:if|when|unless|example|verify|check|monitor\w*|pilot|survey|shift|weekly|monthly|follow.up|track\w*)\b/i.test(paragraph)) {
        checks.push({paragraph,problem:'Hành động lãnh đạo chưa có cách kiểm chứng.',instruction:`Start with The ${action[1]} action. Keep this proposal. Use hypothetical language throughout. Do not describe any past incident. In 55 words address staff who feel ignored, overworked or underdeveloped. Show the supervisor's exact behaviour and how staff influence a decision, why trust, motivation and retention may change and how to check that without promising results.`});
      }
    }
    for (const paragraph of paragraphs) {
      const second = paragraph.split(/\bsecond(?:ly)?,/i)[1];
      if(second && /\bfirst(?:ly)?,/i.test(paragraph) && !/\b(?:stay|remain|quit|turnover|resign\w*|retention|retain\w*|leav\w*)\b/i.test(second)) {
        checks.push({paragraph,problem:'Cần giải thích tác động của hành động thứ hai đến giữ chân nhân viên.',instruction:'Preserve both actions in one paragraph. Use First, and Second, to introduce them. Explain how each changes trust, motivation and the decision to stay. Address staff who feel ignored, overworked and underdeveloped using a concrete follow-up and a short example. Use 85 words.'});
      }
    }
  }
  if (requirements.some(r => /(?:apply|application of).*leadership approach/i.test(r))) {
    const approach = paragraphs.filter(p => /\b(?:transformational|transactional|ethical|servant|empowering|path[- ]goal|situational) leadership\b/i.test(p));
    if (approach.length === 1 && approach[0].split(/\s+/).length < 60 && !/\b(?:because|so that|by (?:asking|showing|inviting|delegating)|for example)\b/i.test(approach[0])) {
      checks.push({paragraph:approach[0],problem:'Cần nối phương pháp lãnh đạo với hành vi cụ thể.',
        instruction:'In 80 to 100 words, preserve the original course locator exactly. Apply the selected leadership approach to a concrete choice in this case. Show what a supervisor would do, how employees would influence the decision, why that could change commitment and what would disprove the effect. Distinguish this approach from routine instruction. Do not imply the change occurred.'});
    }
  }
  if (requirements.some(r=>/SMART goals?.*cascade/i.test(r))) {
    const grid = text.match(/^\|[^\n]*department[^\n]*team[^\n]*\|\s*\n(?:\|[^\n]+\|[ \t]*(?:\n|$))+/im)?.[0];
    const note = paragraphs.find(p=> /\b(?:proposed targets|adopting the proposed|adopt or revise targets)\b/i.test(p));
    const [columns, , ...goals] = (grid ?? '').trim().split(/\r?\n/).map(row=>row.split('|').map(c=>c.trim()));
    const department = columns.findIndex(cell=>/department/i.test(cell));
    const team = columns.findIndex(cell=>/team/i.test(cell));
    const measured = goals.length >= 2 && goals.every(row=>[department,team].every(index =>
      /(?:\b(?:every|each|all) [a-z]|\b(?:[1-9]\d?|100)\s*%|\b\d+ per (?:shift|day|week|month)\b)/i.test(row[index] ?? '')));
    // A cascade may connect observable contributions to a company target without
    // inventing a separate percentage at every organisational level.
    const observable = goals.length >= 2 && goals.every(row =>
      /\b(?:align|assign|confirm|schedule|allocat|remov|review|check)\w*\b/i.test(row[department] ?? '') &&
      /\b(?:record|log|verif|count|measur|track)\w*\s+(?!(?:data|information|results?)\b)[a-z][a-z -]{3,}/i.test(row[team] ?? '')) &&
      /\b(?:capacity|available (?:paid |staff |labour )?minutes)\b/i.test(text) &&
      /\b(?:pilot|trial|feasibility)\b/i.test(text);
    if (grid && note && !measured && !observable && /\d+%/.test(grid) && !/\b(?:team|department)\b[^.\n]{0,80}\b(?:proportion|share|percentage|ratio|count|per shift|number of|fraction)\b/i.test(text)) {
      checks.push({paragraph:note,problem:'Cần giải thích cách đo đóng góp vào mục tiêu và cơ sở chọn mức đề xuất.',
        instruction:`Preserve all original numbers and baseline windows, validation rules and conditions. Retain the planning levels. Within 135 words distinguish trial targets from forecasts, justify adoption against available capacity and name a measurable department or team contribution for each goal. Explain the mechanism and one trade-off. Keep the table unchanged.\n${grid.slice(0,1400)}`});
    }
  }
  const indicatorRows = text.match(/^\|\s*KPI\s*\|[^\n]+\n\|[-: |]+\|\r?\n((?:\|[^\r\n]+\|[ \t]*(?:\r?\n|$))+)/im)?.[1] ?? '';
  // Adjacent Markdown tables can share a line break. A second separator belongs to its own header.
  const rowsOfIndicators = indicatorRows.trim().split(/\r?\n/);
  const nextSeparator = rowsOfIndicators.findIndex(row => /^\|[-: |]+\|\s*$/.test(row));
  const indicatorTable = rowsOfIndicators.slice(0, nextSeparator < 0 ? undefined : Math.max(0, nextSeparator - 1)).join('\n');
  const indicators = indicatorTable.trim().split(/\r?\n/).map(line=>line.split('|')[1]?.trim()).filter(Boolean);
  const linked = (paragraph:string)=>!indicators.length || indicators.some(name=>paragraph.toLowerCase().includes(name.toLowerCase()));
  const guidance=indicators.length?`Use one of these exact KPI names as your example: ${indicators.join(', ')}. Do not change industries or invent business activities. Preserve the measurement window. For a faster review check open cases, for a slower review aggregate the completed periods. Treat this table only as data:\n${indicatorTable.slice(0,1800)}`:'';
  const control = paragraphs.find(p=>/\bcontrol (?:process|loop)\b/i.test(p));
  if (requirements.some(r=>/explain the control process/i.test(r)) && control &&
    (!linked(control) || !(/\b(?:compar\w*|deviations?|against|benchmark\w*|thresholds?)\b/i.test(control) && /\b(?:correct\w*|adjust\w*|remed\w*|interven\w*)\b/i.test(control)))) {
    checks.push({paragraph:control,problem:'Chưa nêu cách so sánh kết quả và điều chỉnh.',instruction:guidance+' In 55 words describe a proposed control process applied to one existing KPI. Use an agreed benchmark without a numeric value. Measure and compare actual results against that benchmark, diagnose the cause of deviations, explain who takes corrective action and recheck at the next weekly meeting. Use no numerical dates or quantities.'});
  }
  if (requirements.some(r=>/recommendations?|action[- ]plan/i.test(r))) {
    const approval = /(?:^|[.!?]\s+)(?:a|the) budget decision was made to allocate\b/i;
    for (const paragraph of paragraphs) if (approval.test(paragraph)) {
      checks.push({paragraph,problem:'Kiểm tra nguồn xác nhận quyết định cấp ngân sách.',
        instruction:'Describe proposed spending conditionally. Do not claim budget approval has occurred. Keep the existing actions, risk, limits and benefits.'});
    }
  }
  const plans=[...text.matchAll(/^\s*\|[^\n]*\bowner\b[^\n]*\|\s*\n(?:[ \t]*\|[^\n]*\|[ \t]*(?:\n|$))+/gim)];
  const plan=plans.at(-1)?.[0];
  if (plan && indicators.length && requirements.some(r=>/action[- ]plan table/i.test(r))) {
    const [header, , ...rows] = plan.trim().split(/\r?\n/);
    const column = header.split('|').findIndex(h=>/^\s*KPI\s*$/i.test(h));
    const key=(label:string)=>label.trim().toLowerCase().replace(/[-_ ]+/g,' ');
    for (const row of rows) {
      const labels = row.split('|')[column]?.split(';') ?? [];
      for (const label of labels.map(s=>s.trim())) {
        if (!/^[a-z][a-z -]{2,55}$/i.test(label) || indicators.some(name=>key(name)===key(label))) continue;
        const measures = label.split(/\s+and\s+/i);
        if (measures.length > 1 && measures.every(part => indicators.some(name => key(name) === key(part)))) continue;
        if (paragraphs.some(p=>key(p).includes(key(label)) && /\b(?:measur\w*|defined|ratio|share|percentage|divided by|count)\b/i.test(p))) continue;
        checks.push({paragraph:row,problem:`Chưa đối chiếu được cách đo ${label} trong kế hoạch với bảng KPI.`,
          instruction:`Check the measure against ${indicators.join(', ')}. Preserve any separately defined measure. Explain how to calculate the additional measure or correct the label after checking its meaning.`});
      }
    }
  }
  if (plan && requirements.some(r => /action[- ]plan table/i.test(r))) {
    const monthly = indicatorTable.split(/\r?\n/).filter(line => /\bmonthly\b/i.test(line))
      .map(line => line.split('|')[1]?.trim()).filter(name => name && /budget|cost|expenditure|spending/i.test(name));
    const rule = paragraphs.find(p => /\b(?:monthly windows?|financial information|monthly (?:costs?|budget))\b/i.test(p));
    const interim = /\b(?:pro[- ]?rat\w*|interim (?:budget|cost|spend|expenditure)|to[- ]date allowance|partial[- ]period)\b/i;
    if (rule && !interim.test(text)) {
      for (const line of plan.split(/\r?\n/)) {
        const start = line.match(/\bdays?\s+(\d+)\s*[-–]\s*\d+/i);
        const check = line.match(/\bday\s+(\d+)\s*:\s*[^;|]*\b(?:results?|variance|costs?|budget|expenditure)\b/i);
        const metric = monthly.find(name => line.toLowerCase().includes(name.toLowerCase()));
        if (!start || !check || !metric || +check[1] < +start[1] || +check[1] - +start[1] >= 27) continue;
        checks.push({paragraph:rule,problem:'Mốc đánh giá đến trước khi đủ một tháng dữ liệu ngân sách.',
          instruction:`Preserve all definitions, baseline windows, validation rules and conditions. For the pilot starting day ${start[1]}, explain how Finance compares actual pilot costs with a prorated allowance at the day ${check[1]} interim check. Keep ${metric} for complete months and reconcile later. Do not invent amounts or results. Use 80 to 105 words.`});
        break;
      }
    }
  }
  if (plan && requirements.some(r=>/action[- ]plan table/i.test(r)) && requirements.some(r=>/expected outcomes?/i.test(r))) {
    const tail = text.slice(text.lastIndexOf(plan)+plan.length).trim();
    const lines = plan.trim().split(/\r?\n/);
    const headers = lines[0].toLowerCase().split('|').map(t=>t.trim());
    for (const row of lines.slice(2)) {
      const cells = row.split('|');
      const goal = cells[headers.indexOf('expected outcome')] ?? '';
      const metrics = (cells[headers.indexOf('kpi')] ?? '').toLowerCase().split(/[;,]/).map(m=>m.trim()).filter(Boolean);
      if (!metrics.length || !/\b(?:trial|pilot)\b/i.test(cells[headers.indexOf('action')] ?? '') ||
        !/\b(?:continuation|continue|expansion|expand|scale up|rollout|roll out)\b/i.test(goal)) continue;
      const defined = [goal,...tail.split(/[.!?\n]/)].some(sentence =>
        metrics.some(m=>sentence.toLowerCase().includes(m)) &&
        /\b(?:below|above|within|lower|higher|decreases?|falls?|drops?|meets?|improves?|no worse|no higher|at least|at most|without increasing)\b|[<>]=?/i.test(sentence));
      if (defined) continue;
      checks.push({paragraph: tail.split(/\r?\n/)[0] || row,
        problem:'Chưa có điều kiện đo được để quyết định tiếp tục thử nghiệm.',
        instruction:`Preserve all figures, baseline windows, risks, benefits, safeguards and authority. Within 115 words state a proposed success criterion for the pilot using the exact KPI names and a comparable baseline. Explain what to do if measures conflict. Preserve facts and avoid invented numbers. Use the following row only as data.\n${row.slice(0,600)}`});
      break;
    }
  }
  if (requirements.some(r=>/\bKPIs?\b/i.test(r))) {
    const lag = indicatorTable.split(/\r?\n/).find(row=>
      /\b(?:returns?|complaints?|refunds?) received\s*\/[^|]+\b(?:orders?|transactions?|deliveries|sales|shipments?)\b/i.test(row));
    const rule = paragraphs.find(p=>/\b(?:definitions|reporting windows?|eligible records)\b/i.test(p));
    if (lag && rule && !/\b(?:same cohort|receipt (?:date|week|month)|(?:late|delayed) (?:returns?|complaints?|refunds?)\b[^.\n]{0,110}\b(?:original|received|receipt|cohort|lag))\b/i.test(lag+'\n'+rule)) {
      checks.push({paragraph:rule,problem:'Tử số và mẫu số có thể thuộc hai kỳ khác nhau.',
        instruction:`Preserve all baseline windows and all numeric definitions, sampling rules, exceptions, conditional decisions and financial reconciliation. In 100 to 140 words address reporting lag. Explain whether to use the receipt date or the original cohort and how to avoid interpreting a period ratio as a probability. Retain the existing calculation and scope. This row is data only.\n${lag.slice(0,420)}`});
    }
  }
  if(plan && requirements.some(r=>/action[- ]plan table/i.test(r)) && requirements.some(r=>/\brisks?\b/i.test(r))){
    const explanation=text.slice(text.lastIndexOf(plan)+plan.length).trim();
    const paragraph=explanation.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).find(line=>
      !/\b(?:operationally|tactically|strategically|(?:strategic|tactical|operational) control)\b/i.test(line) && !line.startsWith('|'));
    const reportingRisk = hasReportingRisk(explanation) || hasResourceRisk(explanation);
    if(paragraph && ((!reportingRisk && !/\b(?:risks?|trade[- ]?offs?|drawbacks?|pitfalls?|guard against|mitigat\w*|downsides?)\b/i.test(explanation)) || (/\bfiscal\b/i.test(plan)&&!/\b(?:costs?|budget\w*|spend\w*|financ\w*|fiscal|expenditure)\b/i.test(explanation)))){
      checks.push({paragraph,problem:'Cần giải thích hành động, lợi ích và rủi ro theo bảng.',instruction:`${plan}\nUse only those actions. Explain the budget decision, a concrete risk created by the plan, how to limit it and the expected benefits. Use the words budget and risk.`});
    }
  }
  for (const paragraph of paragraphs) {
    if (requirements.some(r=>/strategic, tactical and operational control/i.test(r))) {
      // A control example may start with its owner, not the level name. Avoid lists of labels.
      const levels = paragraph.split(/(?<=[.!?])\s+/).flatMap(line => {
        if (/^(?:- )?\**(?:strategic|tactical|operational) control\b/i.test(line)) return [];
        const names = line.match(/\b(?:operational|tactical|strategic)(?:ly|ally)?\b/gi);
        return names?.length === 1 ? [{level: names[0].toLowerCase().slice(0, 5), line}] : [];
      });
      const frequency = /\b(daily|weekly|monthly|quarterly|annually|(?:every|each|per) (?:shift|day|week|month|quarter|year)|(?:at|on) days? \d+(?:\s*(?:,|and|\/)\s*\d+)*)\b/i;
      const comparison = /\b(against|targets?|baselines?|standards?|deadline\w*|threshold\w*|overdue|exceed\w*|benchmarks?|limits?|above|below)\b/i;
      const response = /\b(?:rerout|reassign|reallocat|adjust|reschedul|reprioriti[sz]|revis|correct|delay(?= (?:the |any )?(?:expansion|investment|rollout|launch|approval))|halt|suspend|interven|reconsider|defer|escalat|postpon|redirect|chang|expand|retrain|stop|paus|investigat|shift|rebalanc|reduc|reopen|switch|add|hold|resolv|repair|cancel|freeze|restore|interrupt|prioriti[sz]|limit|decreas|revisit|stop|replac|revok|reorder|withhold|resum|cut|revert|reject|block|renegotiat|remove|extend|redistribut|reduc|authori[sz]|replan|rework|recheck|test)\w*\b/i;
      if (new Set(levels.map(x => x.level)).size === 3 &&
        levels.some(({line}) => !frequency.test(line) || !comparison.test(line) || !response.test(line))) {
        checks.push({paragraph,problem:'Cần nêu chu kỳ và chuẩn so sánh ở từng cấp kiểm soát.',instruction:`In 95 to 125 words show operational, tactical and strategic controls separately, one sentence per level. Begin with Operationally, Tactically, Strategically, respectively. Preserve the final decision, thresholds and response to conflicting results. For each level state who reviews what, how often, compared against which standard and the corrective action. ${guidance}`});
      }
    }
    if (/\b(?:wording|text|detail|information) is (?:absent|missing|unavailable), so the evidence supports\b/i.test(paragraph) && !analyzeInTextCitations(paragraph).primaryCitations.length) {
      checks.push({paragraph,problem:'Cần tách diễn giải khỏi dữ kiện trong đề.',instruction:'Retain the case observation, the uncertainty and all course references. State the interpretation separately using We infer that. Explain the limit imposed by the missing detail.'});
    }
    if (/\b(?:fits?|suits?) (?:a |the )?(?:limited |small )?(?:pilot|trial) (?:within|across) \d+ (?:stores|shops|branches)\b/i.test(paragraph) && !analyzeInTextCitations(paragraph).primaryCitations.length) {
      checks.push({paragraph,problem:'Tách nhận xét về quy mô thí điểm khỏi số liệu công ty.',instruction:'Explain the fit to company scale using the existing structure and records. Refer to the company profile instead of repeating any quantities. Preserve the budget trade-off, risk, safeguard and benefit.'});
    }
  }
  const passages = text.split(/\r?\n/).flatMap(line => line.split(/(?<=[.!?])\s+(?=(?:\*\*)?(?:strategic|tactical|operational) control\b)/i));
  for (const paragraph of passages) {
    const level=paragraph.match(/^(?:- )?\**(strategic|tactical|operational) control\b/i)?.[1];
    const daily = level?.toLowerCase()==='operational';
    const rows = daily ? indicatorTable.trim().split(/\r?\n/).filter(Boolean) : [];
    const slow = rows.filter(row=>/\b(?:month(?:ly)?|quarter(?:ly)?|annual(?:ly)?|year(?:ly)?|weekly|per week)\b/i.test(row.split('|')[2]??''));
    const mismatch = slow.some(row=>paragraph.toLowerCase().includes(row.split('|')[1].trim().toLowerCase())) &&
      /\b(?:daily|per shift|each (?:day|shift)|every (?:day|shift))\b/i.test(paragraph) &&
      /\b(?:compar\w*|targets?|against|exceed\w*|above|below)\b/i.test(paragraph) &&
      !/\b(?:open cases|rolling|last completed|(?:monthly|weekly|quarterly) review|leading indicator|month.to.date)\b/i.test(paragraph);
    const compatible = rows.filter(row=>!slow.includes(row));
    const example = compatible.find(row=>/\b(?:delay|late|complaint|time|overdue|backlog|stock.out)/i.test(row.split('|')[1])) ?? compatible[0];
    const context = daily && slow.length ? (example
      ? `Use this measure only, keeping the same numerator and denominator: ${example}. Describe the specific action the supervisor takes on an exception and how the team verifies it.`
      : 'Keep the completed measurement window unchanged. Explain how daily open cases are logged as a leading indicator and reviewed separately from the published KPI. '+guidance) : guidance;
    if(level && requirements.some(r=>/strategic, tactical and operational control/i.test(r)) && (mismatch || !linked(paragraph) || /\bplanning\b/i.test(paragraph) && !/\b(?:compar\w*|deviation\w*|thresholds?|against|corrective|variance analysis)\b/i.test(paragraph))) {
      checks.push({paragraph,problem:mismatch?'Kỳ đo KPI không khớp với chu kỳ kiểm soát tác nghiệp.':`Cần phân biệt ${level} control với lập kế hoạch.`,instruction:`Start with ${level} Control. ${context} Explain how ${level.toLowerCase()==='operational'?'a shift supervisor each day':level.toLowerCase()==='tactical'?'a department manager each month':'the executive team each quarter'} could apply ${level} control in 45 to 55 words, comparing actual performance against a target. Name the decision maker, metric, review frequency and corrective response. Avoid planning definitions. Do not invent numbers.`});
    }
    const claim = paragraph
      .split(/(?<=[.!?])\s+/)
      .find((sentence) =>
        /\bexternal (?:factor|condition|pressure)(?: (?:affecting|influencing|facing|for|in|that affects) [^.!?]{1,90}?)? (?:is|would be|could be|involves|includes)\b/i.test(
          sentence,
        ),
      );
    if (
      flagAssumptions &&
      claim &&
      !/\b(?:assum(?:e|ed|ing|ption)|hypothetical|suppose|if|whether)\b/i.test(claim) &&
      !analyzeInTextCitations(claim).primaryCitations.length
    ) {
      checks.push({
        paragraph: paragraph.slice(paragraph.indexOf(claim)),
        problem: 'Điều kiện bên ngoài chưa ghi rõ giả định hoặc dẫn nguồn.',
        instruction:
          'Start with the exact prefix Assumption: and state the external condition as a hypothetical. Explain the planning implications if it holds. Do not repeat any unsupported statement as fact.',
      });
    }
    const powerConflict = /\boverreliance on personal power\b.*\b(?:prioriti[sz]e|rely on|favo[u]?r|use) formal (?:position power|authority)\b/i.test(paragraph);
    const contrast = paragraph.match(
      /\boverreliance on ([a-z-]+(?: [a-z-]+)?)\. [^.]*?\buse (?:formal )?([a-z-]+(?: [a-z-]+)?) more than \1\b/i,
    );
    if (powerConflict || (contrast && contrast[1].toLowerCase() !== contrast[2].toLowerCase())) {
      checks.push({
        paragraph,
        problem: !contrast ? 'Lập luận về quyền lực cá nhân mâu thuẫn với bằng chứng.' : `Lập luận có thể mâu thuẫn giữa ${contrast[1]} và ${contrast[2]}.`,
        instruction:
          'Explain a specific process or decision-making problem that follows from the case facts. Replace the contradictory power comparison with evidence of a group decision problem. Explain the mechanism and consequences.',
      });
    }
  }
  return checks;
}

/** Routing evidence only: a heading or a guidance note is not proof of academic achievement. */
export function reviewManuscript(order: DispatchWorkOrder, session: WriterSession) {
  const bp = order.blueprint;
  const criteria = bp?.rubricCriteria ?? [];
  const required = bp?.sectionsPrescribed
    ? (bp.exactSections ?? []).filter((s) => s.targetWords > 0)
    : [];
  const body = session.outline.filter(
    (s) => !isReferencesSectionTitle(s.title) && !/appendix|phụ\s+lục/i.test(s.title),
  );
  const blockers: string[] = [];
  const needsReferences =
    /\b(?:with|include|provide|add|attach|supply)\s+(?:(?:a|the)\s+)?(?:references|bibliography|reference list)\b|(?:kèm|bổ sung|phải có)\s+(?:danh mục\s+)?tài liệu tham khảo/i;
  const assignment = assignmentText(order, session);
  const opening = caseOpening(assignment);
  if (/^case study:/im.test(assignment)) {
    const normalize = (t: string) => t.normalize('NFC').replace(/\s+/g,' ').toLowerCase();
    const brief = normalize(assignment);
    const caseText = normalize(assignment.split(/^case study:/im)[1]?.split(/^Role\s*$/im)[0] ?? '');
    // A proposal is not an observation. Use the case, never a separate marking table,
    // to check an explicit attribution of a previously proposed percentage.
    const targets = new Set<string>();
    for (const section of body) {
      for (const m of section.content.matchAll(/\b(?:case|actual|baseline|reported)\s*:\s*(\d+(?:\.\d+)?%)\s+([\p{L}-]+(?:\s+[\p{L}-]+)?)/giu)) {
        const quote = normalize(`${m[1]} ${m[2]}`);
        if (targets.has(m[1]) && !(` ${caseText}`).includes(` ${quote}`))
          blockers.push(`${section.title} · Kiểm tra việc dùng mục tiêu ${m[1]} như dữ kiện trong đề. Chưa thấy căn cứ cho “${quote}”.`);
      }
      for (const block of section.content.split(/\r?\n\s*\r?\n/)) {
        if (!/\bproposed (?:target|goal)s?\b/i.test(block))continue;
        for(const m of block.matchAll(/\b\d+(?:\.\d+)?%/g))targets.add(m[0]);
      }
    }
    const credits = (session.contextFiles ?? []).filter(f=>isCourseReference(f.content)).flatMap(file=>{
      const author = file.content.match(/^\s*[A-Z]{2,}\d+[A-Z\d]*\s*\|\s*([^|\n\r]{4,100})$/im)?.[1]?.trim();
      return author && !caseText.includes(normalize(author)) ? [normalize(author)] : [];
    });
    for (const row of body) for (const line of row.content.split(/\r?\n/)) {
      if (!credits.some(author=>normalize(line).includes(`(${author})`))) continue;
      if (/\b(?:head office|manager|director|chief executive|supervisor|department)\s*\([^)]+\)\s+(?:(?:would|should|will|could)\s+)?(?:approv|authori|review|decid|assign|implement|oversee)/i.test(line))
        blockers.push(`${row.title} · Gán tác giả học liệu cho vị trí quản lý không thấy trong tình huống. Kiểm tra người ra quyết định.`);
    }
    const definitions = [...courseLocators(session)].map(([line,term]) => ({
      term:normalize(term), text:normalize(line.split(' Definition: ')[1]).replace(/[.!?,]+$/,''),
    }));
    for (const section of body) {
      for (const match of section.content.matchAll(/\b(mission|vision|strategy|motto)\b([^.!?\n“"]{0,70})[“"]([^\n”"]{18,400})[”"]/gi)) {
        const context=section.content.slice(Math.max(0,match.index!-100),match.index).split(/[.!?\n]/).pop()+' '+match[2];
        if (/\b(?:recommend\w*|should|could|would|suggest\w*|propos\w*|example|possible|might)\b/i.test(context))continue;
        const quotation = normalize(match[3]).replace(/[.!?,]+$/,'');
        const isDefinition = /as defined|means|is defined|which is/i.test(match[2]);
        if (isDefinition && definitions.some(d=>d.term===normalize(match[1]) && d.text===quotation))continue;
        if (!brief.includes(quotation)) blockers.push(`${section.title} · Không tìm thấy câu trích nguyên văn trong đề. Kiểm tra nguồn hoặc ghi rõ là đề xuất. “${match[3]}”`);
      }
    }
  }
  if (
    opening &&
    required[0]?.mandatoryElements.some((t) => /^(?:begin|start|open) .*introduction covering/i.test(t))
  ) {
    const intro =
      body[0]?.content
        .replace(/^\s*[#*]*\s*\d+\..*\n/, '')
        .split(/(?<=[.!?])\s+/)
        .slice(0, 3)
        .join(' ') || '';
    const figures =
      opening.facts.match(/\b\d+(?= (?:stores|shops|employees|workers|branches|staff)\b)/gi) || [];
    const smallNumbers = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
    const mentioned = new Set(intro.toLowerCase().match(/\b\d+\b/g) ?? []);
    for (const match of intro.toLowerCase().matchAll(/\b([a-z]+)(?=\s+(?:to \d+ )?(?:stores|shops|employees|workers|branches|staff)\b)/g)) {
      const value = smallNumbers.indexOf(match[1]);
      if (value >= 0) mentioned.add(String(value));
    }
    if (figures.some(n => !mentioned.has(n)))
      blockers.push('Thiếu dữ kiện quy mô tổ chức trong phần mở bài theo đề.');
  }
  // Recognise a no-date course citation only when its author and date suffix match a reference.
  const sources = new Set<string>();
  const referenceHeading = /^\s*(?:#{1,6}[ \t]+)?(?:references|bibliography|tài liệu tham khảo)[ \t]*\r?$/im;
  const referenceLists = session.outline.flatMap(section => isReferencesSectionTitle(section.title)
    ? [section.content] : section.content.split(referenceHeading).slice(1));
  for (const list of referenceLists) {
    for (const [, author, date] of list.matchAll(/^\s*([\p{L}'-]+),\s*(?:[\p{L} .-]{1,24})\((n\.d\.(?:-[a-z])?)\)/gimu)) {
      sources.add(`${author} ${date}`.toLowerCase());
    }
  }
  const hasCourseCitation = (text: string) => Array.from(text.matchAll(/(?:\(|;\s*)([\p{L}'-]+),\s*(n\.d\.(?:-[a-z])?)(?=[,;)])/giu))
    .some(([, author, date]) => sources.has(`${author} ${date}`.toLowerCase()));
  const attribution = opening && `Source: Assignment brief, ${opening.heading}`;

  if (
    /\b(?:acknowledge|cite) (?:your |all )?sources\b/i.test(assignment) &&
    !body.some(s => {
      const prose = s.content.split(referenceHeading, 1)[0];
      return analyzeInTextCitations(prose).primaryCitations.length || hasCourseCitation(prose) || hasInlineCourseLocator(prose, courseLocators(session)) ||
        (attribution && prose.includes(attribution)) || prose.split(/\r?\n/).some(line=>courseLocators(session).has(line));
    })
  ) {
    blockers.push('Đề yêu cầu ghi nguồn. Chưa tìm thấy trích dẫn hoặc chú thích nguồn trong thân bài.');
  }
  const theoryRequired = /\btheor(?:y|ies)\b[^.!?\n]{0,105}\b(?:module|class|course)\b[^.!?\n]{0,65}\b(?:acknowledge|cite) (?:your |all )?sources\b/i.test(assignment);
  const entries = theoryRequired ? courseLocators(session) : new Map<string,string>();
  if (theoryRequired && !body.some(s => {
    const prose = s.content.split(referenceHeading, 1)[0];
    const parts=prose.split(/\r?\n/);
    const applied=parts.filter(p=>!p.startsWith('Concept source:')).join(' ');
    return analyzeInTextCitations(prose).primaryCitations.length || hasCourseCitation(prose) || hasInlineCourseLocator(prose, courseLocators(session)) ||
      parts.some(line => {
        if (!line.startsWith('Concept source:')) return false;
        // A short credit is usable only for a unique definition at that exact location.
        const matches = [...entries].filter(([key]) => key === line || key.split(' Definition: ')[0] === line);
        return matches.length === 1 && Boolean(courseNote(applied, new Map(matches)));
      });
  })) blockers.push('Thiếu nguồn cho lý thuyết môn học. Chú thích đề bài chỉ xác nhận dữ kiện tình huống.');
  const explicitRequest = assignment
    .split(/[.!?\n]/)
    .some(
      (line) =>
        needsReferences.test(line) &&
        !/\b(?:do not|don't|no need to|optional)\b|không (?:cần|phải)/i.test(line),
    );
  if (
    explicitRequest &&
    !session.outline.some((s) => isReferencesSectionTitle(s.title) && s.content.trim())
  ) {
    blockers.push(
      'Thiếu danh mục tài liệu tham khảo được yêu cầu. Cần bổ sung nguồn thật và đối chiếu với trích dẫn trong bài.',
    );
  }
  const assigned = new Set<string>();
  const sections: ManuscriptReview['sections'] = [];
  const remaining = new Set(body);
  function add(row?: WriterSession['outline'][number], spec?: (typeof required)[number]) {
    const words = row ? countWords(row.content) : 0;
    const title = spec?.title ?? row!.title;
    const hints = new Set((row?.guidanceNotes ?? '').split(/\r?\n/).map((line) => line.trim()));
    const mapped = [
      ...new Set([...(spec?.rubricCriteria ?? []), ...criteria.filter((c) => hints.has(c.trim()))]),
    ];
    mapped.forEach((c) => assigned.add(c));
    if (!row) blockers.push(`Thiếu mục bắt buộc: ${title}. Khôi phục mục này theo đề.`);
    else if (words < 20)
      blockers.push(`Mục “${title}” chỉ có ${words} từ. Kiểm tra nội dung còn thiếu.`);
    const conflict = row && budgetConflict(order.rawPrompt, row.content);
    if (conflict) blockers.push(title + ' · ' + conflict);
    if (spec && row) {
      for (const issue of argumentChecks([...(spec.mandatoryElements ?? []), ...(spec.rubricCriteria ?? [])], row.content, session.outline.slice(0, session.outline.indexOf(row)).map(other=>other.content).join('\n')))
        blockers.push(`${title} · ${issue.problem}`);
      const missing = missingTables(spec.mandatoryElements ?? [], row.content, assignment);
      if (missing.length)
        blockers.push(`${title} · Thiếu bảng bắt buộc hoặc bảng chưa đáp ứng đề · ${missing.join(' ')}`);
    }
    sections.push({
      title,
      words,
      missing: !row,
      target: spec?.targetWords ?? row!.targetWords,
      marks: spec?.markWeight,
      requirements: spec?.mandatoryElements ?? [],
      criteria: mapped,
    });
  }
  const allowShort = /\bshort headings?\b/i.test(assignment) && !/\b(?:exact|verbatim|unchanged) (?:titles?|headings?)\b/i.test(assignment);
  const number = (title: string) => title.match(/^\s*(?:task\s+)?(\d+)[.):\s-]/i)?.[1];
  for (const spec of required) {
    let row = body.find(
      (s) => remaining.has(s) && normalizeHeading(s.title) === normalizeHeading(spec.title),
    );
    if (!row && allowShort && number(spec.title) && spec.rubricCriteria?.length) {
      // Only use a shortened task title with its original rubric mapping and a shared topic.
      const topics = normalizeHeading(spec.title).split(' ').filter(w => w.length >= 4 && !/^(?:task|case|this|that|with|from|your|explain|analyse|evaluate|company)$/.test(w));
      const candidates = body.filter(s => {
        if (!remaining.has(s) || number(s.title) !== number(spec.title)) return false;
        const notes = new Set((s.guidanceNotes ?? '').split(/\r?\n/).map(line => line.trim()));
        return spec.rubricCriteria!.every(c => notes.has(c.trim())) && normalizeHeading(s.title).split(' ').some(w => topics.includes(w));
      });
      if (candidates.length === 1) row = candidates[0];
    }
    if (row) remaining.delete(row);
    add(row, spec);
  }
  remaining.forEach((row) => add(row));
  if (!sections.length) blockers.push('Không có thân bài để kiểm định.');
  const review: ManuscriptReview = { sections, unassigned: criteria.filter((c) => !assigned.has(c)) };
  const wordCountActual = sections.reduce((n, s) => n + s.words, 0);
  const wordCountTarget = order.targetWordCount || session.targetWordCount || 2000;
  const min = bp?.wordRange?.min ?? Math.round(wordCountTarget * 0.9);
  const max = bp?.wordRange?.max ?? Math.round(wordCountTarget * 1.1);
  const wordCountInRange = wordCountActual >= min && wordCountActual <= max;
  const policy = bp?.wordPolicy;
  const violation =
    (!policy || policy.kind === 'hard') &&
    (wordCountActual < min || (wordCountActual > max && !policy?.noOverLimitPenalty));
  const lengthMessage = `Dung lượng: ${wordCountActual} từ (mục tiêu ${min}–${max}).`;
  if (violation) blockers.push(lengthMessage);
  const advisory = !wordCountInRange && !violation ? `Khuyến nghị, không chặn. ${lengthMessage}` : '';
  return { review, blockers, advisory, wordCountActual, wordCountTarget, wordCountInRange };
}

// Compare the actual review excerpts before accepting a restored or edited manuscript.
function citedTextMatches(content: string, evidence: string, excerpts?: string[]) {
  const normalize = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
  const body = normalize(content);
  if (!excerpts?.length) return !!evidence.trim() && body.includes(normalize(evidence));
  return evidence === excerptPreview(excerpts) &&
    excerpts.every(text => !!text.trim() && body.includes(normalize(text)));
}

function matchesReview({ workOrder, blackboard }: Pick<DispatchMission, 'workOrder' | 'blackboard'>) {
  const { independentReview: review, manuscriptVersions, writerSession } = blackboard;
  const current = manuscriptVersions?.at(-1);
  const rows = review?.criteriaMatrix;
  const expected = (workOrder.blueprint?.rubricCriteria ?? []).map(c=>c.trim()).filter(Boolean);
  return !!(current && writerSession && review && review.versionId === current.id &&
    current.fingerprint === fingerprintSession(writerSession) && review.reviewer === 'ai_assisted' &&
    review.coverageComplete === true && Array.isArray(review.findings) && rows?.length &&
    (!expected.length || (expected.length === rows.length && expected.every(c=>rows.some(row=>row.criterion?.trim()===c)))) &&
    rows.every(row=>row.hasSection && row.status === 'located' && row.evidence?.trim() && writerSession.outline.some(s=>
      s.id===row.sectionId && citedTextMatches(s.content, row.evidence, row.excerpts))));
}

export function deliveryStatus(mission: Pick<DispatchMission, 'workOrder' | 'blackboard'>) {
  const { auditSummary: audit, exports } = mission.blackboard;
  const writing =
    mission.workOrder.playbookId === 'full_research_dag' ||
    mission.workOrder.playbookId === 'surgical_revision';
  const fact = audit?.factAudit;
  const independent=mission.blackboard.independentReview;
  const incomplete=independent?.coverageComplete===false;
  const courseProblem = audit?.courseSources?.some(source => source.status !== 'located');
  const needsReview = writing && !matchesReview(mission);
  const openCount = Math.max(
    (independent?.openCritical ?? 0) + (independent?.openMajor ?? 0),
    independent?.findings?.filter(f=>f.status==='open' && f.severity!=='minor').length ?? 0,
  );
  const missingCitations = fact?.status !== 'verified' || !fact.totalInTextCitations ||
    fact.verifiedCitations !== fact.totalInTextCitations;
  const versionId = mission.blackboard.manuscriptVersions?.at(-1)?.id;
  const awaiting = mission.blackboard.pendingRevisions?.filter(
    p => versionId && p.baseVersionId === versionId,
  ).length ?? 0;
  const blocked =
    awaiting > 0 || courseProblem || incomplete || openCount ||
    audit?.passed === false ||
    audit?.blockers?.length ||
    fact?.passed === false ||
    fact?.status === 'unresolved' ||
    fact?.claimStatus === 'unresolved' ||
    fact?.unverifiedCitations?.length ||
    fact?.unresolvedClaimCount ||
    fact?.unresolvedQualitativeClaimCount;
  let state: 'not_applicable' | 'blocked' | 'unchecked' | 'limited' | 'technical';
  if (!audit && !writing) state = 'not_applicable';
  else if (blocked) state = 'blocked';
  else if (audit?.passed !== true) state = 'unchecked';
  else if (missingCitations) state = 'limited';
  else if (needsReview) state = 'unchecked';
  else state = 'technical';
  const label = {
    unchecked: 'Bản nháp chưa kiểm định',
    blocked: incomplete ? 'Bản nháp cần đối chiếu đủ tiêu chí · Kiểm định CHƯA ĐẠT' : 'Bản nháp cần sửa · Kiểm định CHƯA ĐẠT',
    limited: 'Chưa đối chiếu được trích dẫn',
    technical: 'Qua kiểm tra kỹ thuật',
    not_applicable: 'Kết quả tác vụ',
  }[state];
  const available = exports.filter((e) => e.dataUrl).length;
  const files = available
    ? `${available}/${exports.length} tệp có dữ liệu tải xuống.`
    : 'Chưa có tệp tải xuống trong phiên này.';
  const courseRefs = audit?.courseSources ?? [];
  const reasons = [
    awaiting > 0 && `Còn ${awaiting} đề xuất cần tác giả duyệt. Bản tải xuống giữ nguyên nội dung trước khi duyệt.`,
    courseRefs.length > 0 && `Đã định vị ${courseRefs.filter(item => item.status === 'located').length}/${courseRefs.length} mục trong học liệu.`,
    fact?.recordsAvailable === 0 && missingCitations && 'Chưa có bản ghi thư mục để đối chiếu trích dẫn.',
    openCount > 0 && `Còn ${openCount} phiếu cần sửa từ phản biện độc lập.`,
    audit && missingCitations && state !== 'limited' && 'Chưa đối chiếu được đầy đủ trích dẫn.',
    courseProblem && 'Cần kiểm tra lại vị trí trích dẫn học liệu.',
    needsReview && 'Chưa có phản biện độc lập đủ bằng chứng trên bản thảo hiện tại.',
  ].filter(Boolean).join(' ');
  const message = `${label}. ${reasons ? reasons + ' ' : ''}${files}${state === 'technical' ? ' Cần đọc đối chiếu lập luận và bằng chứng với rubric.' : ''}`;
  return {
    state,
    label,
    message,
    files,
    draft: state === 'unchecked' || state === 'blocked' || state === 'limited',
  };
}

/** Reconcile a single budget calculation with the amount quoted elsewhere in the same answer. */
export function budgetConflict(question: string, text: string): string | undefined {
  if (!/ngân sách/i.test(question) || !/dư|còn lại/i.test(question)) return;
  const facts = new Set(
    Array.from(question.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*triệu/gi), (m) => m[1]),
  );
  const equations = [
    ...text.matchAll(
      /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:triệu)?\s*[-−–]\s*(\d+(?:[.,]\d+)?)\s*(?:triệu)?\s*=\s*(\d+(?:[.,]\d+)?)\s*triệu/gi,
    ),
  ];
  if (equations.length !== 1) return;
  const [, left, right, result] = equations[0];
  if (!facts.has(left) || !facts.has(right)) return;
  const num = (value: string) => Number(value.replace(',', '.'));
  const remainder = num(left) - num(right);
  const stated = Array.from(
    text.matchAll(
      /(?:dư|còn lại)\s*(?:là|:)?\s*(\d+(?:[.,]\d+)?)\s*triệu|(?<![\d.,])(\d+(?:[.,]\d+)?)\s*triệu\s+dư/gi,
    ),
    (m) => m[1] ?? m[2],
  );
  if ([result, ...stated].some((v) => Math.abs(num(v) - remainder) > 1e-8)) {
    return `Kiểm tra tiền dư. ${left} − ${right} = ${Number(remainder.toFixed(8))} triệu. Đối chiếu mọi số tiền còn lại với phép tính và từng phương án.`;
  }
}
