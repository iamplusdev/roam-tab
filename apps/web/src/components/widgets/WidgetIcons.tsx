import type { WeatherKind } from '../../lib/weather';

/** 简洁白色天气图标，跟随卡片文字颜色（currentColor） */
export function WeatherIcon({ kind, size = 24 }: { kind: WeatherKind; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 32 32', fill: 'none', xmlns: 'http://www.w3.org/2000/svg' };
  const sun = (cx: number, cy: number, r: number) => (
    <g key="sun" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx={cx} cy={cy} r={r} fill="currentColor" fillOpacity="0.2" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
        const rad = (deg * Math.PI) / 180;
        const d = r + 3.5;
        return (
          <line
            key={deg}
            x1={cx + Math.cos(rad) * d}
            y1={cy + Math.sin(rad) * d}
            x2={cx + Math.cos(rad) * (d + 3)}
            y2={cy + Math.sin(rad) * (d + 3)}
          />
        );
      })}
    </g>
  );
  const cloud = (dy = 0) => (
    <path
      key="cloud"
      d={`M8 ${22 + dy}h15a4.5 4.5 0 0 0 .4-8.98A6.5 6.5 0 0 0 10.7 ${12 + dy} 5 5 0 0 0 8 ${22 + dy}Z`}
      fill="currentColor"
      fillOpacity="0.28"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  );

  switch (kind) {
    case 'clear':
      return <svg {...p}>{sun(16, 16, 6)}</svg>;
    case 'partly':
      return <svg {...p}>{sun(12, 11, 4.5)}{cloud(2)}</svg>;
    case 'cloud':
      return <svg {...p}>{cloud(0)}</svg>;
    case 'fog':
      return (
        <svg {...p}>
          {cloud(-3)}
          <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <line x1="7" y1="25" x2="25" y2="25" />
            <line x1="10" y1="28.5" x2="22" y2="28.5" />
          </g>
        </svg>
      );
    case 'drizzle':
    case 'rain':
      return (
        <svg {...p}>
          {cloud(-3)}
          <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <line x1="11" y1="25" x2="9.5" y2="29" />
            <line x1="17" y1="25" x2="15.5" y2="29" />
            <line x1="23" y1="25" x2="21.5" y2="29" />
          </g>
        </svg>
      );
    case 'snow':
      return (
        <svg {...p}>
          {cloud(-3)}
          <g fill="currentColor">
            <circle cx="10" cy="27" r="1.5" /><circle cx="16" cy="29" r="1.5" /><circle cx="22" cy="27" r="1.5" />
          </g>
        </svg>
      );
    case 'storm':
      return (
        <svg {...p}>
          {cloud(-3)}
          <path d="M17 23l-4 5h3l-1.5 4 6-6h-3.2L18 23Z" fill="currentColor" />
        </svg>
      );
  }
}
