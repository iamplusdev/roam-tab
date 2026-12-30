import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { DB } from '../db/index.js';
import { wallpaperFiles } from '../db/schema.js';
import { HttpError } from '../http-error.js';

/** 壁纸允许 8MB：覆盖常见手机 / 桌面高清壁纸，同时限制 base64 请求体大小 */
export const WALLPAPER_MAX_SIZE = 8 * 1024 * 1024;

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
};

export interface UploadedWallpaper {
  ref: string;
  mime: string;
  size: number;
}

/**
 * 上传自定义壁纸：限制类型与大小、按内容哈希去重存储、文件不参与执行。
 * 与上传图标一致，属于本地资产，不纳入 WebDAV 快照（跨端只同步 imageUrl 引用，缺文件时前端自动回退预设壁纸）。
 * 元数据按 owner 隔离：不同账号即使上传相同内容也各自拥有记录，读取时校验归属。
 */
export class WallpaperService {
  private readonly dir: string;

  constructor(
    private db: DB,
    wallpapersDir: string,
  ) {
    this.dir = resolve(wallpapersDir);
    mkdirSync(this.dir, { recursive: true });
  }

  upload(ownerId: string, input: { filename?: unknown; mime?: unknown; data?: unknown }): UploadedWallpaper {
    const mime = typeof input.mime === 'string' ? input.mime : '';
    if (!MIME_EXT[mime]) throw new HttpError(400, '仅支持 PNG / JPEG / WebP / GIF / AVIF / SVG 图片');
    if (typeof input.data !== 'string' || !input.data) throw new HttpError(400, '缺少壁纸数据');

    const base64 = input.data.replace(/^data:[^;]+;base64,/i, '');
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      throw new HttpError(400, '壁纸数据不是合法的 base64');
    }
    return this.store(ownerId, buffer, mime, typeof input.filename === 'string' ? input.filename : undefined);
  }

  store(ownerId: string, buffer: Buffer, mime: string, filename?: string): UploadedWallpaper {
    const ext = MIME_EXT[mime];
    if (!ext) throw new HttpError(400, '仅支持 PNG / JPEG / WebP / GIF / AVIF / SVG 图片');
    if (buffer.length === 0 || buffer.length > WALLPAPER_MAX_SIZE) {
      throw new HttpError(400, `壁纸大小需在 1B ~ ${WALLPAPER_MAX_SIZE / 1024 / 1024}MB 之间`);
    }
    if (!validateContent(buffer, mime)) throw new HttpError(400, '壁纸内容与声明的类型不符');

    const hash = createHash('sha256').update(buffer).digest('hex');
    const ref = `${hash}.${ext}`;
    const existing = this.db
      .select()
      .from(wallpaperFiles)
      .where(and(eq(wallpaperFiles.ownerId, ownerId), eq(wallpaperFiles.ref, ref)))
      .get();
    if (!existing) {
      // 内容寻址文件可跨账号复用同一份磁盘文件，元数据各自持有
      writeFileSync(resolve(this.dir, ref), buffer);
      this.db.insert(wallpaperFiles).values({
        ownerId,
        ref,
        filename: filename ? filename.slice(0, 200) : ref,
        hash,
        mime,
        size: buffer.length,
        createdAt: Date.now(),
      }).run();
    }
    return { ref, mime, size: buffer.length };
  }

  /** 按 ref 读取壁纸内容（仅限所属工作区）；ref 为 `<sha256>.<ext>`，不接受路径分隔符 */
  read(ownerId: string, ref: string): { body: Buffer; mime: string } | null {
    if (!/^[a-f0-9]{64}\.[a-z]+$/.test(ref)) return null;
    const row = this.db
      .select()
      .from(wallpaperFiles)
      .where(and(eq(wallpaperFiles.ownerId, ownerId), eq(wallpaperFiles.ref, ref)))
      .get();
    if (!row) return null;
    try {
      return { body: readFileSync(resolve(this.dir, ref)), mime: row.mime };
    } catch {
      return null;
    }
  }
}

function validateContent(buf: Buffer, mime: string): boolean {
  switch (mime) {
    case 'image/png':
      return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/gif':
      return buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a';
    case 'image/webp':
      return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'image/avif': {
      if (buf.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
      const brand = buf.subarray(8, 12).toString('ascii');
      return brand === 'avif' || brand === 'avis';
    }
    case 'image/svg+xml': {
      const text = buf.toString('utf8');
      return /<svg[\s>]/i.test(text) && !/<script|javascript:|\son[a-z]+\s*=/i.test(text);
    }
    default:
      return false;
  }
}
