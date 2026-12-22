import { useEffect, useState } from 'react';
import type { WallpaperPreset } from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';

interface WallpaperSpec {
  from: string;
  via: string;
  to: string;
  /** 山峦配色；为空表示不绘制山峦（plain 等） */
  ridge?: {
    backTop: string;
    backBottom: string;
    midTop: string;
    midBottom: string;
    frontTop: string;
    frontBottom: string;
    snow: string;
  };
  /** 光斑色（顶部柔和日光） */
  glow: string;
}

/** 参考 iTab 的明亮通透风格：天空蓝渐变 + 雪山层次 + 柔和日光 */
export const WALLPAPER_PRESETS: Record<WallpaperPreset, WallpaperSpec> = {
  snow: {
    from: '#3f93d8',
    via: '#7fbde9',
    to: '#d5eaf8',
    glow: 'rgba(255,255,255,0.5)',
    ridge: {
      backTop: '#ffffff',
      backBottom: '#bcd9ef',
      midTop: '#a9cbe6',
      midBottom: '#5d89b3',
      frontTop: '#3d658c',
      frontBottom: '#1d3c5c',
      snow: 'rgba(255,255,255,0.72)',
    },
  },
  dawn: {
    from: '#5b73b8',
    via: '#d18ba0',
    to: '#f8d6b4',
    glow: 'rgba(255,230,190,0.45)',
    ridge: {
      backTop: '#fff4e6',
      backBottom: '#e5b9b3',
      midTop: '#a27b98',
      midBottom: '#6d4d77',
      frontTop: '#4b355e',
      frontBottom: '#2a1c3a',
      snow: 'rgba(255,255,255,0.55)',
    },
  },
  dusk: {
    from: '#1d2145',
    via: '#523a7a',
    to: '#c0799b',
    glow: 'rgba(255,190,220,0.32)',
    ridge: {
      backTop: '#f6d7ea',
      backBottom: '#a884b8',
      midTop: '#6f5594',
      midBottom: '#3b2d5f',
      frontTop: '#2a2047',
      frontBottom: '#120e24',
      snow: 'rgba(255,255,255,0.45)',
    },
  },
  ocean: {
    from: '#1b6f97',
    via: '#3f9bb8',
    to: '#c5e8ee',
    glow: 'rgba(255,255,255,0.42)',
    ridge: {
      backTop: '#ffffff',
      backBottom: '#bfe2ea',
      midTop: '#86bccf',
      midBottom: '#3f7f99',
      frontTop: '#2a5f78',
      frontBottom: '#113a4d',
      snow: 'rgba(255,255,255,0.62)',
    },
  },
  plain: {
    from: '#5a9bd5',
    via: '#8fc0e6',
    to: '#d7ecf9',
    glow: 'rgba(255,255,255,0.45)',
  },
};

/** 明亮天光 + 分层雪山，支持预设壁纸、自定义图片、遮罩浓度与模糊度 */
export function Backdrop() {
  const wallpaper = useAppStore((s) => s.settings.wallpaper);
  const spec = WALLPAPER_PRESETS[wallpaper.preset] ?? WALLPAPER_PRESETS.snow;
  const image = wallpaper.imageUrl.trim();
  const blur = wallpaper.blur > 0 ? wallpaper.blur : 0;
  const overlay = Math.min(0.85, Math.max(0, (wallpaper.overlay || 0) / 100));
  const blurStyle = blur > 0 ? { filter: `blur(${blur}px)`, transform: 'scale(1.06)' } : undefined;
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [image]);

  const showImage = Boolean(image) && !imageFailed;
  const ridge = spec.ridge;

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#a8d2ef]" aria-hidden="true">
      <div className="absolute inset-0" style={blurStyle}>
        {showImage ? (
          <img
            src={image}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <div
            className="absolute inset-0"
            style={{ background: `linear-gradient(180deg, ${spec.from} 0%, ${spec.via} 52%, ${spec.to} 100%)` }}
          >
            {/* 顶部柔和日光与云絮光斑 */}
            <div
              className="absolute -left-[16%] -top-[30%] h-[85vh] w-[85vh] rounded-full opacity-80 blur-3xl"
              style={{ background: `radial-gradient(circle, ${spec.glow}, transparent 66%)` }}
            />
            <div
              className="absolute left-[58%] top-[2%] h-[46vh] w-[70vw] -translate-x-1/2 rounded-full opacity-60 blur-3xl"
              style={{ background: 'radial-gradient(ellipse, rgba(255,255,255,0.38), transparent 70%)' }}
            />
            <div
              className="absolute -right-[10%] top-[22%] h-[42vh] w-[42vh] rounded-full opacity-45 blur-3xl"
              style={{ background: 'radial-gradient(circle, rgba(255,255,255,0.4), transparent 68%)' }}
            />

            {ridge && (
              <svg
                className="absolute inset-x-0 bottom-0 h-[46%] w-full"
                viewBox="0 0 1440 560"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient id="roamtab-ridge-back" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={ridge.backTop} stopOpacity="0.92" />
                    <stop offset="1" stopColor={ridge.backBottom} stopOpacity="0.62" />
                  </linearGradient>
                  <linearGradient id="roamtab-ridge-mid" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={ridge.midTop} stopOpacity="0.94" />
                    <stop offset="1" stopColor={ridge.midBottom} stopOpacity="0.94" />
                  </linearGradient>
                  <linearGradient id="roamtab-ridge-front" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={ridge.frontTop} stopOpacity="0.96" />
                    <stop offset="1" stopColor={ridge.frontBottom} stopOpacity="0.98" />
                  </linearGradient>
                </defs>
                {/* 远山（雪峰） */}
                <path
                  d="M0 352 L150 254 L268 322 L410 190 L530 300 L662 156 L820 310 L956 226 L1090 316 L1230 214 L1340 300 L1440 262 L1440 560 L0 560 Z"
                  fill="url(#roamtab-ridge-back)"
                />
                {/* 雪面高光 */}
                <path
                  d="M410 190 L462 250 L430 258 L396 236 Z M662 156 L724 238 L684 246 L642 212 Z M956 226 L1006 272 L968 282 L930 256 Z M1230 214 L1278 262 L1244 268 L1206 244 Z"
                  fill={ridge.snow}
                />
                {/* 中景山脊 */}
                <path
                  d="M0 420 L130 338 L270 408 L430 296 L560 392 L720 282 L880 386 L1020 322 L1160 402 L1300 330 L1440 386 L1440 560 L0 560 Z"
                  fill="url(#roamtab-ridge-mid)"
                />
                {/* 近景山脊 */}
                <path
                  d="M0 494 C 150 448 260 474 400 502 C 540 530 660 500 800 478 C 940 456 1060 498 1200 486 C 1300 478 1380 458 1440 470 L1440 560 L0 560 Z"
                  fill="url(#roamtab-ridge-front)"
                />
              </svg>
            )}
          </div>
        )}
      </div>

      {/* 轻微暗角保证四周文字可读，不压暗整体通透感 */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(0,0,0,0)_58%,rgba(8,24,44,0.14)_100%)]" />
      <div className="absolute inset-0 transition-colors duration-500 dark:bg-slate-950/45" />
      {overlay > 0 && <div className="absolute inset-0" style={{ background: `rgba(8,20,36,${overlay})` }} />}
    </div>
  );
}
