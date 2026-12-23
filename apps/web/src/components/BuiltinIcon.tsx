import { useEffect, useState } from 'react';
import { Coffee } from 'lucide-react';
import type { IconType } from '@roamtab/shared';
import githubSvg from 'simple-icons/icons/github.svg?raw';
import figmaSvg from 'simple-icons/icons/figma.svg?raw';
import vercelSvg from 'simple-icons/icons/vercel.svg?raw';
import reactSvg from 'simple-icons/icons/react.svg?raw';
import gmailSvg from 'simple-icons/icons/gmail.svg?raw';
import intellijSvg from 'simple-icons/icons/intellijidea.svg?raw';
import shieldsSvg from 'simple-icons/icons/shieldsdotio.svg?raw';
import leetcodeSvg from 'simple-icons/icons/leetcode.svg?raw';
import antdesignSvg from 'simple-icons/icons/antdesign.svg?raw';
import { getSiteBrands, loadSiteBrands } from '../lib/site-brands';

interface Props {
  name?: string;
  iconName?: string;
  iconType?: IconType;
  iconUrl?: string;
  iconRef?: string;
  /** 站点地址，favicon 模式且未填 iconUrl 时自动推导 /favicon.ico */
  siteUrl?: string;
  size?: number;
  /** 图标圆角（px）；圆形图标传 size / 2 */
  radius?: number;
}

interface BrandSpec {
  /** CSS 背景（支持渐变） */
  bg: string;
  fg: string;
  /** 24×24 品牌矢量路径 */
  path?: string;
  /** 固化的官方品牌 SVG（支持多色/多路径） */
  svg?: { vb: string; body: string; color?: boolean };
  icon?: typeof Coffee;
  text?: string;
  /** 字形占图标尺寸比例 */
  glyphScale?: number;
}

const pathOf = (svg: string) => /<path[^>]*\bd="([^"]+)"/.exec(svg)?.[1] ?? '';
/** 上传图标走静态资源路由，需跟随反代子路径部署 */
const ICON_BASE = `${(import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')}api-icons/`;

/** 常见内置品牌的官方图形，让图标页更接近 iTab 的彩色应用图标观感 */
const CORE_BRANDS: Record<string, BrandSpec> = {
  github: { bg: '#ffffff', fg: '#181717', path: pathOf(githubSvg) },
  figma: { bg: '#F24E1E', fg: '#ffffff', path: pathOf(figmaSvg) },
  vercel: { bg: '#000000', fg: '#ffffff', path: pathOf(vercelSvg) },
  react: { bg: '#20232A', fg: '#61DAFB', path: pathOf(reactSvg) },
  java: { bg: 'linear-gradient(145deg, #2c2c30, #131316)', fg: '#f89820', icon: Coffee, glyphScale: 0.46 },
  gmail: { bg: '#ffffff', fg: '#EA4335', path: pathOf(gmailSvg) },
  idea: { bg: '#000000', fg: '#ffffff', path: pathOf(intellijSvg) },
  shields: { bg: '#FF6A3D', fg: '#ffffff', path: pathOf(shieldsSvg) },
  leetcode: { bg: '#FFA116', fg: '#ffffff', path: pathOf(leetcodeSvg) },
  arco: { bg: 'linear-gradient(145deg, #2b74ff, #0e42c9)', fg: '#ffffff', text: 'A', glyphScale: 0.44 },
  antdv: { bg: '#0170FE', fg: '#ffffff', path: pathOf(antdesignSvg) },
};

/** 内置品牌（原有）+ 网址导航站点品牌（按需加载）；同键时以原有品牌为准 */
function brandsOf(siteBrands: Record<string, BrandSpec> | null): Record<string, BrandSpec> {
  return { ...(siteBrands ?? {}), ...CORE_BRANDS };
}

/** 表单 datalist 使用的内置图标名；站点品牌在异步加载完成后自动补齐 */
export function useBuiltinIconKeys(): string[] {
  const [siteBrands, setSiteBrands] = useState<Record<string, BrandSpec> | null>(getSiteBrands);
  useEffect(() => {
    if (siteBrands) return;
    let alive = true;
    void loadSiteBrands().then((loaded) => { if (alive) setSiteBrands(loaded); });
    return () => { alive = false; };
  }, [siteBrands]);
  return Object.keys(brandsOf(siteBrands));
}

