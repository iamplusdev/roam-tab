import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';

const DISMISS_KEY = 'roamtab:onboarding-dismissed';

const chipBtn =
  'rounded-lg border border-white/40 bg-white/15 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/25 active:scale-95';

/**
 * 首次使用引导：轻量非模态卡片，不遮挡图标网格。
 * 每个浏览器只在未关闭前展示一次，关闭状态保存在 localStorage。
 */
export function OnboardingCard() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(DISMISS_KEY) !== '1');
    } catch {
      setVisible(false);
    }
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // 隐私模式下忽略
    }
  };

  const startAdd = () => {
    dismiss();
    document.querySelector<HTMLButtonElement>('[data-add-tile]')?.click();
  };

  const openSettings = (section: string) => {
    dismiss();
    window.dispatchEvent(new CustomEvent('roamtab:open-settings', { detail: { section } }));
  };

  return (
    <section
      aria-label="新手引导"
      className="mt-5 flex w-full max-w-[720px] items-start justify-between gap-3 rounded-2xl border border-white/35 bg-white/15 px-4 py-3 text-white shadow-lg backdrop-blur-xl"
    >
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <Sparkles size={15} />
          欢迎使用 RoamTab
        </p>
        <p className="mt-1 text-xs leading-relaxed text-white/80">
          三步开始：新建图标、从浏览器书签批量导入，或按喜好调整外观与壁纸；所有数据都保存在你自己的服务器上。
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button type="button" onClick={startAdd} className={chipBtn}>
            新建图标
          </button>
          <button type="button" onClick={() => openSettings('backup')} className={chipBtn}>
            导入浏览器书签
          </button>
          <button type="button" onClick={() => openSettings('appearance')} className={chipBtn}>
            自定义外观
          </button>
          <button type="button" onClick={dismiss} className="rounded-lg px-2 py-1 text-xs text-white/75 transition hover:bg-white/15 hover:text-white">
            暂不需要
          </button>
        </div>
      </div>
      <button
        type="button"
        aria-label="关闭新手引导"
        onClick={dismiss}
        className="shrink-0 rounded-lg p-1 text-white/75 transition hover:bg-white/20 hover:text-white"
      >
        <X size={15} />
      </button>
    </section>
  );
}
