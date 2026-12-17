export type FeedNewsItem = {
  title: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  publishedAt: string;
  language: string;
};

export type RssOptions = {
  url: string;
  language: string;
  fallbackSourceName: string;
  fixedSourceName?: string;
};

export function safeUrl(value: string, base?: string) {
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export function domainFrom(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLocaleLowerCase();
  } catch {
    return "unknown";
  }
}

export function decodeEntities(value: string) {
  const named: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", middot: "·",
    ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…", mdash: "—", ndash: "–",
  };
  return value
    .replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&([a-z]+);/gi, (entity, name: string) => named[name.toLocaleLowerCase()] ?? entity)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string) {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeEntities(match[1]) : "";
}

function extractAttribute(block: string, tag: string, attribute: string) {
  const match = block.match(new RegExp(`<${tag}\\b[^>]*\\b${attribute}=["']([^"']+)["'][^>]*>`, "i"));
  return match ? decodeEntities(match[1]) : "";
}

export function parsePublishedAt(value: string) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? "" : timestamp.toISOString();
}

export function parseRssItems(xml: string, options: RssOptions): FeedNewsItem[] {
  if (!/<rss|<feed|<rdf:RDF/i.test(xml)) throw new Error("返回内容不是 RSS/Atom");
  const blocks = [
    ...xml.matchAll(/<item\b[\s\S]*?<\/item>/gi),
    ...xml.matchAll(/<entry\b[\s\S]*?<\/entry>/gi),
  ];
  return blocks.slice(0, 100).flatMap((match): FeedNewsItem[] => {
    const block = match[0];
    const linkValue = extractTag(block, "link") || extractAttribute(block, "link", "href");
    const link = safeUrl(linkValue, options.url);
    const feedSourceName = extractTag(block, "source") || extractTag(block, "News:Source");
    const sourceName = options.fixedSourceName || feedSourceName || extractTag(block, "dc:creator") || options.fallbackSourceName;
    const sourceUrl = safeUrl(extractAttribute(block, "source", "url"), options.url);
    const rawTitle = extractTag(block, "title");
    const suffix = feedSourceName ? ` - ${feedSourceName}` : "";
    const title = suffix && rawTitle.endsWith(suffix) ? rawTitle.slice(0, -suffix.length).trim() : rawTitle;
    const publishedAt = parsePublishedAt(
      extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated") || extractTag(block, "dc:date"),
    );
    if (!link || !title || !publishedAt) return [];
    return [{
      title,
      url: link,
      sourceName,
      sourceDomain: sourceUrl ? domainFrom(sourceUrl) : options.fixedSourceName ? domainFrom(options.url) : domainFrom(link),
      publishedAt,
      language: options.language,
    }];
  });
}

function parseBeijingTimestamp(value: string) {
  const normalized = value.trim().replaceAll("/", "-");
  const full = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  const dateOnly = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const pad = (part: string) => part.padStart(2, "0");
  const input = full
    ? `${full[1]}-${pad(full[2])}-${pad(full[3])}T${pad(full[4])}:${full[5]}:${full[6] ?? "00"}+08:00`
    : dateOnly ? `${dateOnly[1]}-${pad(dateOnly[2])}-${pad(dateOnly[3])}T00:00:00+08:00` : "";
  if (!input) return "";
  return parsePublishedAt(input);
}

function uniqueItems(items: FeedNewsItem[]) {
  return [...new Map(items.map((item) => [item.url, item])).values()];
}

