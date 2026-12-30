import { Globe, Globe2, Wifi, Network } from 'lucide-react';
import { detectNetworkScope, type NetworkScope } from '@roamtab/shared';

export const NETWORK_META: Record<
  NetworkScope,
  { label: string; desc: string; placeholder: string; protocol: string; icon: typeof Globe }
> = {
  public4: {
    label: '外网V4',
    desc: 'IPv4 公网地址或子域名反代地址，无需填写端口；未写协议时自动补全 https://',
    placeholder: 'https://v4.example.com 或 1.2.3.4',
    protocol: 'https://',
    icon: Globe,
  },
  public6: {
    label: '外网V6',
    desc: 'IPv6 公网地址（需用 [ ] 包裹）或子域名反代地址，无需填写端口；自动补全 https://',
    placeholder: '[240e:3b7:...:1] 或 v6.example.com',
    protocol: 'https://',
    icon: Globe2,
  },
  lan: {
    label: '局域网',
    desc: '家庭 / 公司内网地址（192.168.x.x、10.x、nas.local），请包含 RoamTab 实际端口；自动补全 http://',
    placeholder: '192.168.1.10:8096',
    protocol: 'http://',
    icon: Wifi,
  },
  mesh: {
    label: '组网',
    desc: 'Tailscale / ZeroTier 等虚拟组网地址（100.64.x.x、*.ts.net），请包含实际端口；自动补全 http://',
    placeholder: '100.64.0.10:8096',
    protocol: 'http://',
    icon: Network,
  },
};

export const SCOPE_ORDER: NetworkScope[] = ['public4', 'public6', 'lan', 'mesh'];

/** 判断地址是否基于网络配置的基础地址（允许端口被容器端口替换） */
function usesConfiguredBase(url: string, base: string): boolean {
  const text = url.trim();
  if (!text || !base) return false;
  if (text.startsWith(base)) return true;
  try {
    const u = new URL(text);
    const b = new URL(base);
    if (u.protocol !== b.protocol || u.hostname !== b.hostname) return false;
    if (b.pathname && b.pathname !== '/') return u.pathname.startsWith(b.pathname);
    return true;
  } catch {
    return false;
  }
}

interface Props {
  scope: NetworkScope;
  onScopeChange: (scope: NetworkScope) => void;
  url: string;
  onUrlChange: (url: string) => void;
  invalid?: boolean;
  /** 各范围是否已填写地址（用于在切换按钮上显示标记） */
  filled?: Partial<Record<NetworkScope, boolean>>;
  /** 点击“识别为某范围 · 切换”时的回调；缺省等同 onScopeChange */
  onSuggestScope?: (scope: NetworkScope) => void;
  /** 设置 → 网络配置中当前范围的基础地址（归一化后）；用于提示与一键填入 */
  configuredBase?: string;
  /** 点击“填入网络配置地址”时的回调 */
  onUseConfiguredBase?: (base: string) => void;
}

/** 访问地址录入：外网V4 / 外网V6 / 局域网 / 组网四类范围与自动协议补全提示 */
export function AddressScopeField({
  scope,
  onScopeChange,
  url,
  onUrlChange,
  invalid = false,
  filled,
  onSuggestScope,
  configuredBase = '',
  onUseConfiguredBase,
}: Props) {
  const meta = NETWORK_META[scope];
  const detected = detectNetworkScope(url);
  const suggest = url.trim() && detected !== scope ? detected : null;

  return (
    <div className="mb-4">
      <div className="mb-1.5 text-[13px] font-medium text-slate-600">访问地址</div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="地址网络范围">
        {SCOPE_ORDER.map((id) => {
          const item = NETWORK_META[id];
          const Icon = item.icon;
          const active = scope === id;
          const hasValue = Boolean(filled?.[id]);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              title={`${item.label}地址${hasValue ? '（已填写）' : ''}`}
              onClick={() => onScopeChange(id)}
              style={active ? { backgroundColor: 'var(--accent-soft, #eef4ff)' } : undefined}
              className={`relative flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border px-2 py-2.5 text-[13px] transition active:scale-[0.98] ${
                active
                  ? 'border-accent font-semibold text-accent shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Icon size={15} strokeWidth={1.9} />
              {item.label}
              {hasValue && (
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-accent' : 'bg-emerald-500'}`}
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="relative mt-2">
        <input
          value={url}
          onChange={(e) => onUrlChange(e.target.value)}
          placeholder={meta.placeholder}
          aria-label="访问地址"
          aria-invalid={invalid}
          spellCheck={false}
          autoCapitalize="off"
          className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:ring-4 sm:text-sm ${
            invalid
              ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
              : 'border-slate-200 focus:border-accent focus:ring-accent-ring'
          }`}
        />
      </div>

      {configuredBase && (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
          {usesConfiguredBase(url, configuredBase) ? (
            <span className="leading-relaxed font-medium text-accent">
              {url.trim() === configuredBase
                ? scope === 'public4' || scope === 'public6'
                  ? '已填入子域名反代地址，无需端口，可继续补充路径'
                  : '已填入网络配置地址，继续补充端口或路径即可'
                : scope === 'public4' || scope === 'public6'
                  ? '已使用子域名反代地址，无需端口，可继续补充路径'
                  : '已使用网络配置地址，可继续补充或修改端口 / 路径'}
            </span>
          ) : (
            <>
              <span className="truncate leading-relaxed text-slate-400">
                网络配置：<code className="font-mono text-[10px] text-slate-500">{configuredBase}</code>
              </span>
              {onUseConfiguredBase && (
                <button
                  type="button"
                  onClick={() => onUseConfiguredBase(configuredBase)}
                  className="shrink-0 font-medium text-accent transition hover:underline active:opacity-70"
                >
                  填入网络配置地址
                </button>
              )}
            </>
          )}
        </div>
      )}

      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
        <span className="leading-relaxed text-slate-400">{meta.desc}</span>
        {suggest && (
          <button
            type="button"
            onClick={() => (onSuggestScope ?? onScopeChange)(suggest)}
            className="shrink-0 font-medium text-accent transition hover:underline active:opacity-70"
          >
            识别为{NETWORK_META[suggest].label} · 切换
          </button>
        )}
      </div>
    </div>
  );
}
