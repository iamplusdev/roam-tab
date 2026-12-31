import { useEffect, useState } from 'react';
import {
  ChevronRight,
  Compass,
  Download,
  Folder,
  Image as ImageIcon,
  Link2,
  Loader2,
  X,
} from 'lucide-react';
import {
  NETWORK_SCOPES,
  configuredNetworkBase,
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
import { useNetworkEnvStore } from '../lib/network-env';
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
const LABEL = 'block text-[13px] font-medium text-slate-600';
const SECTION = 'rounded-2xl border border-slate-200/80 bg-slate-50/60 p-4';

const EMPTY_URLS: Record<NetworkScope, string> = { public4: '', public6: '', lan: '', mesh: '' };

const TYPE_OPTIONS: Array<{ value: Node['type']; label: string; icon: typeof Link2 }> = [
  { value: 'link', label: '链接', icon: Link2 },
  { value: 'folder', label: '文件夹', icon: Folder },
];

const ICON_SOURCE_OPTIONS: Array<{ value: IconType; label: string; full: string }> = [
  { value: 'builtin', label: '内置', full: '内置 / 首字母' },
  { value: 'favicon', label: 'Favicon', full: '外部 favicon' },
  { value: 'upload', label: '上传', full: '上传图标' },
];

export function NodeDialog({ open, node, onClose, onBrowse }: Props) {
  const builtinIconKeys = useBuiltinIconKeys();
  const addNode = useAppStore((s) => s.addNode);
  const editNode = useAppStore((s) => s.editNode);
  const error = useAppStore((s) => s.error);
  const clearError = useAppStore((s) => s.clearError);
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const networkConfig = useAppStore((s) => s.settings.network);
  const [name, setName] = useState('');
  const [urls, setUrls] = useState<Record<NetworkScope, string>>(EMPTY_URLS);
  const [scope, setScope] = useState<NetworkScope>('public4');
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
    let initialScope: NetworkScope;
    if (node) {
      for (const item of resolveNodeAddresses(node)) initial[item.scope] = item.url;
      initialScope = normalizeNetworkScope(node.network, node.url ?? '') ?? detectNetworkScope(node.url ?? '');
    } else {
      // 自定义添加网址图标：四个网络环境地址都默认为空；仅默认选中当前检测环境方便归类
      const env = useNetworkEnvStore.getState();
      initialScope = env.override ?? (env.detected && env.detected !== 'offline' ? env.detected : 'public4');
    }
    setUrls(initial);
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
    setSaving(false);
  }, [open, node, clearError]);

  if (!open) return null;

  const url = urls[scope];
  const configuredBase = configuredNetworkBase(networkConfig, scope);
  const filledCount = NETWORK_SCOPES.filter((s) => urls[s].trim()).length;

  const changeScope = (next: NetworkScope) => {
    if (next === scope) return;
    setScope(next);
    setUrlInvalid(false);
    setFormError(null);
  };

  const changeUrl = (next: string) => {
    setUrls((prev) => ({ ...prev, [scope]: next }));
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
    <Modal
      open={open}
      onClose={onClose}
      labelledBy="node-dialog-title"
      panelClassName="relative max-h-[calc(100dvh-1.5rem)] w-full max-w-[540px] animate-pop-in overflow-y-auto overscroll-contain rounded-[24px] bg-white shadow-2xl sm:max-h-[calc(100dvh-2rem)]"
    >
      <div className="relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="absolute right-3.5 top-3.5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/80 text-slate-500 ring-1 ring-slate-200/80 transition hover:bg-slate-100 hover:text-slate-700 active:scale-90"
        >
          <X size={16} />
        </button>

        {/* 头部：标题、说明与实时图标预览 */}
        <div className="flex items-start justify-between gap-4 rounded-t-[24px] bg-gradient-to-br from-slate-50 via-white to-accent-soft/50 px-5 pb-4 pt-5 pr-16 sm:px-6 sm:pr-16">
          <div className="min-w-0">
            <h2 id="node-dialog-title" className="text-[19px] font-semibold tracking-tight text-slate-900">
              {node ? '编辑图标' : '添加图标'}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              {type === 'link'
                ? '可同时配置外网V4、外网V6、局域网、组网地址，右键图标分别打开或复制'
                : '文件夹可收纳链接图标，拖到文件夹或文件夹面板即可移入'}
            </p>
          </div>
          {type === 'link' && (
            <div className="flex shrink-0 flex-col items-center gap-1">
              {hasPreview ? (
                <BuiltinIcon
                  name={name || '?'}
                  iconName={iconName}
                  iconType={iconType}
                  iconUrl={iconUrl}
                  iconRef={iconType === 'upload' ? iconRef : undefined}
                  siteUrl={previewUrl}
                  size={48}
                  radius={14}
                />
              ) : (
                <span className="flex h-12 w-12 items-center justify-center rounded-[14px] border border-dashed border-slate-300 bg-white/70 text-slate-300">
                  <ImageIcon size={19} strokeWidth={1.8} />
                </span>
              )}
              <span className="text-[10px] leading-none text-slate-400">预览</span>
            </div>
          )}
        </div>

        <div className="space-y-4 px-5 pb-4 pt-4 sm:px-6">
          {!node && onBrowse && (
            <button
              type="button"
              onClick={onBrowse}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-accent/20 bg-accent-soft px-3.5 py-2.5 text-left text-[13px] font-medium text-accent transition hover:brightness-[0.98] active:scale-[0.99]"
            >
              <span className="flex items-center gap-2">
                <Compass size={15.5} strokeWidth={2} />
                从网址导航选择常用网站
              </span>
              <ChevronRight size={16} className="shrink-0 opacity-70" />
            </button>
          )}

          {/* 基础信息：类型切换 + 名称 */}
          <section className={SECTION}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className={LABEL}>类型</span>
              <div className="flex rounded-xl bg-slate-200/70 p-1" role="group" aria-label="类型">
                {TYPE_OPTIONS.map((opt) => {
                  const OptIcon = opt.icon;
                  const active = type === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setType(opt.value);
                        setFormError(null);
                        setUrlInvalid(false);
                      }}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3.5 text-[13px] font-medium transition ${
                        active
                          ? 'bg-white text-slate-900 shadow-[0_1px_3px_rgba(15,23,42,0.12)]'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      <OptIcon size={14} strokeWidth={2} />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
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
          </section>

          {type === 'link' ? (
            <>
              <section className="rounded-2xl border border-slate-200/80 bg-white p-4 pb-1">
                <AddressScopeField
                  scope={scope}
                  filled={filledMap}
                  onScopeChange={changeScope}
                  onSuggestScope={(next) => {
                    setUrls((prev) =>
                      prev[next].trim() ? prev : { ...prev, [scope]: '', [next]: prev[scope] },
                    );
                    setScope(next);
                    setUrlInvalid(false);
                    setFormError(null);
                  }}
                  url={url}
                  onUrlChange={changeUrl}
                  invalid={urlInvalid}
                  configuredBase={configuredBase}
                  onUseConfiguredBase={(base) => changeUrl(base)}
                />

                {filledCount > 1 && (
                  <p className="-mt-1.5 mb-3 rounded-xl bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                    已配置 {filledCount} 个地址；右键图标可在「打开 / 复制链接」中选择外网V4、外网V6、局域网、组网地址。
                  </p>
                )}
              </section>

              {/* 图标设置 */}
              <section className={SECTION}>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className={LABEL}>图标来源</span>
                  <div className="flex rounded-xl bg-slate-200/70 p-1" role="group" aria-label="图标来源">
                    {ICON_SOURCE_OPTIONS.map((opt) => {
                      const active = iconType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          title={opt.full}
                          onClick={() => setIconType(opt.value)}
                          className={`inline-flex h-8 items-center rounded-lg px-3 text-[13px] font-medium transition ${
                            active
                              ? 'bg-white text-slate-900 shadow-[0_1px_3px_rgba(15,23,42,0.12)]'
                              : 'text-slate-500 hover:text-slate-700'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {iconType === 'upload' ? (
                  <div className="mb-3">
                    <span className={LABEL}>本地图片</span>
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
                  <label className={`${LABEL} mb-3`}>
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
                  <label className={`${LABEL} mb-3`}>
                    favicon URL
                    <input
                      value={iconUrl}
                      onChange={(e) => setIconUrl(e.target.value)}
                      placeholder="留空自动用站点 favicon"
                      className={INPUT}
                    />
                  </label>
                )}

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
                  <p className="-mt-0.5 mb-2 truncate text-[11px] text-emerald-600" title={fetchSource}>
                    已抓取并保存图标 · {fetchSource}
                  </p>
                )}
                {fetchError && (
                  <p className="-mt-0.5 mb-2 text-[11px] text-red-500">{fetchError}</p>
                )}
                {!previewUrl && (
                  <p className="-mt-0.5 mb-2 text-[11px] text-slate-400">填写访问地址后可按地址抓取图标</p>
                )}
                {iconType === 'favicon' && (
                  <p className="-mt-1 mb-2 text-[11px] leading-relaxed text-slate-400">
                    留空时会尝试加载站点根目录的 /favicon.ico；局域网 / 组网站点需当前设备可访问，加载失败自动降级为首字母图标。
                  </p>
                )}
                {iconType === 'upload' && (
                  <p className="-mt-1 mb-2 text-[11px] leading-relaxed text-slate-400">
                    上传的图标保存在本机服务端、按内容哈希去重，不纳入 WebDAV 同步；其它设备缺少该文件时会自动降级为首字母图标。
                  </p>
                )}
                {uploadError && (
                  <p className="-mt-1 mb-2 text-[11px] text-red-500">{uploadError}</p>
                )}
              </section>
            </>
          ) : (
            <p className="rounded-2xl border border-slate-200/80 bg-slate-50/60 px-4 py-3 text-[12px] leading-relaxed text-slate-500">
              文件夹可收纳链接图标：把图标拖到文件夹或文件夹面板上即可移入。合并新文件夹请右键根级链接图标选择「合并为文件夹…」。
            </p>
          )}

          {shownError && (
            <div role="alert" className="rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-600 ring-1 ring-red-100">
              {shownError}
            </div>
          )}
        </div>

        <div className="sticky bottom-0 flex items-center justify-end gap-2.5 rounded-b-[24px] border-t border-slate-100 bg-white/95 px-5 py-3.5 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-xl px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-100 active:scale-[0.98]"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving || !name.trim()}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-sm font-medium text-white shadow-[0_8px_20px_-10px_var(--accent)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
