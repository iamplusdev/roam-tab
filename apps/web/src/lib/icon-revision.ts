import { useCallback, useSyncExternalStore } from 'react';

/**
 * 本地图标修订号：上传 / 抓取得到的图标按内容哈希寻址，同一内容重复上传或抓取时 iconRef 不变。
 * 若该 ref 之前因文件缺失加载失败（导入备份后图标文件丢失、跨设备同步只同步了引用等），
 * 仅靠 iconRef 变化无法触发 <img> 重试，弹窗预览与主界面图标就会一直停留在失败降级状态，
 * 直到刷新页面才恢复。这里为每个 ref 记录修订号，图标文件重新落盘后递增，
 * 已渲染的图标据此重置失败状态并带上版本参数重新加载。
 */
const revisions = new Map<string, number>();
const listeners = new Set<() => void>();

export function bumpIconRevision(ref: string): void {
  if (!ref) return;
  revisions.set(ref, (revisions.get(ref) ?? 0) + 1);
  for (const listener of listeners) listener();
}

export function getIconRevision(ref: string | undefined): number {
  return ref ? revisions.get(ref) ?? 0 : 0;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 订阅某个 iconRef 的修订号；未变化时返回稳定值，不会触发无谓重渲染 */
export function useIconRevision(ref: string | undefined): number {
  const getSnapshot = useCallback(() => getIconRevision(ref), [ref]);
  return useSyncExternalStore(subscribe, getSnapshot, () => 0);
}
