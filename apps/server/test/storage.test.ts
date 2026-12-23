import { describe, expect, it } from 'vitest';
import { SecretStore, migrateLegacyWebDavPassword, safeEqual } from '../src/services/secret-store.js';
import { HlcGenerator } from '../src/hlc.js';
import { SYSTEM_OWNER } from '../src/owner.js';
import { createTestContext } from './helpers.js';

const HEX_KEY = 'a'.repeat(64);
const OTHER_KEY = 'b'.repeat(64);

describe('SecretStore', () => {
  it('加密存储明文不落库，支持读取与删除', () => {
    const { sqlite } = createTestContext();
    const store = new SecretStore(sqlite, ':memory:', HEX_KEY);
    store.set('webdav:u1', 'super-secret-password');

    const row = sqlite.prepare("SELECT cipher FROM app_secrets WHERE key = 'webdav:u1'").get() as { cipher: string };
    expect(row.cipher).not.toContain('super-secret-password');
    expect(row.cipher.startsWith('v1:')).toBe(true);
    expect(store.get('webdav:u1')).toBe('super-secret-password');

    store.set('webdav:u1', 'rotated-password');
    expect(store.get('webdav:u1')).toBe('rotated-password');

    // 换用不同密钥读取：解不开视为不存在
    const other = new SecretStore(sqlite, ':memory:', OTHER_KEY);
    expect(other.get('webdav:u1')).toBeNull();

    store.remove('webdav:u1');
    expect(store.get('webdav:u1')).toBeNull();
    expect(store.get('missing-key')).toBeNull();
  });

  it('拒绝非法密钥长度', () => {
    const { sqlite } = createTestContext();
    expect(() => new SecretStore(sqlite, ':memory:', 'too-short')).toThrow(/32 字节/);
  });

  it('把旧版明文密码迁入加密表且可重复执行', () => {
    const { sqlite } = createTestContext();
    sqlite
      .prepare("INSERT INTO sync_state (owner_id, key, etag) VALUES ('local', 'webdav_password', 'legacy-pass')")
      .run();
    const store = new SecretStore(sqlite, ':memory:', HEX_KEY);
    migrateLegacyWebDavPassword(sqlite, store);

    expect(store.get('webdav_password')).toBe('legacy-pass');
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_state WHERE key = 'webdav_password'").get()).toEqual({ n: 0 });

    // 已有加密记录时不覆盖，且不存在的旧记录也能安全执行
    store.set('webdav_password', 'current-pass');
    sqlite
      .prepare("INSERT INTO sync_state (owner_id, key, etag) VALUES ('local', 'webdav_password', 'stale-pass')")
      .run();
    migrateLegacyWebDavPassword(sqlite, store);
    expect(store.get('webdav_password')).toBe('current-pass');
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_state WHERE key = 'webdav_password'").get()).toEqual({ n: 0 });

    migrateLegacyWebDavPassword(sqlite, store);
    expect(store.get('webdav_password')).toBe('current-pass');
  });

  it('safeEqual 按定长安全比较', () => {
    expect(safeEqual('token-abc', 'token-abc')).toBe(true);
    expect(safeEqual('token-abc', 'token-abd')).toBe(false);
    expect(safeEqual('short', 'much-longer')).toBe(false);
  });
});

describe('HlcGenerator', () => {
  it('生成严格递增的 HLC，并观察远端时钟推进本地计数器', () => {
    const { sqlite } = createTestContext();
    const hlc = new HlcGenerator(sqlite);
    const a = hlc.now();
    const b = hlc.now();
    expect(b.p > a.p || (b.p === a.p && b.c > a.c)).toBe(true);

    const future = Date.now() + 60_000;
    hlc.observe({ p: future, c: 5, id: 'remote' });
    const after = hlc.now();
    expect(after.p).toBe(future);
    expect(after.c).toBeGreaterThan(5);
    expect(after.id).toBe(hlc.deviceId);

    // 与远端的物理时间相同：计数器取两者较大值后递增
    const before = hlc.now();
    hlc.observe({ p: before.p, c: before.c + 10, id: 'remote' });
    expect(hlc.now()).toMatchObject({ p: before.p, c: before.c + 12 });

    // 远端物理时间落后于本地：本地物理时间与计数器继续递增
    const localNow = hlc.now();
    hlc.observe({ p: localNow.p - 1000, c: 0, id: 'remote' });
    expect(hlc.now()).toMatchObject({ p: localNow.p, c: localNow.c + 2 });
  });

  it('deviceId 持久化到系统行，旧库 local 行自动迁移', () => {
    const { sqlite } = createTestContext();
    // 模拟旧库：清除测试上下文已生成的系统行，只保留历史 local 行
    sqlite.prepare("DELETE FROM sync_state WHERE key = 'device_id'").run();
    sqlite
      .prepare("INSERT INTO sync_state (owner_id, key, device_id) VALUES ('local', 'device_id', 'srv-legacy')")
      .run();

    const first = new HlcGenerator(sqlite);
    expect(first.deviceId).toBe('srv-legacy');
    const sysRow = sqlite
      .prepare("SELECT owner_id, device_id FROM sync_state WHERE key = 'device_id'")
      .all() as Array<{ owner_id: string; device_id: string }>;
    expect(sysRow).toEqual([{ owner_id: SYSTEM_OWNER, device_id: 'srv-legacy' }]);

    // 再次构造读取同一 deviceId，并以库内最大 HLC 为起点
    sqlite
      .prepare(`INSERT INTO nodes (id, owner_id, type, parent_id, order_index, name, hlc_p, hlc_c, hlc_id, created_at, deleted)
        VALUES ('n1', 'local', 'link', NULL, 0, 'x', ?, 4, 'srv-legacy', 1, 0)`)
      .run(Date.now() + 120_000);
    const second = new HlcGenerator(sqlite);
    expect(second.deviceId).toBe('srv-legacy');
    const next = second.now();
    expect(next.c).toBe(5);
  });
});
