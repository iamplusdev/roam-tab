/**
 * 热门站点种子：与 apps/web/src/lib/site-catalog.ts 的「热门」分类前 20 项保持一致。
 * 服务端首次启动的初始图标、前端热门分类共用这一份数据，避免 ID / 名称 / 品牌漂移。
 * 仅保存构建图标所需的最小字段；完整 desc/keywords 仍由前端网址导航目录维护。
 */

export interface HotSiteSeed {
  id: string;
  name: string;
  url: string;
  /** BuiltinIcon 的品牌键（CORE_BRANDS 或 site-brands） */
  brand: string;
}

export const HOT_SITE_SEEDS: HotSiteSeed[] = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/', brand: 'chatgpt' },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://chat.deepseek.com/', brand: 'deepseek' },
  { id: 'bilibili', name: '哔哩哔哩', url: 'https://www.bilibili.com/', brand: 'bilibili' },
  { id: 'douyin', name: '抖音', url: 'https://www.douyin.com/', brand: 'douyin' },
  { id: 'zhihu', name: '知乎', url: 'https://www.zhihu.com/', brand: 'zhihu' },
  { id: 'sinaweibo', name: '微博', url: 'https://weibo.com/', brand: 'sinaweibo' },
  { id: 'xiaohongshu', name: '小红书', url: 'https://www.xiaohongshu.com/', brand: 'xiaohongshu' },
  { id: 'wechat', name: '微信网页版', url: 'https://wx.qq.com/', brand: 'wechat' },
  { id: 'taobao', name: '淘宝', url: 'https://www.taobao.com/', brand: 'taobao' },
  { id: 'jd', name: '京东', url: 'https://www.jd.com/', brand: 'jd' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/', brand: 'github' },
  { id: 'google', name: 'Google', url: 'https://www.google.com/', brand: 'google' },
  { id: 'baidu', name: '百度', url: 'https://www.baidu.com/', brand: 'baidu' },
  { id: 'qqmail', name: 'QQ 邮箱', url: 'https://mail.qq.com/', brand: 'qqmail' },
  { id: 'baidupan', name: '百度网盘', url: 'https://pan.baidu.com/', brand: 'baidupan' },
  { id: 'googletranslate', name: 'Google 翻译', url: 'https://translate.google.com/', brand: 'googletranslate' },
  { id: 'csdn', name: 'CSDN', url: 'https://www.csdn.net/', brand: 'csdn' },
  { id: 'feishu', name: '飞书', url: 'https://www.feishu.cn/', brand: 'feishu' },
  { id: 'wps', name: 'WPS Office', url: 'https://www.wps.cn/', brand: 'wps' },
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/', brand: 'youtube' },
];
