import dns from "node:dns/promises";
import net from "node:net";
import {
  classifySourceCategoryV3,
  mergeCandidateDocsV3,
  type CandidateDocV3,
} from "./similarity-matcher-v3.js";

const SERVER_UA =
  "AssignMartAcademicIntegrity/3.0 (https://assignmart.forum; mailto:support@assignmart.forum)";
const GLOBAL_DEEP_BUDGET_MS = 6_200;
const SINGLE_API_TIMEOUT_MS = 2_800;
const SINGLE_PAGE_TIMEOUT_MS = 2_200;
const MAX_PAGE_BYTES = 180_000;
const MAX_EXTRACTED_TEXT_CHARS = 22_000;

export interface DeepSourcesQueryRequest {
  queries: string[];
  citedUrls?: string[];
  isVietnamese?: boolean;
  maxQueries?: number;
}

export interface DeepSourcesQueryResponse {
  candidates: CandidateDocV3[];
  queriedProviders: string[];
  durationMs: number;
  optionalWebSearchEnabled: boolean;
}

// ============================================================================
// SSRF-HARDENED PUBLIC URL FETCHER (BLOCKS ALL PRIVATE/LOCAL/METADATA IPS)
// ============================================================================

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let val = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number.parseInt(p, 10);
    if (n < 0 || n > 255) return null;
    val = (val << 8) | n;
  }
  return val >>> 0;
}

function inIpv4Cidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const base = ipv4ToInt(baseIp);
  if (base === null) return true;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  const version = net.isIP(ip);
  if (version === 0) return true;

  if (version === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    return (
      inIpv4Cidr(n, "0.0.0.0", 8) || // Current network
      inIpv4Cidr(n, "10.0.0.0", 8) || // RFC1918 private
      inIpv4Cidr(n, "100.64.0.0", 10) || // CGNAT
      inIpv4Cidr(n, "127.0.0.0", 8) || // Loopback
      inIpv4Cidr(n, "169.254.0.0", 16) || // Link-local & AWS/GCP/Azure metadata
      inIpv4Cidr(n, "172.16.0.0", 12) || // RFC1918 private
      inIpv4Cidr(n, "192.0.0.0", 24) || // IETF protocol assignments
      inIpv4Cidr(n, "192.0.2.0", 24) || // TEST-NET-1
      inIpv4Cidr(n, "192.168.0.0", 16) || // RFC1918 private
      inIpv4Cidr(n, "198.18.0.0", 15) || // Benchmarking
      inIpv4Cidr(n, "198.51.100.0", 24) || // TEST-NET-2
      inIpv4Cidr(n, "203.0.113.0", 24) || // TEST-NET-3
      inIpv4Cidr(n, "224.0.0.0", 4) || // Multicast
      inIpv4Cidr(n, "240.0.0.0", 4) // Reserved & Broadcast
    );
  }

  // IPv6 checks
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (net.isIP(mapped) === 4) return isPrivateOrReservedIp(mapped);
    // Hex-encoded IPv4-mapped IPv6 like ::ffff:7f00:1
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16);
      const lo = Number.parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isPrivateOrReservedIp(dotted);
    }
    return true;
  }
  const firstHextet = ip.split(":")[0] || "0";
  const firstNum = Number.parseInt(firstHextet, 16);
  if (!Number.isFinite(firstNum)) return true;
  // fc00::/7 (Unique Local), fe80::/10 (Link-Local), ff00::/8 (Multicast), fec0::/10 (Site-Local)
  if ((firstNum & 0xfe00) === 0xfc00) return true;
  if ((firstNum & 0xffc0) === 0xfe80) return true;
  if ((firstNum & 0xffc0) === 0xfec0) return true;
  if ((firstNum & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation
  if (ip.startsWith("2001:db8:") || ip.startsWith("2001:0db8:")) return true;
  return false;
}

export async function validatePublicUrlForSsrf(rawUrl: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") return null;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa") ||
    host === "metadata.google.internal"
  ) {
    return null;
  }

  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (net.isIP(unbracketed) !== 0) {
    return isPrivateOrReservedIp(unbracketed) ? null : parsed;
  }

  try {
    const records = await dns.lookup(unbracketed, { all: true });
    if (!records || records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

function stripBoilerplateHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtmlEntities(titleMatch?.[1] ?? "").trim().slice(0, 220);

  // Focus on <article> or <main> when present to cut nav/footer noise
  const mainMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const target = mainMatch ? mainMatch[1] : html;

  const cleaned = target
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|button)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|blockquote|br)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const text = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, MAX_EXTRACTED_TEXT_CHARS);

  return { title, text };
}

