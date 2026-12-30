import { useEffect, useState } from 'react';
import { CheckCircle2, Info } from 'lucide-react';
import {
  configuredNetworkBase,
  normalizeNetworkBase,
  type NetworkAddresses,
  type NetworkScope,
} from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { NETWORK_META, SCOPE_ORDER } from './AddressScope';

type Drafts = Record<NetworkScope, string>;
type Errors = Partial<Record<NetworkScope, string>>;

function toDrafts(network: Partial<NetworkAddresses> | undefined): Drafts {
  return {
    public4: network?.public4 ?? '',
    public6: network?.public6 ?? '',
    lan: network?.lan ?? '',
    mesh: network?.mesh ?? '',
  };
}

/** 设置中心 · 网络配置：填写各网络范围的 NAS / 宿主机地址，供网络检测与添加图标自动补全使用 */
export function NetworkSettings() {
  const network = useAppStore((s) => s.settings.network);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const [drafts, setDrafts] = useState<Drafts>(() => toDrafts(network));
  const [errors, setErrors] = useState<Errors>({});
  const [savedScope, setSavedScope] = useState<NetworkScope | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const networkKey = JSON.stringify(network ?? {});

  // 仅在服务端/其它入口改动了网络配置时同步草稿，避免打断正在输入的内容
  useEffect(() => {
    setDrafts(toDrafts(useAppStore.getState().settings.network));
  }, [networkKey]);

  useEffect(() => {
    if (!savedScope) return;
    const timer = window.setTimeout(() => setSavedScope(null), 1800);
    return () => window.clearTimeout(timer);
  }, [savedScope]);

  const commit = async (scope: NetworkScope) => {
    const raw = drafts[scope].trim();
    let value = '';
    if (raw) {
      const normalized = normalizeNetworkBase(raw, scope);
      if (!normalized) {
        setErrors((prev) => ({
          ...prev,
          [scope]: `地址格式无效，示例：${NETWORK_META[scope].placeholder}`,
        }));
        return;
      }
      value = normalized;
    }
    setErrors((prev) => {
      if (!(scope in prev)) return prev;
      const next = { ...prev };
      delete next[scope];
      return next;
    });
    setSaveError(null);
    setDrafts((prev) => ({ ...prev, [scope]: value }));
    // 归一化后与当前已保存值一致时不重复保存
    if (value === configuredNetworkBase(network, scope)) return;
    const ok = await saveSettings({ network: { [scope]: value } });
    if (ok) {
      setSavedScope(scope);
    } else {
      setSaveError(useAppStore.getState().error ?? '保存失败，请稍后重试');
    }
  };

  const describedBy = (scope: NetworkScope) => `network-help-${scope}`;

  return (
    <>
      <section className="rounded-[18px] border border-slate-200/70 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-24px_rgba(15,23,42,0.3)] sm:rounded-2xl sm:p-5">
        <h3 className="text-sm font-semibold text-slate-800">网络配置</h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          填写这台 NAS / 宿主机在各网络下的访问地址。保存后修改失焦即生效：
        </p>
        <ul className="mt-2 space-y-1 text-xs leading-relaxed text-slate-500">
          <li className="flex items-start gap-1.5">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
            <span>
              <span className="font-medium text-slate-600">网络检测</span>
              ：自动探测这些地址，判断当前网络环境与延迟，不再依赖图标里已有的地址。
            </span>
          </li>
          <li className="flex items-start gap-1.5">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
            <span>
              <span className="font-medium text-slate-600">添加图标</span>
              ：固定容器、批量添加时，局域网 / 组网使用配置地址与容器已发布端口，外网V4 / 外网V6 直接使用配置的子域名反代地址（不要求也不自动追加端口）；自定义添加图标时四个范围默认留空。
            </span>
          </li>
        </ul>
      </section>

      <section className="rounded-[18px] border border-slate-200/70 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-24px_rgba(15,23,42,0.3)] sm:rounded-2xl sm:p-5">
        <div className="space-y-4">
          {SCOPE_ORDER.map((scope) => {
            const meta = NETWORK_META[scope];
            const Icon = meta.icon;
            const error = errors[scope];
            const normalized = normalizeNetworkBase(drafts[scope], scope);
            const saved = configuredNetworkBase(network, scope);
            return (
              <div key={scope}>
                <label className="block">
                  <span className="flex items-center gap-2 text-[13px] font-medium text-slate-700">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                      <Icon size={15} strokeWidth={1.9} />
                    </span>
                    {meta.label}地址
                    {saved && (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-normal text-emerald-600 ring-1 ring-emerald-100">
                        已配置
                      </span>
                    )}
                  </span>
                  <input
                    value={drafts[scope]}
                    onChange={(e) => {
                      const value = e.target.value;
                      setDrafts((prev) => ({ ...prev, [scope]: value }));
                      setErrors((prev) => {
                        if (!(scope in prev)) return prev;
                        const next = { ...prev };
                        delete next[scope];
                        return next;
                      });
                      setSaveError(null);
                    }}
                    onBlur={() => void commit(scope)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder={meta.placeholder}
                    aria-label={`${meta.label}地址`}
                    aria-invalid={Boolean(error)}
                    aria-describedby={describedBy(scope)}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoComplete="off"
                    className={`mt-2 w-full rounded-xl border bg-white px-3.5 py-2.5 font-mono text-[13px] text-slate-800 outline-none transition placeholder:font-sans placeholder:text-slate-400 focus:ring-4 sm:text-[13px] ${
                      error
                        ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
                        : 'border-slate-200 focus:border-accent focus:ring-accent-ring'
                    }`}
                  />
                </label>
                <div id={describedBy(scope)} className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-relaxed">
                  {error ? (
                    <span role="alert" className="text-red-500">
                      {error}
                    </span>
                  ) : normalized ? (
                    <span className="text-slate-400">
                      实际使用：<code className="font-mono text-[10px] text-slate-500">{normalized}</code>
                    </span>
                  ) : (
                    <span className="text-slate-400">
                      {meta.desc}；留空则回退为自动推断。示例：{meta.placeholder}
                    </span>
                  )}
                  {savedScope === scope && (
                    <span className="flex items-center gap-1 text-emerald-600">
                      <CheckCircle2 size={12} /> 已保存
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-500">
          <Info size={14} className="mt-0.5 shrink-0 text-slate-400" />
          <span>
            支持只填主机名 / IP（自动按范围补全协议：外网默认 https，局域网与组网默认 http），也可填写带端口或路径的反代地址（如
            <code className="mx-1 rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[10px]">https://nas.example.com:5666</code>
            ）。外网V4 / 外网V6 推荐使用子域名反代地址（如 <code className="mx-1 rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[10px]">https://v4.example.com</code>
            ），端口号非必填，添加容器时也不会自动追加或替换容器已发布端口；局域网 / 组网则会使用配置地址的主机与容器已发布端口（配置地址中的端口会被容器端口替换），且局域网 / 组网请带上 RoamTab
            实际监听的端口（如 <code className="mx-1 rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[10px]">192.168.1.10:3001</code>
            ），以便网络检测与延迟比较。网络检测会结合服务端观测到的客户端 IP（同一网段 / 组网 / 公网）与地址探测结果判断，即使页面通过 HTTPS
            打开、浏览器阻止探测 http:// 地址也能识别当前网络；若经过反向代理，请保留 X-Forwarded-For / X-Real-IP 头。
          </span>
        </div>
        {saveError && (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-600 ring-1 ring-red-100">
            {saveError}
          </div>
        )}
      </section>
    </>
  );
}
