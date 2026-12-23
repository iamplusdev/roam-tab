import { describe, it, expect } from 'vitest';
import { MAX_BOOKMARKS, parseBookmarkHtml } from './bookmarks';

describe('浏览器书签 HTML 解析', () => {
  it('解析 Chrome/Edge 导出的嵌套文件夹书签并保持顺序', () => {
    const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1700000000">书签栏</H3>
  <DL><p>
    <DT><A HREF="https://github.com/" ADD_DATE="1700000000" ICON="data:image/png;base64,AA">GitHub</A>
    <DT><H3>技术</H3>
    <DL><p>
      <DT><A HREF="https://developer.mozilla.org/zh-CN/">MDN &amp; Web 文档</A>
      <DT><A HREF="https://example.com/path?a=1&amp;b=2">Example</A>
    </DL><p>
  </DL><p>
</DL><p>`;
    const list = parseBookmarkHtml(html);
    expect(list).toEqual([
      { title: 'GitHub', url: 'https://github.com/' },
      { title: 'MDN & Web 文档', url: 'https://developer.mozilla.org/zh-CN/' },
      { title: 'Example', url: 'https://example.com/path?a=1&b=2' },
    ]);
  });

  it('忽略 javascript: / 文件 / 非 http(s) 链接与重复地址', () => {
    const html = `
      <A HREF="javascript:void(0)">书签小工具</A>
      <A HREF="file:///Users/me/doc.html">本地文件</A>
      <A HREF="chrome://settings">设置</A>
      <A HREF="https://example.com">示例</A>
      <A HREF="https://example.com/">重复</A>`;
    const list = parseBookmarkHtml(html);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('示例');
  });

  it('无标题时回退为地址，并支持单引号 / 无引号写法', () => {
    const html = `<A HREF='https://a.example/'>   </A><A HREF=https://b.example/>B</A>`;
    const list = parseBookmarkHtml(html);
    expect(list).toEqual([
      { title: 'https://a.example/', url: 'https://a.example/' },
      { title: 'B', url: 'https://b.example/' },
    ]);
  });

  it('标题中的标签与数字实体被清理解码，非法输入返回空数组', () => {
    expect(parseBookmarkHtml('<A HREF="https://example.com">Hello <B>World</B> &#x4E2D;&#25991;</A>')[0].title)
      .toBe('Hello World 中文');
    expect(parseBookmarkHtml('')).toEqual([]);
    expect(parseBookmarkHtml('<html><body>no links</body></html>')).toEqual([]);
    // @ts-expect-error 容忍运行时传入非字符串
    expect(parseBookmarkHtml(null)).toEqual([]);
  });

  it('超出上限时截断，保证导入规模可控', () => {
    const links = Array.from({ length: MAX_BOOKMARKS + 25 }, (_, i) => `<A HREF="https://site${i}.example/">S${i}</A>`).join('');
    const list = parseBookmarkHtml(links);
    expect(list).toHaveLength(MAX_BOOKMARKS);
    expect(list[list.length - 1].url).toBe(`https://site${MAX_BOOKMARKS - 1}.example/`);
  });
});