function decodeHtmlEntities(raw: string): string {
  return String(raw || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : " ";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : " ";
    });
}

async function readResponseTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const take = Math.min(value.byteLength, maxBytes - total);
      chunks.push(take === value.byteLength ? value : value.subarray(0, take));
      total += take;
      if (total >= maxBytes) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore stream cancel error
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

/**
 * Safely fetches a public web page or XML document with strict SSRF protection,
 * manual redirect re-validation (max 2 hops), timeout, and byte cap.
 */
export async function safeFetchPublicUrlText(
  rawUrl: string,
  parentSignal?: AbortSignal,
  timeoutMs = SINGLE_PAGE_TIMEOUT_MS
): Promise<{ finalUrl: string; title: string; text: string } | null> {
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= 2; hop += 1) {
    if (parentSignal?.aborted) return null;
    const valid = await validatePublicUrlForSsrf(currentUrl);
    if (!valid) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const res = await fetch(valid.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": SERVER_UA,
          Accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.1",
        },
        signal: controller.signal,
        cache: "no-store",
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc || hop === 2) return null;
        currentUrl = new URL(loc, valid).toString();
        continue;
      }

      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (
        ct &&
        !ct.includes("text/html") &&
        !ct.includes("text/plain") &&
        !ct.includes("xml") &&
        !ct.includes("xhtml")
      ) {
        return null;
      }

      const raw = await readResponseTextCapped(res, MAX_PAGE_BYTES);
      if (ct.includes("text/plain")) {
        return {
          finalUrl: valid.toString(),
          title: valid.hostname,
          text: raw.trim().slice(0, MAX_EXTRACTED_TEXT_CHARS),
        };
      }

      const { title, text } = stripBoilerplateHtmlToText(raw);
      if (text.split(/\s+/).length < 25) return null;
      return { finalUrl: valid.toString(), title: title || valid.hostname, text };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    }
  }

  return null;
}

// ============================================================================
// SERVER-SIDE ACADEMIC, THESIS & FULL-TEXT CONNECTORS
// ============================================================================

async function fetchApiText(
  url: string,
  parentSignal: AbortSignal,
  extraHeaders?: Record<string, string>,
  timeoutMs = SINGLE_API_TIMEOUT_MS
): Promise<string | null> {
  if (parentSignal.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  parentSignal.addEventListener("abort", onParentAbort, { once: true });

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": SERVER_UA,
        Accept: "application/json,application/xml,text/xml,*/*",
        ...(extraHeaders ?? {}),
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", onParentAbort);
  }
}

function stripXmlTags(raw: string): string {
  return decodeHtmlEntities(String(raw || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function formatAuthors(names: string[], totalCount?: number): string {
  const clean = names.map((n) => n.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (clean.length === 0) return "";
  const tot = totalCount ?? clean.length;
  if (tot > 4 || clean.length > 4) return `${clean.slice(0, 3).join(", ")}, et al.`;
  return clean.join(", ");
}

function formatCitation(author: string, title: string, venue: string, year: string): string {
  const a = author.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const t = title.replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
  const v = venue.replace(/\s+/g, " ").trim();
  const y = year.replace(/\s+/g, " ").trim();
  const body = [t ? `"${t}"` : "", v, y].filter(Boolean).join(", ");
  if (a && body) return `${a}. ${body}`;
  return body || (a ? `${a}.` : "Academic Publication");
}

async function fetchArxivDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 130));
  const raw = await fetchApiText(
    `https://export.arxiv.org/api/query?search_query=all:${encoded}&start=0&max_results=3`,
    signal
  );
  if (!raw) return [];
  const entries = raw.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
  const out: CandidateDocV3[] = [];
  let fetchedFullHtml = false;

  for (const entry of entries) {
    const title = stripXmlTags(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
    const summary = stripXmlTags(entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? "");
    const link = (entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? "").trim();
    const pub = (entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] ?? "").trim();
    const yearStr = /^\d{4}/.test(pub) ? pub.slice(0, 4) : "";
    const authors = [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) =>
      stripXmlTags(m[1] ?? "")
    );
    const authorStr = formatAuthors(authors);
    let fullText = `${title}. ${summary}`.replace(/^\.\s*|\s*\.$/g, "").trim();

    // Attempt full-text HTML extraction for the top hit (arXiv HTML5 open full papers!)
    if (!fetchedFullHtml && !signal.aborted) {
      const idMatch = link.match(/arxiv\.org\/abs\/([0-9]{4}\.[0-9]{4,5}(?:v\d+)?)/i);
      if (idMatch?.[1]) {
        fetchedFullHtml = true;
        const page = await safeFetchPublicUrlText(
          `https://arxiv.org/html/${idMatch[1]}`,
          signal,
          1_800
        );
        if (page && page.text.length > fullText.length) {
          fullText = `${fullText}\n\n${page.text}`.slice(0, MAX_EXTRACTED_TEXT_CHARS);
        }
      }
    }

    if (fullText.split(/\s+/).length >= 8) {
      out.push({
        sourceId: `arxiv:${link || title.slice(0, 32)}`,
        category: "Publication",
        name: formatCitation(authorStr, title || "arXiv Preprint", "arXiv", yearStr),
        title: title || "arXiv Preprint",
        url: link,
        text: fullText,
        provider: "arxiv",
      });
    }
  }
  return out;
}

