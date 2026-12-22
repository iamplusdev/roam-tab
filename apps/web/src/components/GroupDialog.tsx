import { useEffect, useState, type FormEvent } from 'react';
import { Layers, X } from 'lucide-react';
import { Modal } from './Modal';

interface Props {
  open: boolean;
  mode: 'create' | 'rename';
  initialName?: string;
  onConfirm: (name: string) => Promise<boolean> | boolean;
  onClose: () => void;
}

const INPUT =
  'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[15px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-accent focus:ring-4 focus:ring-accent-ring sm:text-sm';

/** 添加 / 重命名图标分组弹窗 */
export function GroupDialog({ open, mode, initialName = '', onConfirm, onClose }: Props) {
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setError(null);
    setSaving(false);
  }, [open, initialName]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请输入分组名称');
      return;
    }
    if (saving) return;
    setSaving(true);
    setError(null);
    const ok = await onConfirm(trimmed);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Modal open={open} onClose={onClose} labelledBy="group-dialog-title">
      <form onSubmit={(e) => void submit(e)} className="relative">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭"
          className="absolute -right-1 -top-1 flex h-9 w-9 items-center justify-center rounded-full bg-slate-100/80 text-slate-500 transition hover:bg-slate-200/80 hover:text-slate-700 active:scale-90"
        >
          <X size={18} />
        </button>
        <div className="mb-5 flex items-center gap-3 pr-9">
          <span
            style={{ backgroundColor: 'var(--accent-soft, #eef4ff)' }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] text-accent"
          >
            <Layers size={20} strokeWidth={1.9} />
          </span>
          <div className="min-w-0">
            <h2 id="group-dialog-title" className="text-[19px] font-semibold tracking-tight text-slate-900">
              {mode === 'create' ? '添加分组' : '重命名分组'}
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
              {mode === 'create' ? '鼠标滚轮可在不同分组的图标之间切换' : '分组名称会显示在图标区底部的指示点旁'}
            </p>
          </div>
        </div>

        <label className="block text-[13px] font-medium text-slate-600">
          分组名称
          <input
            data-autofocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onFocus={(e) => e.currentTarget.select()}
            maxLength={20}
            placeholder="例如：工作、影音、NAS"
            className={INPUT}
          />
        </label>

        {error && (
          <p role="alert" className="mt-2 text-[13px] text-red-500">
            {error}
          </p>
        )}

        <div className="mt-5 flex items-center gap-2.5 border-t border-slate-100 pt-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-11 flex-1 rounded-xl bg-slate-100 px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-200/70 active:scale-[0.98] sm:h-10 sm:flex-none sm:bg-transparent sm:hover:bg-slate-100"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="h-11 flex-1 rounded-xl bg-accent px-5 text-sm font-medium text-white shadow-[0_8px_20px_-10px_var(--accent)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45 disabled:shadow-none sm:h-10 sm:flex-none"
          >
            {saving ? '保存中…' : mode === 'create' ? '添加分组' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
