import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { DB } from '../db/index.js';
import { iconFiles } from '../db/schema.js';
import { HttpError } from '../http-error.js';

const MAX_SIZE = 512 * 1024;
const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  // 站点 favicon 多为 ICO；按网址抓取时直接保留原格式
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};

export interface UploadedIcon {
  ref: string;
  mime: string;
  size: number;
}

/**
 * 上传图标：限制类型与大小、按内容哈希去重存储、文件不参与执行。
 * 图标文件属于本地资产，不纳入 WebDAV 快照（跨端由 iconRef 引用，缺失时前端自动降级为首字母）。
 * 元数据按 owner 隔离：不同账号即使上传相同内容也各自拥有记录，读取时校验归属。
 */
export class IconService {
  private readonly dir: string;

  constructor(
    private db: DB,
    iconsDir: string,
  ) {
    this.dir = resolve(iconsDir);
    mkdirSync(this.dir, { recursive: true });
  }

  upload(ownerId: string, input: { filename?: unknown; mime?: unknown; data?: unknown }): UploadedIcon {
    const mime = typeof input.mime === 'string' ? input.mime : '';
    if (!MIME_EXT[mime]) throw new HttpError(400, '仅支持 PNG / JPEG / WebP / GIF / SVG 图标');
    if (typeof input.data !== 'string' || !input.data) throw new HttpError(400, '缺少图标数据');

    const base64 = input.data.replace(/^data:[^;]+;base64,/i, '');
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64, 'base64');
    } catch {
      throw new HttpError(400, '图标数据不是合法的 base64');
    }
    return this.store(ownerId, buffer, mime, typeof input.filename === 'string' ? input.filename : undefined);
  }

  /** 保存已解析好的图片字节（上传与「按网址抓取」共用同一套校验与去重） */
  store(ownerId: string, buffer: Buffer, mime: string, filename?: string): UploadedIcon {
    const ext = MIME_EXT[mime];
    if (!ext) throw new HttpError(400, '仅支持 PNG / JPEG / WebP / GIF / SVG 图标');
    if (buffer.length === 0 || buffer.length > MAX_SIZE) {
      throw new HttpError(400, `图标大小需在 1B ~ ${MAX_SIZE / 1024}KB 之间`);
    }
    if (!validateContent(buffer, mime)) throw new HttpError(400, '图标内容与声明的类型不符');

    const hash = createHash('sha256').update(buffer).digest('hex');
    const ref = `${hash}.${ext}`;
    const existing = this.db
      .select()
      .from(iconFiles)
      .where(and(eq(iconFiles.ownerId, ownerId), eq(iconFiles.ref, ref)))
      .get();
    if (!existing) {
      // 内容寻址文件可跨账号复用同一份磁盘文件，元数据各自持有
      this.writeFile(ref, buffer);
      this.db.insert(iconFiles).values({
        ownerId,
        ref,
        filename: filename ? filename.slice(0, 200) : ref,
        hash,
        mime,
        size: buffer.length,
        createdAt: Date.now(),
      }).run();
    } else if (!existsSync(resolve(this.dir, ref))) {
      // 元数据还在但磁盘文件丢失（数据目录被部分清理 / 恢复备份后补抓同内容图标）：
      // 相同内容的 hash 不变，必须把文件补写回去，否则该 ref 永远 404
      this.writeFile(ref, buffer);
    }
    return { ref, mime, size: buffer.length };
  }

  private writeFile(ref: string, buffer: Buffer): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(resolve(this.dir, ref), buffer);
  }

  /** 按 ref 读取图标内容（仅限所属工作区）；ref 为 `<sha256>.<ext>`，不接受路径分隔符 */
  read(ownerId: string, ref: string): { body: Buffer; mime: string } | null {
    if (!/^[a-f0-9]{64}\.[a-z]+$/.test(ref)) return null;
    const row = this.db
      .select()
      .from(iconFiles)
      .where(and(eq(iconFiles.ownerId, ownerId), eq(iconFiles.ref, ref)))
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
    case 'image/svg+xml': {
      const text = buf.toString('utf8');
      return /<svg[\s>]/i.test(text) && !/<script|javascript:|\son[a-z]+\s*=/i.test(text);
    }
    case 'image/x-icon':
    case 'image/vnd.microsoft.icon':
      return buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00;
    default:
      return false;
  }
}