function fallback(name: string) {
  const colors = ['#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#ef4444'];
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return {
    bg: colors[hash % colors.length],
    fg: '#ffffff',
    label: name.trim().slice(0, 1).toUpperCase() || '?',
  };
}

/** 从站点 URL 推导默认 favicon 地址（跨域图片允许直接加载，失败会自动降级） */
function faviconFromSite(siteUrl?: string): string | undefined {
  if (!siteUrl) return undefined;
  try {
    const u = new URL(siteUrl);
    return `${u.origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

export function BuiltinIcon({ name, iconName, iconType, iconUrl, iconRef, siteUrl, size = 48, radius = 14 }: Props) {
  const style = { width: size, height: size, borderRadius: radius };
  const [failed, setFailed] = useState(false);
  const [siteBrands, setSiteBrands] = useState<Record<string, BrandSpec> | null>(getSiteBrands);
  const key = iconName ?? '';
  const isCore = Object.prototype.hasOwnProperty.call(CORE_BRANDS, key);

  // 只有用到网址导航品牌图标时才加载品牌 chunk；核心内置图标与无图标名的节点不触发额外请求
  const needsSiteBrands = key.length > 0 && !isCore && !siteBrands;
  useEffect(() => {
    if (!needsSiteBrands) return;
    let alive = true;
    void loadSiteBrands().then((loaded) => { if (alive) setSiteBrands(loaded); });
    return () => { alive = false; };
  }, [needsSiteBrands]);

  // 图标来源变化时重置失败状态，避免换图后仍显示降级图标
  useEffect(() => {
    setFailed(false);
  }, [iconType, iconUrl, iconRef, siteUrl]);

  const imgSrc =
    iconType === 'upload' && iconRef
      ? `${ICON_BASE}${encodeURIComponent(iconRef)}`
      : iconType === 'favicon'
        ? iconUrl || faviconFromSite(siteUrl)
        : undefined;

  if (imgSrc && !failed) {
    return (
      <img
        src={imgSrc}
        alt={name ?? ''}
        style={style}
        className={`border border-white/20 bg-white object-contain shadow-[0_6px_16px_-6px_rgba(0,0,0,0.45)] ${
          size >= 28 ? 'p-1' : 'p-0.5'
        }`}
        onError={() => setFailed(true)}
      />
    );
  }

  const brand = CORE_BRANDS[key] ?? siteBrands?.[key];
  if (brand) {
    const glyph = Math.round(size * (brand.glyphScale ?? 0.56));
    const GlyphIcon = brand.icon;
    const isLightTile = brand.bg.toLowerCase() === '#ffffff';
    return (
      <div
        style={{ ...style, background: brand.bg, color: brand.fg }}
        className={`flex items-center justify-center shadow-[0_6px_16px_-6px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.22)] ${
          isLightTile ? 'border border-black/[0.06]' : 'border border-white/10'
        }`}
        aria-label={name}
      >
        {brand.svg ? (
          <svg
            viewBox={brand.svg.vb}
            width={glyph}
            height={glyph}
            fill="currentColor"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: brand.svg.body }}
          />
        ) : brand.path ? (
          <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill="currentColor" aria-hidden="true">
            <path d={brand.path} />
          </svg>
        ) : GlyphIcon ? (
          <GlyphIcon width={glyph} height={glyph} strokeWidth={1.9} aria-hidden="true" />
        ) : (
          <span
            aria-hidden="true"
            style={{ fontSize: glyph, fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em' }}
          >
            {brand.text}
          </span>
        )}
      </div>
    );
  }

  const spec = fallback(name ?? key);
  return (
    <div
      style={{ ...style, background: spec.bg, color: spec.fg, fontSize: Math.round(size * 0.4) }}
      className="flex items-center justify-center border border-white/10 font-semibold shadow-[0_6px_16px_-6px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.18)]"
      aria-label={name}
    >
      {spec.label}
    </div>
  );
}
