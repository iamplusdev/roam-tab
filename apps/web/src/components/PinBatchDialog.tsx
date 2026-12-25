import { useEffect, useState } from 'react';
import { X, Container } from 'lucide-react';
import {
  detectNetworkScope,
  normalizeLinkUrl,
  type Discovery,
  type NetworkScope,
} from '@roamtab/shared';
import { useAppStore } from '../store/useAppStore';
import { type PinInput } from '../lib/api';
import { Modal } from './Modal';
import { NETWORK_META, SCOPE_ORDER } from './AddressScope';

interface Props {
  discoveries: Discovery[] | null;
  onClose: () => void;
}

interface Row {
  id: string;
  discovery: Discovery;
  url: string;
  /** 用户是否手动改过地址；改过之后切换主机/范围不再覆盖 */
  touched: boolean;
}

const INPUT =
  'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm';

function hostOfLocation(): string {
  if (typeof window === 'undefined') return '';
  const h = window.location.hostname;
  if (!h) return '';
  return h.includes(':') && !h.startsWith('[') ? `[${h}]` : h;
}

function initialScope(host: string): NetworkScope {
  if (!host) return 'lan';
  const bare = host.replace(/^\[|\]$/g, '');
  // 本机回环与单标签主机名（如容器名 / NAS 短名）按局域网处理，使用 http
  if (bare === 'localhost' || bare === '::1' || bare.startsWith('127.') || !bare.includes('.')) return 'lan';
  return detectNetworkScope(host);
}

/** 取容器第一个已发布的 TCP 端口（没有则退回第一个已发布端口） */
function publishedPort(d: Discovery): number | undefined {
  const tcp = d.ports.find((p) => p.type === 'tcp' && p.public);
  return (tcp ?? d.ports.find((p) => p.public))?.public;
}

function buildUrl(host: string, port: number | undefined, scope: NetworkScope): string {
  if (!host || !port) return '';
  const protocol = NETWORK_META[scope].protocol;
  const defaultPort = (protocol === 'http://' && port === 80) || (protocol === 'https://' && port === 443);
  return `${protocol}${host}${defaultPort ? '' : `:${port}`}`;
}

function portLabel(d: Discovery): string {
  if (!d.ports.length) return '无发布端口';
  return d.ports
    .map((p) => (p.public ? `${p.public}→${p.private}/${p.type}` : `${p.private}/${p.type}`))
    .join(', ');
}

