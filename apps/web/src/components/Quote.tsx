import { useEffect, useState } from 'react';

interface QuoteData {
  text: string;
  from: string;
}

const FALLBACK: QuoteData[] = [
  { text: '路漫漫其修远兮，吾将上下而求索。', from: '屈原' },
  { text: '山重水复疑无路，柳暗花明又一村。', from: '陆游' },
  { text: '千里之行，始于足下。', from: '老子' },
  { text: '知之为知之，不知为不知，是知也。', from: '孔子' },
  { text: '长风破浪会有时，直挂云帆济沧海。', from: '李白' },
];

let cached: QuoteData | null = null;

/** 底部一言：优先请求一言接口，失败或超时回退内置句子（不阻塞页面） */
export function Quote() {
  const [quote, setQuote] = useState<QuoteData | null>(cached);

  useEffect(() => {
    if (cached) return;
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4000);
    const useFallback = () => {
      if (cancelled) return;
      const q = FALLBACK[Math.floor(Math.random() * FALLBACK.length)];
      cached = q;
      setQuote(q);
    };
    fetch('https://v1.hitokoto.cn/?encode=json&charset=utf-8', { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('bad'))))
      .then((data: { hitokoto?: string; from?: string }) => {
        if (cancelled) return;
        if (typeof data?.hitokoto !== 'string' || !data.hitokoto) throw new Error('empty');
        cached = { text: data.hitokoto, from: typeof data.from === 'string' ? data.from : '' };
        setQuote(cached);
      })
      .catch(useFallback)
      .finally(() => window.clearTimeout(timer));
    return () => {
      cancelled = true;
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, []);

  if (!quote) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-10 mx-auto max-w-[760px] px-4 text-center sm:bottom-10 sm:px-8">
      <span className="text-[11.5px] font-light leading-relaxed tracking-wide text-white [text-shadow:0_1px_3px_rgba(8,30,55,0.7),0_2px_12px_rgba(8,30,55,0.55)] sm:text-[12.5px]">
        「 {quote.text} 」
        {quote.from ? <span className="ml-1 text-white/75">—— {quote.from}</span> : null}
      </span>
    </div>
  );
}
