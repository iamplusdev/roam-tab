import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { HttpError } from '../src/http-error.js';
import { WALLPAPER_MAX_SIZE, WallpaperService } from '../src/services/wallpaper-service.js';
import { createTestContext } from './helpers.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-wallpaper'),
]);
const AVIF = Buffer.concat([Buffer.from('0000ftypavif'), Buffer.from('fake-avif')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>');

const tempDirs: string[] = [];
function setup() {
  const ctx = createTestContext();
  const dir = mkdtempSync(join(tmpdir(), 'roamtab-wallpapers-'));
  tempDirs.push(dir);
  return { ...ctx, dir, wallpapers: new WallpaperService(ctx.db, dir) };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function expectSyncError(fn: () => unknown, status: number, message?: RegExp): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).statusCode).toBe(status);
    if (message) expect((err as HttpError).message).toMatch(message);
    return;
  }
  throw new Error('expected function to throw');
}

describe('WallpaperService', () => {
  it('按内容哈希去重存储，元数据按 owner 隔离', () => {
    const { wallpapers, sqlite } = setup();
    const a = wallpapers.store('owner-a', PNG, 'image/png', 'wall.png');
    expect(a).toEqual({ ref: expect.stringMatching(/^[a-f0-9]{64}\.png$/), mime: 'image/png', size: PNG.length });

    expect(wallpapers.store('owner-a', PNG, 'image/png').ref).toBe(a.ref);
    const countOwned = (owner: string) =>
      (sqlite.prepare('SELECT COUNT(*) AS n FROM wallpaper_files WHERE owner_id = ?').get(owner) as { n: number }).n;
    expect(countOwned('owner-a')).toBe(1);

    const b = wallpapers.store('owner-b', PNG, 'image/png', 'other.png');
    expect(b.ref).toBe(a.ref);
    expect(countOwned('owner-b')).toBe(1);
    expect(wallpapers.read('owner-a', a.ref)?.body.equals(PNG)).toBe(true);
    expect(wallpapers.read('owner-b', a.ref)?.mime).toBe('image/png');
  });

  it('上传支持 data URL 前缀并校验 MIME、数据与大小', () => {
    const { wallpapers } = setup();
    const dataUrl = `data:image/png;base64,${PNG.toString('base64')}`;
    expect(wallpapers.upload('owner-a', { filename: 'wall', mime: 'image/png', data: dataUrl }).ref.endsWith('.png')).toBe(true);
    expect(wallpapers.store('owner-a', AVIF, 'image/avif').ref.endsWith('.avif')).toBe(true);
    expect(wallpapers.store('owner-a', SVG, 'image/svg+xml').ref.endsWith('.svg')).toBe(true);
    expect(wallpapers.store('owner-a', Buffer.from('GIF89a-body'), 'image/gif').ref.endsWith('.gif')).toBe(true);

    expectSyncError(() => wallpapers.upload('owner-a', { mime: 'text/html', data: 'abc' }), 400, /仅支持/);
    expectSyncError(() => wallpapers.upload('owner-a', { mime: 'image/png' }), 400, /缺少壁纸数据/);
    expectSyncError(() => wallpapers.store('owner-a', Buffer.alloc(0), 'image/png'), 400, /壁纸大小/);
    expectSyncError(() => wallpapers.store('owner-a', Buffer.alloc(WALLPAPER_MAX_SIZE + 1), 'image/png'), 400, /壁纸大小/);
    expectSyncError(() => wallpapers.store('owner-a', Buffer.from('not-image'), 'image/png'), 400, /内容与声明/);
    expectSyncError(() => wallpapers.store('owner-a', Buffer.from('0000ftypmp42'), 'image/avif'), 400, /内容与声明/);
    expectSyncError(() => wallpapers.store('owner-a', Buffer.from('<svg><script>alert(1)</script></svg>'), 'image/svg+xml'), 400, /内容/);
    expectSyncError(() => wallpapers.store('owner-a', PNG, 'image/webp'), 400, /内容与声明/);
  });

  it('拒绝非法 ref 与已丢失的磁盘文件', () => {
    const { wallpapers, dir } = setup();
    expect(wallpapers.read('owner-a', '../etc/passwd')).toBeNull();
    expect(wallpapers.read('owner-a', `${'a'.repeat(64)}.png`)).toBeNull();
    const stored = wallpapers.store('owner-a', PNG, 'image/png');
    rmSync(join(dir, stored.ref));
    expect(wallpapers.read('owner-a', stored.ref)).toBeNull();
  });
});

describe('壁纸上传接口', () => {
  it('上传返回相对地址，按 ref 可回读图片且拒绝越权访问', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'roamtab-wallpaper-api-'));
    const app = await buildApp({ dbPath: join(dir, 'test.db'), dev: true });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/wallpapers',
        payload: { filename: 'wall.png', mime: 'image/png', data: `data:image/png;base64,${PNG.toString('base64')}` },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as { ref: string; url: string; mime: string; size: number };
      expect(body.url).toBe(`/api-wallpapers/${body.ref}`);
      expect(body.mime).toBe('image/png');
      expect(body.size).toBe(PNG.length);

      const read = await app.inject({ method: 'GET', url: body.url });
      expect(read.statusCode).toBe(200);
      expect(read.headers['content-type']).toBe('image/png');
      expect(read.rawPayload.equals(PNG)).toBe(true);

      const bad = await app.inject({ method: 'GET', url: '/api-wallpapers/../test.db' });
      expect(bad.statusCode).toBe(404);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