/** 设置中心 · 容器发现：勾选多个发现项后批量固定为图标 */
export function PinBatchDialog({ discoveries, onClose }: Props) {
  const { pinDiscoveries } = useAppStore();
  const activeGroupId = useAppStore((s) => s.activeGroupId);
  const [host, setHost] = useState('');
  const [scope, setScope] = useState<NetworkScope>('lan');
  const [rows, setRows] = useState<Row[]>([]);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!discoveries) return;
    const h = hostOfLocation();
    const s = initialScope(h);
    setHost(h);
    setScope(s);
    setRows(discoveries.map((d) => ({ id: d.containerId, discovery: d, url: buildUrl(h, publishedPort(d), s), touched: false })));
    setInvalid(new Set());
    setFormError(null);
  }, [discoveries]);

  if (!discoveries) return null;

  const changeHost = (next: string) => {
    setHost(next);
    setFormError(null);
    setRows((prev) =>
      prev.map((r) => (r.touched ? r : { ...r, url: buildUrl(next, publishedPort(r.discovery), scope) })),
    );
  };

  const changeScope = (next: NetworkScope) => {
    setScope(next);
    setFormError(null);
    setRows((prev) =>
      prev.map((r) => (r.touched ? r : { ...r, url: buildUrl(host, publishedPort(r.discovery), next) })),
    );
  };

  const changeUrl = (id: string, url: string) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, url, touched: true } : r)));
    setInvalid((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setFormError(null);
  };

  const submit = async () => {
    if (saving) return;
    const bad = new Set<string>();
    const items: Array<{ id: string; input: PinInput }> = [];
    for (const r of rows) {
      const normalized = normalizeLinkUrl(r.url, scope);
      if (!normalized) {
        bad.add(r.id);
        continue;
      }
      items.push({
        id: r.id,
        input: {
          name: r.discovery.name,
          url: normalized,
          network: scope,
          groupId: activeGroupId,
          iconType: 'builtin',
        },
      });
    }
    if (bad.size > 0) {
      setInvalid(bad);
      setFormError('有容器缺少有效访问地址（未发布端口或地址格式错误），请在下方逐条填写后再添加。');
      return;
    }
    setSaving(true);
    setFormError(null);
    setInvalid(new Set());
    const result = await pinDiscoveries(items);
    setSaving(false);
    if (result.failed === 0) {
      onClose();
      return;
    }
    setFormError(
      `成功添加 ${result.ok} 个，失败 ${result.failed} 个${result.error ? `：${result.error}` : ''}；可修正后重试，已固定的容器会自动跳过。`,
    );
  };

  return (
    <Modal open={!!discoveries} onClose={onClose} labelledBy="pin-batch-title">
      <div className="relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="absolute -right-1 -top-1 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-slate-100/80 text-slate-500 transition hover:bg-slate-200/80 hover:text-slate-700 active:scale-90"
        >
          <X size={18} />
        </button>
        <div className="mb-4 pr-9">
          <h2 id="pin-batch-title" className="text-[19px] font-semibold tracking-tight text-slate-900">
            批量添加为图标
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            已选 <span className="font-medium text-slate-700">{rows.length}</span> 个容器 · 固定到当前分组；默认按宿主机地址与已发布端口生成访问地址，可在下方逐条修改。
          </p>
        </div>

        <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <label className="block text-[13px] font-medium text-slate-600">
            宿主机地址
            <input
              value={host}
              onChange={(e) => changeHost(e.target.value)}
              placeholder="nas.local 或 192.168.1.10"
              className={`mt-1.5 ${INPUT}`}
            />
          </label>
          <div>
            <div className="mb-1.5 text-[13px] font-medium text-slate-600">地址范围</div>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="批量地址网络范围">
              {SCOPE_ORDER.map((id) => {
                const meta = NETWORK_META[id];
                const Icon = meta.icon;
                const active = scope === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    title={meta.desc}
                    onClick={() => changeScope(id)}
                    className={`flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-medium transition ${
                      active
                        ? 'bg-accent text-white shadow-sm'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70'
                    }`}
                  >
                    <Icon size={12} />
                    {meta.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
          {rows.map((r) => {
            const isBad = invalid.has(r.id);
            return (
              <div
                key={r.id}
                data-batch-row={r.id}
                className={`rounded-xl border px-3 py-2.5 transition ${
                  isBad ? 'border-red-200 bg-red-50/40' : 'border-slate-200/80 bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600 ring-1 ring-sky-100">
                    <Container size={14} strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-slate-800">{r.discovery.name}</div>
                    <div className="truncate font-mono text-[10px] text-slate-400">{portLabel(r.discovery)}</div>
                  </div>
                </div>
                <input
                  value={r.url}
                  onChange={(e) => changeUrl(r.id, e.target.value)}
                  aria-label={`${r.discovery.name} 访问地址`}
                  placeholder="未发布端口，请填写访问地址（如反代地址）"
                  className={`mt-2 ${INPUT} ${isBad ? 'border-red-300 focus:border-red-400 focus:ring-red-100' : ''}`}
                />
              </div>
            );
          })}
        </div>

        {formError && (
          <div role="alert" className="mt-3 rounded-xl bg-red-50 px-3.5 py-2.5 text-[13px] text-red-600 ring-1 ring-red-100">
            {formError}
          </div>
        )}

        <div className="mt-4 flex items-center gap-2.5 border-t border-slate-100 pt-3.5">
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
            disabled={saving || rows.length === 0}
            className="h-11 flex-1 rounded-xl bg-accent px-5 text-sm font-medium text-white shadow-[0_8px_20px_-10px_var(--accent)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none sm:h-10 sm:flex-none"
          >
            {saving ? '添加中…' : `添加 ${rows.length} 个图标`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
