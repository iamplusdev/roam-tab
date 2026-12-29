import { useEffect, useState } from 'react';
import { ChevronRight, Compass, Download, Image as ImageIcon, Loader2, X } from 'lucide-react';
import {
  NETWORK_SCOPES,
  configuredNetworkBase,
  firstConfiguredScope,
  normalizeLinkUrl,
  normalizeNetworkScope,
  detectNetworkScope,
  resolveNodeAddresses,
  type Node,
  type IconType,
  type NetworkScope,
  type NodeUrls,
} from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { api, type NodeUpsert } from '../lib/api';
import { Modal } from './Modal';
import { useBuiltinIconKeys, BuiltinIcon } from './BuiltinIcon';
import { AddressScopeField, NETWORK_META } from './AddressScope';

interface Props {
  open: boolean;
  node?: Node | null;
  onClose: () => void;
  /** 新建图标时：返回网址导航选择（编辑模式不显示） */
  onBrowse?: () => void;
}

const INPUT =
  'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm';
const LABEL = 'mb-3 block text-[13px] font-medium text-slate-600';

const EMPTY_URLS: Record<NetworkScope, string> = { public4: '', public6: '', lan: '', mesh: '' };

export function NodeDialog({ open, node, onClose, onBrowse }: Props) {
  const builtinIconKeys = useBuiltinIconKeys();
  const { addNode, editNode, error, clearError } = useAppStore();
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const networkConfig = useAppStore((s) => s.settings.network);
  const [name, setName] = useState('');
  const [urls, setUrls] = useState<Record<NetworkScope, string>>(EMPTY_URLS);
  const [scope, setScope] = useState<NetworkScope>('public4');
  // 由网络配置自动填入、用户尚未补充的前缀；切换范围时若未补充则清掉，避免保存无关地址
  const [autoFilled, setAutoFilled] = useState<Partial<Record<NetworkScope, string>>>({});
  const [type, setType] = useState<Node['type']>('link');
  const [iconType, setIconType] = useState<IconType>('builtin');
  const [iconName, setIconName] = useState('');
  const [iconUrl, setIconUrl] = useState('');
  const [iconRef, setIconRef] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchSource, setFetchSource] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [urlInvalid, setUrlInvalid] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    clearError();
    setFormError(null);
    setUrlInvalid(false);
    setName(node?.name ?? '');
    const initial: Record<NetworkScope, string> = { ...EMPTY_URLS };
    const network = useAppStore.getState().settings.network;
    const auto: Partial<Record<NetworkScope, string>> = {};
    let initialScope: NetworkScope;
    if (node) {
      for (const item of resolveNodeAddresses(node)) initial[item.scope] = item.url;
      initialScope = normalizeNetworkScope(node.network, node.url ?? '') ?? detectNetworkScope(node.url ?? '');
    } else {
      // 新建时优先选已配置的范围，并把配置的地址作为前缀填入，用户补充端口或路径即可
      const preferred = firstConfiguredScope(network);
      initialScope = preferred ?? 'public4';
      const base = preferred ? configuredNetworkBase(network, preferred) : '';
      if (preferred && base) {
        initial[preferred] = base;
        auto[preferred] = base;
      }
    }
    setUrls(initial);
    setAutoFilled(auto);
    setScope(initialScope);
    setType(node?.type ?? 'link');
    setIconType(node?.iconType ?? 'builtin');
    setIconName(node?.iconName ?? '');
    setIconUrl(node?.iconUrl ?? '');
    setIconRef(node?.iconType === 'upload' ? (node.iconRef ?? '') : '');
    setUploadError(null);
    setFetching(false);
    setFetchError(null);
    setFetchSource(null);
  }, [open, node, clearError]);

  if (!open) return null;

  const url = urls[scope];
  const configuredBase = configuredNetworkBase(networkConfig, scope);
  const filledCount = NETWORK_SCOPES.filter((s) => urls[s].trim()).length;

  const changeScope = (next: NetworkScope) => {
    if (next === scope) return;
    const net = useAppStore.getState().settings.network;
    const base = configuredNetworkBase(net, next);
    const updated = { ...urls };
    const nextAuto = { ...autoFilled };
    const prevAuto = autoFilled[scope];
    // 当前范围只是自动填入前缀、用户没补充内容时，切走即清空
    if (prevAuto && updated[scope] === prevAuto) {
      updated[scope] = '';
      delete nextAuto[scope];
    }
    // 目标范围为空且已配置地址时，自动填入基础地址
    if (base && !updated[next].trim()) {
      updated[next] = base;
      nextAuto[next] = base;
    }
    setUrls(updated);
    setAutoFilled(nextAuto);
    setScope(next);
    setUrlInvalid(false);
    setFormError(null);
  };

  const changeUrl = (next: string) => {
    setUrls((prev) => ({ ...prev, [scope]: next }));
    const auto = autoFilled[scope];
    if (auto !== undefined && next !== auto) {
      setAutoFilled((prev) => {
        if (prev[scope] !== auto) return prev;
        const out = { ...prev };
        delete out[scope];
        return out;
      });
    }
    setUrlInvalid(false);
    setFormError(null);
  };
  const filledMap: Partial<Record<NetworkScope, boolean>> = {
    public4: Boolean(urls.public4.trim()),
    public6: Boolean(urls.public6.trim()),
    lan: Boolean(urls.lan.trim()),
    mesh: Boolean(urls.mesh.trim()),
  };

  let previewUrl: string | undefined;
  for (const s of [scope, ...NETWORK_SCOPES]) {
    const raw = urls[s].trim();
    if (!raw) continue;
    const normalized = normalizeLinkUrl(raw, s);
    if (normalized) {
      previewUrl = normalized;
      break;
    }
  }
  const hasPreview = Boolean(name.trim() || iconName.trim() || iconUrl.trim() || iconRef || iconType === 'favicon');

  const pickIcon = async (file: File | undefined) => {
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
    if (!allowed.includes(file.type) || file.size > 512 * 1024) {
      setUploadError('仅支持 512KB 以内的 PNG / JPEG / WebP / GIF / SVG');
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      const result = await api.uploadIcon({ filename: file.name, mime: file.type, data });
      setIconRef(result.ref);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  /** 根据当前填写的地址抓取站点图标，成功后作为上传图标保存到本地 */
  const fetchFromUrl = async () => {
    const source = previewUrl;
    if (!source) {
      setFetchError('请先在上方填写访问地址');
      return;
    }
    setFetching(true);
    setFetchError(null);
    setFetchSource(null);
    try {
      const result = await api.fetchIcon(source);
      setIconType('upload');
      setIconRef(result.ref);
      setFetchSource(result.sourceUrl);
      setUploadError(null);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : '抓取失败，请稍后重试');
    } finally {
      setFetching(false);
    }
  };

  const submit = async () => {
    if (!name.trim() || saving) return;
    let linkUrl: string | null = null;
    let primaryScope: NetworkScope = scope;
    let scopeUrls: NodeUrls | null = null;
    if (type === 'link') {
      const order: NetworkScope[] = [scope, ...NETWORK_SCOPES.filter((s) => s !== scope)];
      const normalized: NodeUrls = {};
      for (const s of order) {
        const raw = urls[s].trim();
        if (!raw) continue;
        const next = normalizeLinkUrl(raw, s);
        if (!next) {
          setScope(s);
          setUrlInvalid(true);
          setFormError(
            `${NETWORK_META[s].label}地址无效，请输入例如 https://example.com、[240e:...]:8096 或 192.168.1.10:8096`,
          );
          return;
        }
        normalized[s] = next;
      }
      primaryScope = normalized[scope] ? scope : NETWORK_SCOPES.find((s) => normalized[s]) ?? scope;
      linkUrl = normalized[primaryScope] ?? null;
      if (!linkUrl) {
        setUrlInvalid(true);
        setFormError('请填写访问地址，例如 https://example.com 或 192.168.1.10:8096');
        return;
      }
      scopeUrls = normalized;
    }
    setUrlInvalid(false);
    setFormError(null);
    setSaving(true);
    const payload: NodeUpsert = {
      name: name.trim(),
      type,
      network: type === 'link' ? primaryScope : null,
      urls: type === 'link' ? scopeUrls : null,
      iconType,
      // null 表示清空；编辑时可以把原先填过的图标名 / favicon 地址清掉
      iconName: iconName.trim() ? iconName.trim() : null,
      iconUrl: iconUrl.trim() ? iconUrl.trim() : null,
      iconRef: iconType === 'upload' && iconRef ? iconRef : null,
      url: type === 'link' ? linkUrl : null,
      // 新建的图标归入当前分组；编辑时不改变所属分组
      groupId: node ? undefined : activeGroupId,
    };
    // 新建时不传 parentId / orderIndex：由服务端追加到根级末尾，避免固定 999 导致顺序并列
    const ok = node ? await editNode(node.id, payload) : await addNode(payload);
    setSaving(false);
    if (ok) onClose();
  };

  const shownError = formError ?? error;

  return (
    <Modal open={open} onClose={onClose} labelledBy="node-dialog-title">
      <div className="relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="absolute -right-1 -top-1 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-slate-100/80 text-slate-500 transition hover:bg-slate-200/80 hover:text-slate-700 active:scale-90"
        >
          <X size={18} />
        </button>

        <div className="mb-5 flex items-start justify-between gap-3 pr-9">
          <div className="min-w-0">
            <h2 id="node-dialog-title" className="text-[19px] font-semibold tracking-tight text-slate-900">
              {node ? '编辑图标' : '添加图标'}
            </h2>
            {type === 'link' && (
              <p className="mt-1 text-xs leading-relaxed text-slate-400">
                可同时配置外网V4、外网V6、局域网、组网地址，右键图标分别打开或复制
              </p>
            )}
          </div>
          {type === 'link' && (
            <div className="flex shrink-0 flex-col items-center gap-1.5">
              {hasPreview ? (
                <BuiltinIcon
                  name={name || '?'}
                  iconName={iconName}
                  iconType={iconType}
                  iconUrl={iconUrl}
                  iconRef={iconType === 'upload' ? iconRef : undefined}
                  siteUrl={previewUrl}
                  size={44}
                  radius={13}
                />
              ) : (
                <span className="flex h-11 w-11 items-center justify-center rounded-[13px] border border-dashed border-slate-300 bg-slate-50 text-slate-300">
                  <ImageIcon size={18} strokeWidth={1.8} />
                </span>
              )}
              <span className="text-[10px] leading-none text-slate-400">预览</span>
            </div>
          )}
        </div>

        {!node && onBrowse && (
          <button
            type="button"
            onClick={onBrowse}
            className="mb-4 flex w-full items-center justify-between gap-2 rounded-xl border border-accent/20 bg-accent-soft px-3.5 py-2.5 text-left text-[13px] font-medium text-accent transition hover:brightness-[0.98] active:scale-[0.99]"
          >
            <span className="flex items-center gap-2">
              <Compass size={15.5} strokeWidth={2} />
              从网址导航选择常用网站
            </span>
            <ChevronRight size={16} className="shrink-0 opacity-70" />
          </button>
        )}

        <label className={LABEL}>
          类型
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value as Node['type']);
              setFormError(null);
              setUrlInvalid(false);
            }}
            className={INPUT}
          >
            <option value="link">链接</option>
            <option value="folder">文件夹</option>
          </select>
        </label>

        <label className={LABEL}>
          名称
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            placeholder={type === 'folder' ? '例如：NAS 服务' : '例如：GitHub'}
            className={INPUT}
          />
        </label>

        {type === 'link' ? (
          <>
            <AddressScopeField
              scope={scope}
              filled={filledMap}
              onScopeChange={changeScope}
              onSuggestScope={(next) => {
                setUrls((prev) =>
                  prev[next].trim() ? prev : { ...prev, [scope]: '', [next]: prev[scope] },
                );
                setAutoFilled({});
                setScope(next);
                setUrlInvalid(false);
                setFormError(null);
              }}
              url={url}
              onUrlChange={changeUrl}
              invalid={urlInvalid}
              configuredBase={configuredBase}
              onUseConfiguredBase={(base) => {
                setUrls((prev) => ({ ...prev, [scope]: base }));
                setAutoFilled((prev) => ({ ...prev, [scope]: base }));
                setUrlInvalid(false);
                setFormError(null);
              }}
            />

            {filledCount > 1 && (
              <p className="-mt-1.5 mb-3 rounded-xl bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                已配置 {filledCount} 个地址；右键图标可在「打开 / 复制链接」中选择外网V4、外网V6、局域网、组网地址。
              </p>
            )}

            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-[13px] font-medium text-slate-600">
                图标来源
                <select
                  value={iconType}
                  onChange={(e) => setIconType(e.target.value as IconType)}
                  className={INPUT}
                >
                  <option value="builtin">内置 / 首字母</option>
                  <option value="favicon">外部 favicon</option>
                  <option value="upload">上传图标</option>
                </select>
              </label>
              {iconType === 'upload' ? (
                <div className="block text-[13px] font-medium text-slate-600">
                  本地图片
                  <label className={`${INPUT} flex cursor-pointer items-center justify-between gap-2`}>
                    <span className="truncate text-slate-500">
                      {uploading ? '上传中…' : iconRef ? '已上传 · 点击可更换' : '选择图片（≤512KB）'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                      className="hidden"
                      onChange={(e) => { void pickIcon(e.target.files?.[0]); e.target.value = ''; }}
                    />
                  </label>
                </div>
              ) : iconType === 'builtin' ? (
                <label className="block text-[13px] font-medium text-slate-600">
                  内置图标名
                  <input
                    value={iconName}
                    onChange={(e) => setIconName(e.target.value)}
                    list="builtin-icon-options"
                    placeholder="留空则用首字母"
                    className={INPUT}
                  />
                  <datalist id="builtin-icon-options">
                    {builtinIconKeys.map((k) => (
                      <option key={k} value={k} />
                    ))}
                  </datalist>
                </label>
              ) : (
                <label className="block text-[13px] font-medium text-slate-600">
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

            {/* 根据填写的地址自动抓取站点图标（favicon / apple-touch-icon / og:image） */}
            <button
              type="button"
              onClick={() => void fetchFromUrl()}
              disabled={fetching || !previewUrl}
              className="mb-2 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-accent/35 bg-accent-soft/60 px-3.5 py-2.5 text-[13px] font-medium text-accent transition hover:bg-accent-soft active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {fetching ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
              {fetching ? '正在抓取图标…' : '根据地址抓取图标'}
            </button>
            {fetchSource && (
              <p className="-mt-0.5 mb-3 truncate text-[11px] text-emerald-600" title={fetchSource}>
                已抓取并保存图标 · {fetchSource}
              </p>
            )}
            {fetchError && (
              <p className="-mt-0.5 mb-3 text-[11px] text-red-500">{fetchError}</p>
            )}
            {!previewUrl && type === 'link' && (
              <p className="-mt-0.5 mb-3 text-[11px] text-slate-400">填写访问地址后可按地址抓取图标</p>
            )}

            {iconType === 'favicon' && (
              <p className="-mt-1 mb-3 text-[11px] leading-relaxed text-slate-400">
                留空时会尝试加载站点根目录的 /favicon.ico；局域网 / 组网站点需当前设备可访问，加载失败自动降级为首字母图标。
              </p>
            )}
            {iconType === 'upload' && (
              <p className="-mt-1 mb-3 text-[11px] leading-relaxed text-slate-400">
                上传的图标保存在本机服务端、按内容哈希去重，不纳入 WebDAV 同步；其它设备缺少该文件时会自动降级为首字母图标。
              </p>
            )}
            {uploadError && (
              <p className="-mt-1 mb-3 text-[11px] text-red-500">{uploadError}</p>
            )}
          </>
        ) : (
          <p className="mb-4 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[12px] leading-relaxed text-slate-500">
            文件夹可收纳链接图标：把图标拖到文件夹或文件夹面板上即可移入。合并新文件夹请右键根级链接图标选择「合并为文件夹…」。
          </p>
        )}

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
            disabled={saving || !name.trim()}
            className="h-11 flex-1 rounded-xl bg-accent px-5 text-sm font-medium text-white shadow-[0_8px_20px_-10px_var(--accent)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none sm:h-10 sm:flex-none"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
