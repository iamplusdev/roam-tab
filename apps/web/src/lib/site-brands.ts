import type { SiteBrandSpec } from './brand-icons';

/**
 * 网址导航品牌图标按需加载：brand-icons.ts 内联了约 60 个 simple-icons SVG（约 120KB 源码），
 * 首屏没有站点品牌图标时不应下载。首次需要时动态 import，之后复用缓存。
 */
type BrandMap = Record<string, SiteBrandSpec>;

let cache: BrandMap | null = null;
let loading: Promise<BrandMap> | null = null;

export function getSiteBrands(): BrandMap | null {
  return cache;
}

export function loadSiteBrands(): Promise<BrandMap> {
  if (cache) return Promise.resolve(cache);
  if (!loading) {
    loading = import('./brand-icons').then((mod) => {
      cache = mod.SITE_BRANDS;
      return cache;
    });
  }
  return loading;
}
