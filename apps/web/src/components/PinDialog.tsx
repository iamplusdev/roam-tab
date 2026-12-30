import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  NETWORK_SCOPES,
  configuredNetworkBase,
  containerAddress,
  containerUrls,
  firstConfiguredScope,
  normalizeLinkUrl,
  type Discovery,
  type IconType,
  type NetworkScope,
  type NodeUrls,
} from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { Modal } from './Modal';
import { useBuiltinIconKeys, BuiltinIcon } from './BuiltinIcon';
import { AddressScopeField } from './AddressScope';

interface Props {
  discovery: Discovery | null;
  onClose: () => void;
}

const INPUT =
  'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm';
const LABEL = 'block text-[13px] font-medium text-slate-600';

function publishedPort(d: Discovery): number | undefined {
  const tcp = d.ports.find((p) => p.type === 'tcp' && p.public);
  return (tcp ?? d.ports.find((p) => p.public))?.public;
}

function portLabel(d: Discovery): string {
  if (!d.ports.length) return '无端口';
  return d.ports
    .map((p) => (p.public ? `${p.public}→${p.private}/${p.type}` : `${p.private}/${p.type}`))
    .join(', ');
}

export function PinDialog({ discovery, onClose }: Props) {
  const builtinIconKeys = useBuiltinIconKeys();
  const { pinDiscovery, error, clearError } = useAppStore();
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [scope, setScope] = useState<NetworkScope>('public4');
  /** 按网络配置 + 容器已发布端口生成的四个网络环境默认地址（可逐项修改） */
  const [urls, setUrls] = useState<Record<NetworkScope, string>>({
    public4: '',
    public6: '',
    lan: '',
    mesh: '',
  });
  const network = useAppStore((s) => s.settings.network);
  const [iconType, setIconType] = useState<IconType>('builtin');
  const [iconName, setIconName] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [urlInvalid, setUrlInvalid] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!discovery) return;
    clearError();
    setFormError(null);
    setUrlInvalid(false);
    setName(discovery.name);
    const net = useAppStore.getState().settings.network;
    const preferred = firstConfiguredScope(net) ?? 'public4';
    const defaults = containerUrls(net, publishedPort(discovery)) ?? {};
    const nextUrls: Record<NetworkScope, string> = {
      public4: defaults.public4 ?? '',
      public6: defaults.public6 ?? '',
      lan: defaults.lan ?? '',
      mesh: defaults.mesh ?? '',
    };
    setScope(preferred);
    setUrls(nextUrls);
    setUrl(nextUrls[preferred]);
    setIconType('builtin');
    setIconName('');
    setIconUrl('');
  }, [discovery, clearError]);

  if (!discovery) return null;

  const previewUrl = normalizeLinkUrl(url, scope) ?? undefined;
  const configuredBase = configuredNetworkBase(network, scope);

  const changeScope = (next: NetworkScope) => {
    setScope(next);
    setUrl(urls[next] ?? '');
    setUrlInvalid(false);
    setFormError(null);
  };

  const setScopeUrl = (next: string) => {
    setUrl(next);
    setUrls((prev) => ({ ...prev, [scope]: next }));
    setUrlInvalid(false);
    setFormError(null);
  };

  const submit = async () => {
    if (saving) return;
    const normalized = normalizeLinkUrl(url, scope);
    if (!normalized) {
      setUrlInvalid(true);
      setFormError('请输入有效的访问地址，例如 http://192.168.1.10:8096 或 https://nas.example.com');
      return;
    }
    setSaving(true);
    setFormError(null);
    const finalUrls: NodeUrls = {};
    for (const s of NETWORK_SCOPES) {
      const raw = s === scope ? normalized : urls[s].trim();
      const parsed = normalizeLinkUrl(raw, s);
      if (parsed) finalUrls[s] = parsed;
    }
    const ok = await pinDiscovery(discovery.containerId, {
      name: name.trim() || undefined,
      url: normalized,
      network: scope,
      urls: finalUrls,
      groupId: activeGroupId,
      iconType,
      iconName: iconName.trim() || undefined,
      iconUrl: iconUrl.trim() || undefined,
    });
    setSaving(false);
    if (ok) onClose();
  };

  const shownError = formError ?? error;

  return (
    <Modal open={!!discovery} onClose={onClose} labelledBy="pin-dialog-title">
      <div className="relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="absolute -right-1 -top-1 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-slate-100/80 text-slate-500 transition hover:bg-slate-200/80 hover:text-slate-700 active:scale-90"
        >
          <X size={18} />
        </button>
        <div className="mb-4 flex items-start justify-between gap-3 pr-9">
          <div className="min-w-0">
            <h2 id="pin-dialog-title" className="text-[19px] font-semibold tracking-tight text-slate-900">
              固定为图标
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              容器 <span className="font-medium text-slate-700">{discovery.name}</span> · 端口 {portLabel(discovery)}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            <BuiltinIcon
              name={name || discovery.name}
              iconName={iconName}
              iconType={iconType}
              iconUrl={iconUrl}
              siteUrl={previewUrl}
              size={44}
              radius={13}
            />
            <span className="text-[10px] leading-none text-slate-400">预览</span>
          </div>
        </div>

        <div className="mb-4 mt-4">
          <label className={`mb-3 ${LABEL}`}>
            名称
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus className={INPUT} />
          </label>

          <AddressScopeField
            scope={scope}
            onScopeChange={changeScope}
            url={url}
            onUrlChange={setScopeUrl}
            invalid={urlInvalid}
            configuredBase={configuredBase}
            onUseConfiguredBase={(base) => setScopeUrl(containerAddress(base, scope, publishedPort(discovery)))}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className={LABEL}>
              图标来源
              <select value={iconType} onChange={(e) => setIconType(e.target.value as IconType)} className={INPUT}>
                <option value="builtin">内置 / 首字母</option>
                <option value="favicon">外部 favicon</option>
              </select>
            </label>
            {iconType === 'builtin' ? (
              <label className={LABEL}>
                内置图标名
                <input
                  value={iconName}
                  onChange={(e) => setIconName(e.target.value)}
                  list="pin-builtin-icon-options"
                  placeholder="留空则用首字母"
                  className={INPUT}
                />
                <datalist id="pin-builtin-icon-options">
                  {builtinIconKeys.map((k) => (
                    <option key={k} value={k} />
                  ))}
                </datalist>
              </label>
            ) : (
              <label className={LABEL}>
                favicon URL
                <input
                  value={iconUrl}
                  onChange={(e) => setIconUrl(e.target.value)}
                  placeholder="留空自动用站点 favicon"
                  className={INPUT}
                />
              </label>
            )}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
            {configuredBase
              ? '已按设置 → 网络配置为已填写的网络环境生成默认地址：局域网 / 组网自动补全容器端口，外网V4 / 外网V6 使用子域名反代地址（不要求也不追加容器端口）；切换上方范围可查看或修改对应地址，也可继续补充反代路径。'
              : '反代路径由你的 NAS 规则决定，请填写完整可访问地址；未写协议时会按所选网络范围自动补全。可在设置 → 网络配置中预填各网络地址，之后固定容器时会自动为四个环境生成默认地址。'}
          </p>
        </div>

        {shownError && (
          <div role="alert" className="mb-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-600 ring-1 ring-red-100">
            {shownError}
          </div>
        )}

        <div className="mt-1 flex items-center gap-2.5 border-t border-slate-100 pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-11 flex-1 rounded-xl bg-slate-100 px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-200/70 active:scale-[0.98] sm:h-10 sm:flex-none sm:bg-transparent sm:hover:bg-slate-100"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving}
            className="h-11 flex-1 rounded-xl bg-accent px-5 text-sm font-medium text-white shadow-[0_8px_20px_-10px_var(--accent)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none sm:h-10 sm:flex-none"
          >
            {saving ? '固定中…' : '固定'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
