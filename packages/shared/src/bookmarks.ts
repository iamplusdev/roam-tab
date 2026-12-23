/**
 * 浏览器书签导入：解析 Chrome / Edge / Firefox 导出的 Netscape Bookmark HTML。
 * 纯函数、不依赖 DOM，只保留 http(s) 链接，按 URL 去重并限制上限。
 */
export interface ImportedBookmark {
  title: string;
  url: string;
}

/** 单次最多导入的书签数量，避免超大文件拖垮前端与数据库 */
export const MAX_BOOKMARKS = 2000;

function decodeEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

export function parseBookmarkHtml(html: string): ImportedBookmark[] {
  if (typeof html !== 'string' || !html) return [];
  const out: ImportedBookmark[] = [];
  const seen = new Set<string>();
  const linkRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) !== null) {
    if (out.length >= MAX_BOOKMARKS) break;
    const rawHref = decodeEntities((match[1] ?? match[2] ?? match[3] ?? '').trim());
    if (!/^https?:\/\//i.test(rawHref)) continue;
    let url: string;
    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      url = parsed.toString();
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    const rawTitle = decodeEntities((match[4] ?? '').replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    seen.add(url);
    out.push({ title: (rawTitle || url).slice(0, 200), url });
  }
  return out;
}
