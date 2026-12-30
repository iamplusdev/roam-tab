import { useEffect, useMemo, useRef, useState } from 'react';
import type { Discovery } from '@roamtab/shared';
import { RefreshCw, Container, Plus, AlertCircle, CheckCircle2, ShieldCheck, ListPlus } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { PinDialog } from './PinDialog';
import { PinBatchDialog } from './PinBatchDialog';

function portText(p: Discovery['ports'][number]): string {
  return p.public ? `${p.public} → ${p.private}/${p.type}` : `${p.private}/${p.type}（未发布）`;
}

/** 设置中心 · 容器发现：只读扫描运行中的 Docker 容器，并固定为起始页图标 */
export function DockerDiscovery({ onOpenNetwork }: { onOpenNetwork?: () => void } = {}) {
  const { scan, scanning, scanContainers, nodes } = useAppStore();
  const [pinning, setPinning] = useState<Discovery | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchTargets, setBatchTargets] = useState<Discovery[] | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  // 已固定的容器 ID 集合（iconRef = docker:<id>）
  const pinnedIds = useMemo(
    () => new Set(nodes.filter((n) => n.iconRef?.startsWith('docker:')).map((n) => n.iconRef!.slice(7))),
    [nodes],
  );

  useEffect(() => {
    // 进入分区先展示缓存，不主动触发实时扫描
    void scanContainers(false);
  }, [scanContainers]);

  const items = useMemo(() => scan?.items ?? [], [scan]);
  const degraded = Boolean(scan && !scan.ok && scan.error);
  const selectableItems = useMemo(() => items.filter((d) => !pinnedIds.has(d.containerId)), [items, pinnedIds]);

  // 清理已不存在或已固定的选中项（扫描刷新、固定完成后自动收敛）
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((id) => selectableItems.some((d) => d.containerId === id)));
      return next.size === prev.size ? prev : next;
    });
  }, [selectableItems]);

  const selectedCount = selected.size;
  const allSelected = selectableItems.length > 0 && selectableItems.every((d) => selected.has(d.containerId));
  const someSelected = selectedCount > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) selectableItems.forEach((d) => next.delete(d.containerId));
      else selectableItems.forEach((d) => next.add(d.containerId));
      return next;
    });
  };

  const openBatch = () => {
    const targets = items.filter((d) => selected.has(d.containerId) && !pinnedIds.has(d.containerId));
    if (targets.length > 0) setBatchTargets(targets);
  };

  return (
    <>
      <section className="rounded-[18px] border border-slate-200/70 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-24px_rgba(15,23,42,0.3)] sm:rounded-2xl sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
              <Container size={16} className="text-accent" /> Docker 容器发现
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              通过只读代理或显式启用的本机 Docker Socket 读取运行中的容器名称与端口，不会读取环境变量、挂载卷或镜像历史。发现的服务可一键固定，也可勾选多个批量添加为图标。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void scanContainers(true)}
            disabled={scanning}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-white shadow-sm transition hover:brightness-110 active:scale-95 disabled:opacity-50"
          >
            <RefreshCw size={13} className={scanning ? 'animate-spin' : ''} />
            {scanning ? '扫描中…' : '重新扫描'}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${degraded ? 'bg-amber-400' : scan?.ok ? 'bg-emerald-500' : 'bg-slate-300'}`} />
            {degraded ? '容器扫描不可用' : scan?.ok ? '容器扫描已连接' : '等待扫描'}
          </span>
          <span>
            {scan?.discoveredAt ? `上次扫描：${new Date(scan.discoveredAt).toLocaleString()}` : '尚未扫描'}
          </span>
        </div>

        {degraded && (
          <div className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-800 ring-1 ring-amber-100">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>
              {scan?.error}。扫描不可用不影响图标与同步等其它功能；Docker 部署可配置
              <code className="mx-1 rounded bg-amber-100 px-1 py-0.5 font-mono text-[10px]">ROAMTAB_DOCKER_PROXY_URL</code>
              配合只读代理（推荐），或显式设置
              <code className="mx-1 rounded bg-amber-100 px-1 py-0.5 font-mono text-[10px]">ROAMTAB_DOCKER_SOCKET</code>
              直接挂载 Docker Socket（相当于授予容器宿主机控制权，风险自负）。
            </span>
          </div>
        )}

        <div className="mt-4 flex items-start justify-between gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-500">
          <span className="flex items-start gap-2">
            <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-600" />
            <span>
              固定图标时可选择地址类型（外网 / 局域网 / 组网），自动补全协议并保存；勾选多个容器可批量添加，默认使用
              <span className="font-medium text-slate-600">设置 → 网络配置</span>
              中填写的地址（未配置时使用当前访问主机）：局域网 / 组网自动追加已发布端口，外网V4 / 外网V6 走子域名反代无需端口，可在弹窗中继续补充路径；同一容器重复固定会被跳过。
            </span>
          </span>
          {onOpenNetwork && (
            <button
              type="button"
              onClick={onOpenNetwork}
              className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-accent shadow-sm ring-1 ring-slate-200/80 transition hover:bg-accent-soft active:scale-95"
            >
              网络配置
            </button>
          )}
        </div>
      </section>

      <section className="rounded-[18px] border border-slate-200/70 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_10px_28px_-24px_rgba(15,23,42,0.3)] sm:rounded-2xl sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-800">发现的服务</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">{items.length} 个容器</span>
          </div>
          {selectableItems.length > 0 && (
            <div className="flex items-center gap-2.5">
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500 select-none">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allSelected}
                  onChange={toggleAll}
                  className="h-3.5 w-3.5 cursor-pointer [accent-color:var(--accent)]"
                />
                全选
              </label>
              <button
                type="button"
                onClick={openBatch}
                disabled={selectedCount === 0}
                className="flex items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
              >
                <ListPlus size={13} />
                批量添加{selectedCount > 0 ? ` (${selectedCount})` : ''}
              </button>
            </div>
          )}
        </div>

        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-200 py-10 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <Container size={20} />
            </span>
            <p className="text-xs text-slate-500">
              {scan?.error
                ? '暂无发现项'
                : !scan || scan.discoveredAt === null
                  ? '尚未扫描，点击右上角「重新扫描」'
                  : '当前没有运行中的容器'}
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {items.map((d) => {
              const pinned = pinnedIds.has(d.containerId);
              return (
                <li
                  key={d.containerId}
                  className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 transition hover:border-slate-300/80 hover:bg-slate-50/60"
                >
                  <label
                    className={`flex min-w-0 flex-1 items-center gap-3 ${pinned ? 'cursor-default' : 'cursor-pointer'}`}
                    title={pinned ? '已固定为图标' : selected.has(d.containerId) ? '取消选择' : '选择用于批量添加'}
                  >
                    <input
                      type="checkbox"
                      checked={pinned || selected.has(d.containerId)}
                      disabled={pinned}
                      onChange={() => toggleSelect(d.containerId)}
                      aria-label={`选择容器 ${d.name}`}
                      className="h-4 w-4 shrink-0 cursor-pointer [accent-color:var(--accent)] disabled:cursor-default disabled:opacity-60"
                    />
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 ring-1 ring-sky-100">
                      <Container size={17} strokeWidth={1.8} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-slate-800">{d.name}</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {d.ports.length === 0 ? (
                          <span className="text-[11px] text-slate-400">无发布端口</span>
                        ) : (
                          d.ports.map((p, i) => (
                            <span
                              key={`${p.private}-${p.type}-${p.public ?? 'none'}-${i}`}
                              className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600"
                            >
                              {portText(p)}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </label>
                  <button
                    type="button"
                    onClick={() => setPinning(d)}
                    disabled={pinned}
                    title={pinned ? '已固定为图标' : '固定为图标'}
                    className={`flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition active:scale-95 ${
                      pinned
                        ? 'cursor-default bg-emerald-50 text-emerald-700'
                        : 'bg-accent text-white shadow-sm hover:brightness-110'
                    }`}
                  >
                    {pinned ? (
                      <>
                        <CheckCircle2 size={13} /> 已固定
                      </>
                    ) : (
                      <>
                        <Plus size={13} /> 固定
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <PinDialog discovery={pinning} onClose={() => setPinning(null)} />
      <PinBatchDialog discoveries={batchTargets} onClose={() => setBatchTargets(null)} />
    </>
  );
}
