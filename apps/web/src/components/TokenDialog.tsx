import { useEffect, useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { AUTH_REQUIRED_EVENT, setApiToken } from '../lib/api';

/** 服务端启用 ROAMTAB_API_TOKEN 后，首次 401 时引导用户输入设备令牌 */
export function TokenDialog() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const onRequired = () => { setOpen(true); setError(''); };
    window.addEventListener(AUTH_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onRequired);
  }, []);

  if (!open) return null;

  const submit = () => {
    if (!value.trim()) { setError('请输入访问令牌'); return; }
    setApiToken(value);
    window.location.reload();
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 px-4 backdrop-blur-md">
      <div className="w-full max-w-[360px] rounded-3xl border border-white/50 bg-white/85 p-6 text-slate-800 shadow-2xl dark:border-white/10 dark:bg-slate-900/90 dark:text-slate-100">
        <div className="mb-4 flex items-start justify-between">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-500/12 text-blue-600 dark:text-blue-300">
            <KeyRound size={19} strokeWidth={1.9} />
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
        <h2 className="text-base font-semibold">需要访问令牌</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
          该服务已启用 <code className="rounded bg-black/5 px-1 dark:bg-white/10">ROAMTAB_API_TOKEN</code>，请输入部署时设置的令牌。令牌仅保存在当前设备浏览器中。
        </p>
        <input
          autoFocus
          type="password"
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
          placeholder="访问令牌"
          className="mt-4 w-full rounded-xl border border-slate-200 bg-white/80 px-3 py-2.5 text-sm outline-none transition focus:border-blue-400 dark:border-white/15 dark:bg-white/5 dark:focus:border-blue-400"
        />
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
        <button
          type="button"
          onClick={submit}
          className="mt-4 w-full rounded-xl bg-blue-600 py-2.5 text-sm font-medium text-white transition hover:bg-blue-500 active:scale-[0.98]"
        >
          保存并重新加载
        </button>
      </div>
    </div>
  );
}
