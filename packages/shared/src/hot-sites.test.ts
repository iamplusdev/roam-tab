import { describe, expect, it } from 'vitest';
import { HOT_SITE_SEEDS } from './hot-sites';

describe('热门站点初始种子', () => {
  it('恰好 20 项且 id / 品牌键唯一', () => {
    expect(HOT_SITE_SEEDS).toHaveLength(20);
    expect(new Set(HOT_SITE_SEEDS.map((s) => s.id)).size).toBe(20);
    expect(new Set(HOT_SITE_SEEDS.map((s) => s.brand)).size).toBe(20);
  });

  it('每项都有可用的名称、http(s) 地址与品牌键', () => {
    for (const s of HOT_SITE_SEEDS) {
      expect(s.name.trim().length).toBeGreaterThan(0);
      expect(s.brand.trim().length).toBeGreaterThan(0);
      expect(s.url).toMatch(/^https?:\/\//);
      expect(() => new URL(s.url)).not.toThrow();
    }
  });
});
