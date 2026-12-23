import { isIP } from 'node:net';
import { HttpError } from '../http-error.js';
import { IconService, type UploadedIcon } from './icon-service.js';

const TIMEOUT_MS = 8_000;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_REDIRECTS = 4;
const UA = 'Mozilla/5.0 (compatible; RoamTab/0.3; +https://github.com/iamplusdev/roam-tab)';

/** 候选图标来源：分值越高越优先 */
interface IconCandidate {
  url: string;
  score: number;
}

export interface FetchedIcon extends UploadedIcon {
  /** 实际命中的图标直链，便于界面展示来源 */
  sourceUrl: string;
}

/**
 * 按网址抓取图标服务端实现：
 * 1. 先请求页面 HTML，解析 link[rel*=icon] 与 og:image；再尝试 /favicon.ico 兜底。
 * 2. 逐个下载候选并按分值与魔数校验，命中即存入 IconService（与上传共用去重）。
 * 3. 防护：仅 http(s)、限制重定向与响应大小、拒绝云元数据端点。
 *    自托管场景需要抓取局域网 / 组网站点的图标，因此放行内网地址；该接口为写操作，
 *    已受 API token / 账号会话与同源 Origin 校验保护，图标归属发起请求的工作区。
 */
export class IconFetchService {
  constructor(private icons: IconService) {}

  async fetch(ownerId: string, url: string): Promise<FetchedIcon> {
    const target = this.assertPublicUrl(url);
    const page = await this.get(target.toString(), 'text/html');
    let html = '';
    let base = target;
    if (page) {
      html = page.body.toString('utf8').slice(0, MAX_HTML_BYTES);
      // 页面经过重定向后，相对图标地址须基于最终地址解析
      base = new URL(page.url);
    }

    const candidates = this.candidates(html, base);
    const tried = new Set<string>();
    for (const c of candidates) {
      if (tried.has(c.url)) continue;
      tried.add(c.url);
      let asset: { body: Buffer; mime: string } | null = null;
      try {
        asset = await this.get(c.url, 'image');
      } catch {
        // 单个候选失败不影响其它候选
      }
      if (!asset) continue;
      try {
        const stored = this.icons.store(ownerId, asset.body, asset.mime, `fetch:${target.hostname}`);
        return { ...stored, sourceUrl: c.url };
      } catch {
        // 内容校验不通过（如 HTML 伪装成图片），继续下一个候选
      }
    }
    throw new HttpError(422, '未能从该网址获取到图标，请检查地址或改为上传图标');
  }

  /** HTML 中抽取图标候选，按优先级排序 */
  private candidates(html: string, base: URL): IconCandidate[] {
    const out: IconCandidate[] = [];
    const add = (href: string | undefined, score: number) => {
      if (!href) return;
      try {
        const u = new URL(href, base);
        if (u.protocol === 'http:' || u.protocol === 'https:') out.push({ url: u.toString(), score });
      } catch {
        // 忽略无法解析的 href
      }
    };

    const linkRe = /<link\b[^>]*>/gi;
    for (const tag of html.match(linkRe) ?? []) {
      const rel = /rel\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
      const sizes = /sizes\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1] ?? '';
      if (!/\bicon\b/.test(rel)) continue;
      // apple-touch-icon 通常尺寸更大更清晰；带 sizes 的按最大值加分
      let score = 50;
      if (rel.includes('apple-touch-icon')) score = 90;
      const maxSize = [...sizes.matchAll(/(\d+)x\1/gi)].reduce((m, x) => Math.max(m, Number(x[1])), 0);
      if (maxSize >= 192) score += 20;
      else if (maxSize >= 96) score += 10;
      add(href, score);
    }

    // og:image / twitter:image 兜底（社交站点常用作头像）
    for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
      const key = /property\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase()
        ?? /name\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? '';
      if (key === 'og:image' || key === 'og:image:secure_url' || key === 'twitter:image') {
        add(/content\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1], 40);
      }
    }

    add(new URL('/favicon.ico', base).toString(), 10);
    return out.sort((a, b) => b.score - a.score);
  }

  /** 带 SSRF 防护的 GET；kind 决定响应大小上限，图标额外校验 Content-Type */
  private async get(raw: string, kind: 'text/html' | 'image'): Promise<{ body: Buffer; mime: string; url: string } | null> {
    let current = this.assertPublicUrl(raw);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetch(current, {
          redirect: 'manual',
          signal: controller.signal,
          headers: { 'User-Agent': UA, Accept: kind === 'image' ? 'image/avif,image/webp,image/*,*/*;q=0.8' : 'text/html,*/*;q=0.8' },
        });
      } catch {
        // 超时 / 连接失败 / DNS 失败等一律视为该候选不可用
        return null;
      } finally {
        clearTimeout(timer);
      }
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = res.headers.get('location');
        if (!loc) return null;
        current = this.assertPublicUrl(new URL(loc, current).toString());
        continue;
      }
      if (!res.ok) return null;
      const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (kind === 'image' && !mime.startsWith('image/')) return null;
      const limit = kind === 'image' ? 512 * 1024 : MAX_HTML_BYTES;
      const declared = Number(res.headers.get('content-length') ?? 0);
      if (declared > limit) return null;
      try {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > limit) return null;
        return { body: buf, mime, url: current.toString() };
      } catch {
        return null;
      }
    }
    return null;
  }

  /** 仅拒绝非 http(s) 与云元数据端点；内网 / 组网站点需放行才能抓取其图标 */
  private assertPublicUrl(raw: string): URL {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new HttpError(400, '网址格式不正确，请包含 http:// 或 https://');
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError(400, '仅支持 http / https 网址');
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (host === 'metadata.google.internal' || host === 'metadata.goog'
      || host === 'metadata.azure.com' || host === '100.100.100.200') {
      throw new HttpError(400, '不允许抓取云元数据地址');
    }
    if (isIP(host) && this.isCloudMetadata(host)) throw new HttpError(400, '不允许抓取云元数据地址');
    return u;
  }

  /** 云厂商链路本地元数据地址（169.254.169.254 / fd00:ec2::254） */
  private isCloudMetadata(host: string): boolean {
    if (host === '169.254.169.254') return true;
    const h = host.toLowerCase();
    return h === 'fd00:ec2::254' || h === 'fd00:ec2:0:0:0:0:254';
  }
}