async function fetchEuropePmcDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 130));
  const raw = await fetchApiText(
    `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encoded}&format=json&pageSize=3&resultType=core`,
    signal
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      resultList?: { result?: Array<Record<string, unknown>> };
    };
    const out: CandidateDocV3[] = [];
    let fetchedFullXml = false;

    for (const it of data.resultList?.result ?? []) {
      const title = stripXmlTags(String(it.title ?? ""));
      const abstract = stripXmlTags(String(it.abstractText ?? ""));
      const authorStr = String(it.authorString ?? "").trim().replace(/\.$/, "");
      const jInfo = it.journalInfo as { journal?: { title?: string } } | undefined;
      const venue = jInfo?.journal?.title || String(it.journalTitle ?? "") || "Europe PMC";
      const yearStr = String(it.pubYear ?? "").trim();
      const doi = String(it.doi ?? "").trim();
      const pmcid = String(it.pmcid ?? "").trim();
      const link = doi
        ? `https://doi.org/${doi}`
        : it.id
          ? `https://europepmc.org/article/${String(it.source ?? "MED")}/${String(it.id)}`
          : "";
      let text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();

      // Upgrade Open-Access Europe PMC articles to FULL-TEXT JATS XML!
      if (!fetchedFullXml && pmcid && /^PMC\d+$/i.test(pmcid) && !signal.aborted) {
        fetchedFullXml = true;
        const xmlRaw = await fetchApiText(
          `https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`,
          signal,
          undefined,
          2_000
        );
        if (xmlRaw) {
          const bodyMatch = xmlRaw.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
          const bodyPlain = stripXmlTags(bodyMatch ? bodyMatch[1] : xmlRaw).slice(
            0,
            MAX_EXTRACTED_TEXT_CHARS
          );
          if (bodyPlain.length > text.length) {
            text = `${text}\n\n${bodyPlain}`.slice(0, MAX_EXTRACTED_TEXT_CHARS);
          }
        }
      }

      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `europepmc:${doi || pmcid || String(it.id ?? title.slice(0, 32))}`,
          category: "Publication",
          name: formatCitation(authorStr, title || "Europe PMC", venue, yearStr),
          title: title || "Europe PMC",
          url: link,
          doi: doi || undefined,
          text,
          provider: "europepmc",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchPubMedDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 110));
  const searchRaw = await fetchApiText(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encoded}&retmax=2&retmode=json`,
    signal,
    undefined,
    1_900
  );
  if (!searchRaw) return [];
  try {
    const sData = JSON.parse(searchRaw) as { esearchresult?: { idlist?: string[] } };
    const ids = (sData.esearchresult?.idlist ?? []).slice(0, 2);
    if (ids.length === 0) return [];

    const xmlRaw = await fetchApiText(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${ids.join(",")}&retmode=xml`,
      signal,
      undefined,
      2_000
    );
    if (!xmlRaw) return [];

    const articles = xmlRaw.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/g) ?? [];
    const out: CandidateDocV3[] = [];
    for (const art of articles) {
      const pmid = stripXmlTags(art.match(/<PMID[^>]*>([\s\S]*?)<\/PMID>/)?.[1] ?? "");
      const title = stripXmlTags(art.match(/<ArticleTitle>([\s\S]*?)<\/ArticleTitle>/)?.[1] ?? "");
      const absParts = [...art.matchAll(/<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/g)].map((m) =>
        stripXmlTags(m[1] ?? "")
      );
      const abstract = absParts.join(" ").trim();
      const journal =
        stripXmlTags(art.match(/<Title>([\s\S]*?)<\/Title>/)?.[1] ?? "") || "PubMed";
      const yearStr = stripXmlTags(art.match(/<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/)?.[1] ?? "");
      const doiMatch = art.match(/<ArticleId IdType="doi">([\s\S]*?)<\/ArticleId>/);
      const doi = doiMatch ? stripXmlTags(doiMatch[1]) : "";
      const authorNames = [
        ...art.matchAll(/<Author[^>]*>[\s\S]*?<LastName>([\s\S]*?)<\/LastName>[\s\S]*?<\/Author>/g),
      ].map((m) => stripXmlTags(m[1] ?? ""));

      const text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `pubmed:${pmid || doi || title.slice(0, 32)}`,
          category: "Publication",
          name: formatCitation(formatAuthors(authorNames), title || "PubMed Article", journal, yearStr),
          title: title || "PubMed Article",
          url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : doi ? `https://doi.org/${doi}` : "",
          doi: doi || undefined,
          text,
          provider: "pubmed",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchOpenAireDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 120));
  const raw = await fetchApiText(
    `https://api.openaire.eu/search/publications?keywords=${encoded}&format=json&size=3`,
    signal
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      response?: { results?: { result?: Array<Record<string, unknown>> } };
    };
    const results = data.response?.results?.result ?? [];
    const out: CandidateDocV3[] = [];
    for (const r of results) {
      const meta = (
        (r.metadata as Record<string, unknown> | undefined)?.["oaf:entity"] as
          | Record<string, unknown>
          | undefined
      )?.["oaf:result"] as Record<string, unknown> | undefined;
      if (!meta) continue;

      const extractVal = (field: unknown): string => {
        if (!field) return "";
        if (typeof field === "string") return field;
        if (Array.isArray(field)) {
          return field.map(extractVal).filter(Boolean).join(" ");
        }
        if (typeof field === "object" && "$" in (field as Record<string, unknown>)) {
          return String((field as Record<string, unknown>).$ ?? "");
        }
        return "";
      };

      const titleField = Array.isArray(meta.title) ? meta.title[0] : meta.title;
      const title = stripXmlTags(extractVal(titleField)).slice(0, 180);
      const desc = stripXmlTags(extractVal(meta.description)).slice(0, 3000);
      const resType = JSON.stringify(meta.resourcetype ?? "").toLowerCase();
      const publisher = stripXmlTags(extractVal(meta.publisher)) || "OpenAIRE Research Graph";
      const dateStr = extractVal(meta.dateofacceptance);
      const yearStr = /^\d{4}/.test(dateStr) ? dateStr.slice(0, 4) : "";
      const creatorsRaw = Array.isArray(meta.creator)
        ? meta.creator
        : meta.creator
          ? [meta.creator]
          : [];
      const authors = creatorsRaw.slice(0, 4).map(extractVal).filter(Boolean);

      // Extract PID / DOI or webresource URL
      let doi = "";
      const pids = Array.isArray(meta.pid) ? meta.pid : meta.pid ? [meta.pid] : [];
      for (const p of pids) {
        const v = extractVal(p);
        if (/^10\.\d{4,9}\//.test(v)) {
          doi = v;
          break;
        }
      }
      const link = doi ? `https://doi.org/${doi}` : "https://explore.openaire.eu/";
      const category = classifySourceCategoryV3({
        provider: "openaire",
        title,
        venue: publisher,
        url: link,
        resourceType: resType,
      });

      const text = `${title}. ${desc}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `openaire:${doi || title.slice(0, 36)}`,
          category,
          name: formatCitation(formatAuthors(authors), title || publisher, publisher, yearStr),
          title: title || publisher,
          url: link,
          doi: doi || undefined,
          text,
          provider: "openaire",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchDataCiteDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 120));
  const raw = await fetchApiText(
    `https://api.datacite.org/dois?query=${encoded}&page[size]=3`,
    signal
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      data?: Array<{ id?: string; attributes?: Record<string, unknown> }>;
    };
    const out: CandidateDocV3[] = [];
    for (const item of data.data ?? []) {
      const a = item.attributes ?? {};
      const titles = Array.isArray(a.titles) ? (a.titles as Array<{ title?: string }>) : [];
      const title = stripXmlTags(titles[0]?.title ?? "");
      const descs = Array.isArray(a.descriptions)
        ? (a.descriptions as Array<{ description?: string }>)
        : [];
      const desc = stripXmlTags(descs.map((d) => d.description ?? "").join(" ")).slice(0, 3000);
      const creators = Array.isArray(a.creators)
        ? (a.creators as Array<{ name?: string }>).slice(0, 4).map((c) => c.name ?? "")
        : [];
      const publisher = String(a.publisher ?? "").trim() || "DataCite";
      const yearStr = a.publicationYear ? String(a.publicationYear) : "";
      const doi = String(a.doi ?? item.id ?? "").trim();
      const link = String(a.url ?? "") || (doi ? `https://doi.org/${doi}` : "");
      const types = (a.types as Record<string, unknown> | undefined) ?? {};
      const resType = `${String(types.resourceTypeGeneral ?? "")} ${String(types.resourceType ?? "")}`;

      const category = classifySourceCategoryV3({
        provider: "datacite",
        title,
        venue: publisher,
        url: link,
        resourceType: resType,
      });

      const text = `${title}. ${desc}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `datacite:${doi || title.slice(0, 36)}`,
          category,
          name: formatCitation(formatAuthors(creators), title || publisher, publisher, yearStr),
          title: title || publisher,
          url: link,
          doi: doi || undefined,
          text,
          provider: "datacite",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchZenodoDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 120));
  const raw = await fetchApiText(
    `https://zenodo.org/api/records?q=${encoded}&size=2`,
    signal
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as { hits?: { hits?: Array<Record<string, unknown>> } };
    const out: CandidateDocV3[] = [];
    for (const h of data.hits?.hits ?? []) {
      const meta = (h.metadata as Record<string, unknown> | undefined) ?? {};
      const title = stripXmlTags(String(meta.title ?? ""));
      const desc = stripXmlTags(String(meta.description ?? "")).slice(0, 3000);
      const creators = Array.isArray(meta.creators)
        ? (meta.creators as Array<{ name?: string }>).slice(0, 4).map((c) => c.name ?? "")
        : [];
      const pubDate = String(meta.publication_date ?? "");
      const yearStr = /^\d{4}/.test(pubDate) ? pubDate.slice(0, 4) : "";
      const links = (h.links as Record<string, string> | undefined) ?? {};
      const link = links.self_html || links.html || String(h.doi_url ?? "");
      const doi = String(h.doi ?? meta.doi ?? "").trim();
      const resType = JSON.stringify(meta.resource_type ?? "");
      const category = classifySourceCategoryV3({
        provider: "zenodo",
        title,
        venue: "Zenodo",
        url: link,
        resourceType: resType,
      });

      const text = `${title}. ${desc}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `zenodo:${String(h.id ?? doi ?? title.slice(0, 32))}`,
          category,
          name: formatCitation(formatAuthors(creators), title || "Zenodo Record", "Zenodo", yearStr),
          title: title || "Zenodo Record",
          url: link,
          doi: doi || undefined,
          text,
          provider: "zenodo",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchOsfDeep(query: string, signal: AbortSignal): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 100));
  const raw = await fetchApiText(
    `https://api.osf.io/v2/nodes/?filter[title]=${encoded}&page[size]=2`,
    signal
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      data?: Array<{ id?: string; attributes?: Record<string, unknown>; links?: Record<string, string> }>;
    };
    const out: CandidateDocV3[] = [];
    for (const item of data.data ?? []) {
      const a = item.attributes ?? {};
      const title = stripXmlTags(String(a.title ?? ""));
      const desc = stripXmlTags(String(a.description ?? "")).slice(0, 2500);
      const link = item.links?.html || (item.id ? `https://osf.io/${item.id}/` : "");
      const created = String(a.date_created ?? "");
      const yearStr = /^\d{4}/.test(created) ? created.slice(0, 4) : "";
      const text = `${title}. ${desc}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `osf:${item.id ?? title.slice(0, 32)}`,
          category: "Publication",
          name: formatCitation("", title || "OSF Research", "Open Science Framework", yearStr),
          title: title || "OSF Research",
          url: link,
          text,
          provider: "osf",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchInternetArchiveDeep(
  query: string,
  signal: AbortSignal
): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 110));
  const raw = await fetchApiText(
    `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype:texts&fl[]=identifier,title,description,creator,year&rows=2&output=json`,
    signal
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as {
      response?: { docs?: Array<Record<string, unknown>> };
    };
    const out: CandidateDocV3[] = [];
    for (const d of data.response?.docs ?? []) {
      const id = String(d.identifier ?? "").trim();
      const title = stripXmlTags(
        Array.isArray(d.title) ? String(d.title[0] ?? "") : String(d.title ?? "")
      );
      const desc = stripXmlTags(
        Array.isArray(d.description)
          ? d.description.map(String).join(" ")
          : String(d.description ?? "")
      ).slice(0, 2600);
      const creator = Array.isArray(d.creator)
        ? d.creator.slice(0, 3).map(String).join(", ")
        : String(d.creator ?? "");
      const yearStr = d.year ? String(d.year) : "";
      const link = id ? `https://archive.org/details/${id}` : "";
      const text = `${title}. ${desc}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `archive:${id || title.slice(0, 32)}`,
          category: classifySourceCategoryV3({
            rawCategory: "Internet",
            provider: "archive",
            title,
            venue: "archive.org",
            url: link,
          }),
          name: creator ? formatCitation(creator, title, "Internet Archive", yearStr) : "archive.org",
          title: title || "Internet Archive Text",
          url: link,
          text,
          provider: "archive",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchSemanticScholarDeep(
  query: string,
  signal: AbortSignal
): Promise<CandidateDocV3[]> {
  const encoded = encodeURIComponent(query.slice(0, 120));
  const apiKey = process.env.SEMANTIC_SCHOLAR_API_KEY?.trim();
  const raw = await fetchApiText(
    `https://api.semanticscholar.org/graph/v1/paper/search?query=${encoded}&limit=3&fields=title,abstract,venue,url,authors,year,externalIds`,
    signal,
    apiKey ? { "x-api-key": apiKey } : undefined,
    1_900
  );
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as { data?: Array<Record<string, unknown>> };
    const out: CandidateDocV3[] = [];
    for (const item of data.data ?? []) {
      const title = String(item.title ?? "").trim();
      const abstract = String(item.abstract ?? "").trim();
      const venue = String(item.venue ?? "").trim() || "Semantic Scholar";
      const link = String(item.url ?? "").trim();
      const extIds = (item.externalIds as Record<string, string> | undefined) ?? {};
      const doi = String(extIds.DOI ?? "").trim();
      const authors = Array.isArray(item.authors)
        ? (item.authors as Array<{ name?: string }>).slice(0, 4).map((a) => a.name ?? "")
        : [];
      const yearStr = item.year ? String(item.year) : "";
      const text = `${title}. ${abstract}`.replace(/^\.\s*|\s*\.$/g, "").trim();
      if (text.split(/\s+/).length >= 8) {
        out.push({
          sourceId: `s2:${String(item.paperId ?? doi ?? title.slice(0, 32))}`,
          category: "Publication",
          name: formatCitation(formatAuthors(authors), title || "Semantic Scholar", venue, yearStr),
          title: title || "Semantic Scholar",
          url: link,
          doi: doi || undefined,
          text,
          provider: "semanticscholar",
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

// ============================================================================
// OPTIONAL COMMERCIAL OPEN-WEB SEARCH PROVIDERS (AUTO-ENABLED WHEN KEY EXISTS)
// ============================================================================

async function fetchOptionalCommercialWebSearch(
  queries: string[],
  signal: AbortSignal
): Promise<{ candidates: CandidateDocV3[]; providers: string[] }> {
  const serperKey = process.env.SERPER_API_KEY?.trim();
  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  const tavilyKey = process.env.TAVILY_API_KEY?.trim();
  if (!serperKey && !braveKey && !tavilyKey) {
    return { candidates: [], providers: [] };
  }

  const providers: string[] = [];
  const rawLinks: Array<{ url: string; title: string; snippet: string; provider: string }> = [];
  const topQueries = queries.slice(0, 3);

  const tasks: Array<Promise<void>> = [];

  if (serperKey) {
    providers.push("serper-web");
    for (const q of topQueries) {
      tasks.push(
        (async () => {
          try {
            const res = await fetch("https://google.serper.dev/search", {
              method: "POST",
              headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
              body: JSON.stringify({ q: q.slice(0, 140), num: 4 }),
              signal,
            });
            if (!res.ok) return;
            const data = (await res.json()) as {
              organic?: Array<{ title?: string; link?: string; snippet?: string }>;
            };
            for (const o of data.organic ?? []) {
              if (o.link) {
                rawLinks.push({
                  url: o.link,
                  title: String(o.title ?? ""),
                  snippet: String(o.snippet ?? ""),
                  provider: "serper-web",
                });
              }
            }
          } catch {
            // ignore
          }
        })()
      );
    }
  } else if (braveKey) {
    providers.push("brave-web");
    for (const q of topQueries) {
      tasks.push(
        (async () => {
          const text = await fetchApiText(
            `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q.slice(0, 140))}&count=4`,
            signal,
            { "X-Subscription-Token": braveKey }
          );
          if (!text) return;
          try {
            const data = JSON.parse(text) as {
              web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
            };
            for (const r of data.web?.results ?? []) {
              if (r.url) {
                rawLinks.push({
                  url: r.url,
                  title: String(r.title ?? ""),
                  snippet: String(r.description ?? ""),
                  provider: "brave-web",
                });
              }
            }
          } catch {
            // ignore
          }
        })()
      );
    }
  } else if (tavilyKey) {
    providers.push("tavily-web");
    for (const q of topQueries) {
      tasks.push(
        (async () => {
          try {
            const res = await fetch("https://api.tavily.com/search", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                api_key: tavilyKey,
                query: q.slice(0, 140),
                max_results: 4,
                include_raw_content: true,
              }),
              signal,
            });
            if (!res.ok) return;
            const data = (await res.json()) as {
              results?: Array<{
                title?: string;
                url?: string;
                content?: string;
                raw_content?: string;
              }>;
            };
            for (const r of data.results ?? []) {
              if (r.url) {
                rawLinks.push({
                  url: r.url,
                  title: String(r.title ?? ""),
                  snippet: String(r.raw_content || r.content || "").slice(0, MAX_EXTRACTED_TEXT_CHARS),
                  provider: "tavily-web",
                });
              }
            }
          } catch {
            // ignore
          }
        })()
      );
    }
  }

  await Promise.allSettled(tasks);

  // Enrich top 4 unique web hits via SSRF-safe page text extraction
  const uniqueLinks: typeof rawLinks = [];
  const seenUrl = new Set<string>();
  for (const item of rawLinks) {
    if (!seenUrl.has(item.url)) {
      seenUrl.add(item.url);
      uniqueLinks.push(item);
    }
  }

  const candidates: CandidateDocV3[] = [];
  await Promise.allSettled(
    uniqueLinks.slice(0, 5).map(async (item) => {
      let host = item.provider;
      try {
        host = new URL(item.url).hostname.replace(/^www\./i, "");
      } catch {
        // fallback
      }
      let fullText = `${item.title}. ${item.snippet}`.trim();
      if (fullText.length < 1_200 && !signal.aborted) {
        const fetched = await safeFetchPublicUrlText(item.url, signal, 1_800);
        if (fetched && fetched.text.length > fullText.length) {
          fullText = `${item.title}. ${fetched.text}`.slice(0, MAX_EXTRACTED_TEXT_CHARS);
        }
      }
      if (fullText.split(/\s+/).length >= 10) {
        candidates.push({
          sourceId: `${item.provider}:${item.url}`,
          category: classifySourceCategoryV3({
            rawCategory: "Internet",
            provider: item.provider,
            title: item.title,
            venue: host,
            url: item.url,
          }),
          name: host,
          title: item.title || host,
          url: item.url,
          text: fullText,
          provider: item.provider,
        });
      }
    })
  );

  return { candidates, providers };
}

// ============================================================================
// MAIN DEEP-SOURCES AGGREGATOR (STRICT 6.2s BUDGET FOR NETLIFY FREE)
// ============================================================================

export async function runDeepSourcesSearch(
  req: DeepSourcesQueryRequest
): Promise<DeepSourcesQueryResponse> {
  const startedAt = Date.now();
  const cleanQueries = (req.queries ?? [])
    .map((q) => String(q ?? "").replace(/\s+/g, " ").trim().slice(0, 160))
    .filter((q) => q.split(/\s+/).length >= 3)
    .slice(0, Math.min(8, req.maxQueries ?? 6));

  const cleanCitedUrls = (req.citedUrls ?? [])
    .map((u) => String(u ?? "").trim())
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, 3);

  if (cleanQueries.length === 0 && cleanCitedUrls.length === 0) {
    return {
      candidates: [],
      queriedProviders: [],
      durationMs: 0,
      optionalWebSearchEnabled: false,
    };
  }

  const globalController = new AbortController();
  const globalTimer = setTimeout(() => globalController.abort(), GLOBAL_DEEP_BUDGET_MS);

  const queriedProviders = new Set<string>([
    "arxiv",
    "europepmc",
    "pubmed",
    "openaire",
    "datacite",
    "zenodo",
    "osf",
    "archive",
    "semanticscholar",
  ]);

  const tasks: Array<Promise<CandidateDocV3[]>> = [];

  if (cleanQueries.length > 0) {
    const q0 = cleanQueries[0];
    // Fan out primary query across all 9 non-CORS global repositories
    tasks.push(fetchArxivDeep(q0, globalController.signal));
    tasks.push(fetchEuropePmcDeep(q0, globalController.signal));
    tasks.push(fetchPubMedDeep(q0, globalController.signal));
    tasks.push(fetchOpenAireDeep(q0, globalController.signal));
    tasks.push(fetchDataCiteDeep(q0, globalController.signal));
    tasks.push(fetchZenodoDeep(q0, globalController.signal));
    tasks.push(fetchOsfDeep(q0, globalController.signal));
    tasks.push(fetchInternetArchiveDeep(q0, globalController.signal));
    tasks.push(fetchSemanticScholarDeep(q0, globalController.signal));

    // Fan out additional stratified queries across highest-recall repositories
    for (let i = 1; i < cleanQueries.length; i += 1) {
      const qi = cleanQueries[i];
      tasks.push(fetchOpenAireDeep(qi, globalController.signal));
      tasks.push(fetchEuropePmcDeep(qi, globalController.signal));
      tasks.push(fetchDataCiteDeep(qi, globalController.signal));
      if (i <= 2) {
        tasks.push(fetchArxivDeep(qi, globalController.signal));
        tasks.push(fetchPubMedDeep(qi, globalController.signal));
      }
      if (i <= 3) {
        tasks.push(fetchZenodoDeep(qi, globalController.signal));
        tasks.push(fetchInternetArchiveDeep(qi, globalController.signal));
      }
    }
  }

  // Also fetch cited public URLs safely (SSRF-hardened)
  for (const url of cleanCitedUrls) {
    tasks.push(
      (async () => {
        const fetched = await safeFetchPublicUrlText(url, globalController.signal, 2_000);
        if (!fetched) return [];
        let host = "cited-url";
        try {
          host = new URL(fetched.finalUrl).hostname.replace(/^www\./i, "");
        } catch {
          // ignore
        }
        return [
          {
            sourceId: `cited:${fetched.finalUrl}`,
            category: classifySourceCategoryV3({
              rawCategory: "Internet",
              provider: "cited-url",
              title: fetched.title,
              venue: host,
              url: fetched.finalUrl,
            }),
            name: host,
            title: fetched.title || host,
            url: fetched.finalUrl,
            text: fetched.text,
            provider: "cited-url",
          },
        ];
      })()
    );
  }

  const optionalWebPromise = fetchOptionalCommercialWebSearch(cleanQueries, globalController.signal);

  try {
    const [settled, optWeb] = await Promise.all([
      Promise.allSettled(tasks),
      optionalWebPromise,
    ]);

    const rawCandidates: CandidateDocV3[] = [];
    for (const s of settled) {
      if (s.status === "fulfilled" && Array.isArray(s.value)) {
        rawCandidates.push(...s.value);
      }
    }
    rawCandidates.push(...optWeb.candidates);
    for (const p of optWeb.providers) queriedProviders.add(p);
    if (cleanCitedUrls.length > 0) queriedProviders.add("cited-url");

    const merged = mergeCandidateDocsV3(rawCandidates);

    return {
      candidates: merged,
      queriedProviders: [...queriedProviders],
      durationMs: Date.now() - startedAt,
      optionalWebSearchEnabled: optWeb.providers.length > 0,
    };
  } finally {
    clearTimeout(globalTimer);
  }
}