export function parseCcmnHtml(html: string, sourceUrl = "https://alu.ccmn.cn/aluhyyw/") {
  const blocks = [...html.matchAll(/<div class=["']finance_box["']>([\s\S]*?)<\/div>\s*<\/div>/gi)];
  return uniqueItems(blocks.slice(0, 80).flatMap((match): FeedNewsItem[] => {
    const block = match[1];
    const linkMatch = block.match(/<p class=["']finance_title["']>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const dateMatch = block.match(/<span>\s*(\d{4}-\d{1,2}-\d{1,2})\s*<\/span>/i);
    const url = linkMatch ? safeUrl(decodeEntities(linkMatch[1]), sourceUrl) : "";
    const title = linkMatch ? decodeEntities(linkMatch[2]) : "";
    const publishedAt = dateMatch ? parseBeijingTimestamp(dateMatch[1]) : "";
    if (!url || !title || !publishedAt) return [];
    return [{ title, url, sourceName: "长江有色金属网", sourceDomain: domainFrom(url), publishedAt, language: "zh" }];
  }));
}

export function parseCcmnMarkdown(markdown: string) {
  const lines = markdown.split(/\r?\n/);
  return uniqueItems(lines.flatMap((line, index): FeedNewsItem[] => {
    const match = line.match(/^\s*(?:[-*]\s*)?\[([^\]]+)\]\((https:\/\/alu\.ccmn\.cn\/news\/[^)\s]+)(?:\s+"[^"]*")?\)/i);
    if (!match) return [];
    const dateText = lines.slice(index, index + 5).join(" ").match(/\b(\d{4}-\d{1,2}-\d{1,2})\b/)?.[1] ?? "";
    const url = safeUrl(match[2]);
    const title = decodeEntities(match[1]);
    const publishedAt = parseBeijingTimestamp(dateText);
    if (!url || !title || !publishedAt) return [];
    return [{ title, url, sourceName: "长江有色金属网", sourceDomain: domainFrom(url), publishedAt, language: "zh" }];
  }));
}

export function parseCnalHtml(html: string, sourceUrl = "https://news.cnal.com/") {
  const links = [...html.matchAll(/<h3 class=["']cnal-tit2["']>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h3>/gi)];
  return uniqueItems(links.slice(0, 100).flatMap((match): FeedNewsItem[] => {
    const url = safeUrl(decodeEntities(match[1]), sourceUrl);
    const title = decodeEntities(match[2]);
    const timestamp = url.match(/\/(\d{10})\d*\.shtml(?:$|\?)/)?.[1];
    const publishedAt = timestamp ? new Date(Number(timestamp) * 1_000).toISOString() : "";
    if (!url || !title || !publishedAt) return [];
    return [{ title, url, sourceName: "世铝网", sourceDomain: domainFrom(url), publishedAt, language: "zh" }];
  }));
}

export function parseCnalMarkdown(markdown: string) {
  const links = [...markdown.matchAll(/^#{2,4}\s+\[([^\]]+)\]\((https:\/\/news\.cnal\.com\/[^)\s]+)(?:\s+"[^"]*")?\)/gim)];
  return uniqueItems(links.slice(0, 100).flatMap((match): FeedNewsItem[] => {
    const url = safeUrl(match[2]);
    const title = decodeEntities(match[1]);
    const timestamp = url.match(/\/(\d{10})\d*\.shtml(?:$|\?)/)?.[1];
    const publishedAt = timestamp ? new Date(Number(timestamp) * 1_000).toISOString() : "";
    if (!url || !title || !publishedAt) return [];
    return [{ title, url, sourceName: "世铝网", sourceDomain: domainFrom(url), publishedAt, language: "zh" }];
  }));
}

export function parseCnmnHtml(html: string, sourceUrl = "https://www.cnmn.com.cn/metal.aspx?id=17") {
  const blocks = [...html.matchAll(/<h4>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h4>\s*<div class=["']info["']>([\s\S]*?)<\/div>/gi)];
  return uniqueItems(blocks.slice(0, 80).flatMap((match): FeedNewsItem[] => {
    const url = safeUrl(decodeEntities(match[1]), sourceUrl);
    const title = decodeEntities(match[2]);
    const dateText = match[3].match(/<span class=["']time["']>([\s\S]*?)<\/span>/i)?.[1] ?? "";
    const publishedAt = parseBeijingTimestamp(decodeEntities(dateText));
    if (!url || !title || !publishedAt) return [];
    return [{ title, url, sourceName: "中国有色网（中国有色金属报）", sourceDomain: domainFrom(url), publishedAt, language: "zh" }];
  }));
}

export function parseCnmnMarkdown(markdown: string) {
  const lines = markdown.split(/\r?\n/);
  return uniqueItems(lines.flatMap((line, index): FeedNewsItem[] => {
    const match = line.match(/^#{2,5}\s+\[([^\]]+)\]\((https:\/\/www\.cnmn\.com\.cn\/ShowNews1\.aspx\?id=\d+)\)/i);
    if (!match) return [];
    const dateText = lines.slice(index, index + 5).join(" ").match(/\b(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}:\d{2})\b/)?.[1] ?? "";
    const url = safeUrl(match[2]);
    const title = decodeEntities(match[1]);
    const publishedAt = parseBeijingTimestamp(dateText);
    if (!url || !title || !publishedAt) return [];
    return [{ title, url, sourceName: "中国有色网（中国有色金属报）", sourceDomain: domainFrom(url), publishedAt, language: "zh" }];
  }));
}

export function parseSinaRollJson(text: string) {
  const payload = JSON.parse(text) as { result?: { data?: Array<Record<string, unknown>> } };
  return uniqueItems((payload.result?.data ?? []).slice(0, 100).flatMap((item): FeedNewsItem[] => {
    const rawUrl = String(item.url ?? item.wapurl ?? "").replace(/^http:/i, "https:");
    const url = safeUrl(rawUrl);
    const title = decodeEntities(String(item.title ?? ""));
    const timestamp = Number(item.ctime ?? item.intime ?? 0);
    const publishedAt = Number.isFinite(timestamp) && timestamp > 0 ? new Date(timestamp * 1_000).toISOString() : "";
    if (!url || !title || !publishedAt) return [];
    const mediaName = decodeEntities(String(item.media_name ?? ""));
    return [{
      title,
      url,
      sourceName: mediaName ? `新浪财经 · ${mediaName}` : "新浪财经",
      sourceDomain: domainFrom(url),
      publishedAt,
      language: "zh",
    }];
  }));
}
