import { Globe, Wifi, Network } from 'lucide-react';
import { detectNetworkScope, type NetworkScope } from '@roamtab/shared';

export const NETWORK_META: Record<
  NetworkScope,
  { label: string; desc: string; placeholder: string; protocol: string; icon: typeof Globe }
> = {
  public: {
    label: '外网',
    desc: '公网可访问的域名或 HTTPS 地址；未写协议时自动补全 https://',
    placeholder: 'https://example.com 或 nas.example.com:8096',
    protocol: 'https://',
    icon: Globe,
  },
  lan: {
    label: '局域网',
    desc: '家庭 / 公司内网地址（192.168.x.x、10.x、nas.local）；自动补全 http://',
    placeholder: '192.168.1.10:8096',
    protocol: 'http://',
    icon: Wifi,
  },
  mesh: {
    label: '组网',
    desc: 'Tailscale / ZeroTier 等虚拟组网地址（100.64.x.x、*.ts.net）；自动补全 http://',
    placeholder: '100.64.0.10:8096',
    protocol: 'http://',
    icon: Network,
  },
};

const SCOPE_ORDER: NetworkScope[] = ['public', 'lan', 'mesh'];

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
}

/** 访问地址录入：外网 / 局域网 / 组网三类范围与自动协议补全提示 */
export function AddressScopeField({
  scope,
  onScopeChange,
  url,
  onUrlChange,
  invalid = false,
  filled,
  onSuggestScope,
}: Props) {
  const meta = NETWORK_META[scope];
  const detected = detectNetworkScope(url);
  const suggest = url.trim() && detected !== scope && detected !== 'public' ? detected : null;

  return (
    <div className="mb-4">
      <div className="mb-1.5 text-[13px] font-medium text-slate-600">访问地址</div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="地址网络范围">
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
              className={`relative flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-[13px] transition active:scale-[0.98] ${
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
