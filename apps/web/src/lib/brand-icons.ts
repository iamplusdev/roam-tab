/**
 * 网址导航站点的品牌图标定义：优先使用 brand-svg.ts 固化的官方品牌 SVG（品牌色底 + 白色图形），
 * 其余使用 simple-icons 矢量路径或品牌色首字/短标兜底，保证离线环境也能清晰显示。
 */
import { BRAND_SVG } from './brand-svg';
import youtubeSvg from 'simple-icons/icons/youtube.svg?raw';
import vivaldiSvg from 'simple-icons/icons/vivaldi.svg?raw';
import googleSvg from 'simple-icons/icons/google.svg?raw';
import xSvg from 'simple-icons/icons/x.svg?raw';
import ignSvg from 'simple-icons/icons/ign.svg?raw';
import uberSvg from 'simple-icons/icons/uber.svg?raw';
import zoomSvg from 'simple-icons/icons/zoom.svg?raw';
import audibleSvg from 'simple-icons/icons/audible.svg?raw';
import imdbSvg from 'simple-icons/icons/imdb.svg?raw';
import appstoreSvg from 'simple-icons/icons/appstore.svg?raw';
import goodreadsSvg from 'simple-icons/icons/goodreads.svg?raw';

export interface SiteBrandSpec {
  /** CSS 背景（支持线性渐变） */
  bg: string;
  fg: string;
  /** 24×24 品牌矢量路径 */
  path?: string;
  /** 固化的官方品牌 SVG（支持多色/多路径） */
  svg?: { vb: string; body: string; color?: boolean };
  /** 无矢量路径时的单字/短标 */
  text?: string;
  glyphScale?: number;
}

const pathOf = (svg: string) => /<path[^>]*\bd="([^"]+)"/.exec(svg)?.[1] ?? '';

/** 矢量图标：品牌色底 + 官方图形 */
const v = (bg: string, fg: string, svg: string): SiteBrandSpec => ({
  bg,
  fg,
  path: pathOf(svg),
});

/** 固化的官方品牌 SVG：品牌色底 + 白色单色图形 */
const s = (bg: string, fg: string, key: string): SiteBrandSpec => ({
  bg,
  fg,
  svg: BRAND_SVG[key],
});

/** 多色官方图标：保留原色 */
const c = (bg: string, key: string): SiteBrandSpec => ({
  bg,
  fg: '#ffffff',
  svg: BRAND_SVG[key],
});

/** 没有矢量图标的品牌：品牌色底 + 单字/短标 */
const t = (bg: string, fg: string, text: string, glyphScale = 0.44): SiteBrandSpec => ({
  bg,
  fg,
  text,
  glyphScale,
});

export const SITE_BRANDS: Record<string, SiteBrandSpec> = {
  // 浏览器
  googlechrome: c('#ffffff', 'googlechrome'),
  edge: c('#ffffff', 'edge'),
  firefoxbrowser: s('#ff7139', '#ffffff', 'firefoxbrowser'),
  safari: s('linear-gradient(160deg, #5ac8fa, #147efb)', '#ffffff', 'safari'),
  arc: s('linear-gradient(145deg, #ff5a7a, #ff8a4c)', '#ffffff', 'arc'),
  brave: s('#fb542b', '#ffffff', 'brave'),
  vivaldi: v('#ef3939', '#ffffff', vivaldiSvg),
  quark: s('linear-gradient(145deg, #4f8dff, #1d5fe0)', '#ffffff', 'quark'),
  qqbrowser: t('linear-gradient(145deg, #3b9dff, #1466e8)', '#ffffff', 'Q', 0.5),

  // AI
  chatgpt: s('#111111', '#ffffff', 'chatgpt'),
  claude: s('#d97757', '#ffffff', 'claude'),
  googlegemini: s('linear-gradient(145deg, #4285f4, #9b72cb)', '#ffffff', 'googlegemini'),
  deepseek: s('#4d6bfe', '#ffffff', 'deepseek'),
  doubao: s('linear-gradient(145deg, #4f7cff, #7c5cff)', '#ffffff', 'doubao'),
  kimi: s('#111827', '#ffffff', 'kimi'),
  qwen: s('#615ced', '#ffffff', 'qwen'),
  yuanbao: s('linear-gradient(145deg, #2b8cff, #1d5fe0)', '#ffffff', 'yuanbao'),
  perplexity: s('#20808d', '#ffffff', 'perplexity'),
  huggingface: s('#ffd21e', '#1f2937', 'huggingface'),

  // 搜索 / 应用
  google: v('#ffffff', '#4285f4', googleSvg),
  bing: s('linear-gradient(145deg, #0f9bd7, #0b6fc2)', '#ffffff', 'bing'),
  baidu: c('#ffffff', 'baidu'),
  sogou: s('#ff5b00', '#ffffff', 'sogou'),
  duckduckgo: s('#de5833', '#ffffff', 'duckduckgo'),
  googletranslate: c('#ffffff', 'googletranslate'),
  qqmail: s('#12b7f5', '#ffffff', 'qqmail'),
  baidupan: s('linear-gradient(145deg, #2c9dff, #0b6fe8)', '#ffffff', 'baidupan'),
  itab: t('linear-gradient(145deg, #ffb020, #ff7a00)', '#ffffff', 'i', 0.52),
  tencentdocs: t('linear-gradient(145deg, #3b9dff, #1766e8)', '#ffffff', '档'),
  yuque: t('#00b96b', '#ffffff', '语'),
  baike: t('#2b6de0', '#ffffff', '百'),
  weather: t('linear-gradient(145deg, #4facfe, #1c7df0)', '#ffffff', '天'),

  // 新闻 / 阅读
  sinanews: t('#e6162d', '#ffffff', '新'),
  tencentnews: t('linear-gradient(145deg, #2b9bff, #0b6fe8)', '#ffffff', '腾'),
  neteasenews: t('#d92929', '#ffffff', '易'),
  toutiao: s('#f04142', '#ffffff', 'toutiao'),
  thepaper: t('linear-gradient(145deg, #2575fc, #0b4fd0)', '#ffffff', '澎'),
  kr36: t('#2b6de0', '#ffffff', '36', 0.36),
  ithome: t('#d71a1a', '#ffffff', 'IT', 0.36),
  sspai: t('#d71a18', '#ffffff', '少'),
  weread: s('#1f7bf2', '#ffffff', 'weread'),
  qidian: s('#c62f2f', '#ffffff', 'qidian'),
  jjwxc: t('#2e8b57', '#ffffff', '晋'),
  fanqie: s('#ff5a3c', '#ffffff', 'fanqie'),
  jianshu: t('#ea6f5a', '#ffffff', '简'),

  // 影音（部分依赖 core 的图标）
  youtube: v('#ff0000', '#ffffff', youtubeSvg),
  netflix: s('#141414', '#e50914', 'netflix'),
  spotify: s('#1db954', '#0f172a', 'spotify'),
  neteasecloudmusic: s('#c20c0c', '#ffffff', 'neteasecloudmusic'),
  bilibili: s('#00a1d6', '#ffffff', 'bilibili'),
  iqiyi: s('#00be06', '#ffffff', 'iqiyi'),
  tencentvideo: t('linear-gradient(145deg, #ff8a3d, #2b7fff)', '#ffffff', '视'),
  youku: s('linear-gradient(145deg, #ff3d7f, #3b82f6)', '#ffffff', 'youku'),
  mgtv: t('linear-gradient(145deg, #ff9a2e, #ff6d00)', '#ffffff', '芒'),
  douyin: c('#161823', 'douyin'),
  kuaishou: s('#ff4906', '#ffffff', 'kuaishou'),
  ximalaya: t('linear-gradient(145deg, #ff7a45, #ff4d29)', '#ffffff', '喜'),
  qqmusic: s('#31c27c', '#ffffff', 'qqmusic'),
  twitch: s('#9146ff', '#ffffff', 'twitch'),
  soundcloud: s('#ff5500', '#ffffff', 'soundcloud'),
  audible: v('#f8991c', '#ffffff', audibleSvg),

  // 科技 / 开发
  zhihu: s('#056de8', '#ffffff', 'zhihu'),
  gitlab: s('#fc6d26', '#ffffff', 'gitlab'),
  gitee: s('#c71d23', '#ffffff', 'gitee'),
  juejin: s('#1e80ff', '#ffffff', 'juejin'),
  stackoverflow: s('#f58025', '#ffffff', 'stackoverflow'),
  v2ex: s('#1f2937', '#ffffff', 'v2ex'),
  infoq: s('#0f6fff', '#ffffff', 'infoq'),
  cnblogs: t('#2b8a3e', '#ffffff', '博'),
  docker: s('#2496ed', '#ffffff', 'docker'),
  alibabacloud: s('#ff6a00', '#ffffff', 'alibabacloud'),

  // 图片 / 设计
  unsplash: s('#000000', '#ffffff', 'unsplash'),
  pexels: s('#05a081', '#ffffff', 'pexels'),
  pixabay: s('#2ec66d', '#ffffff', 'pixabay'),
  huaban: t('#ed4040', '#ffffff', '花'),
  zcool: s('#222222', '#ffd100', 'zcool'),
  behance: s('#1769ff', '#ffffff', 'behance'),
  dribbble: s('#ea4c89', '#ffffff', 'dribbble'),
  pinterest: s('#e60023', '#ffffff', 'pinterest'),
  pixiv: s('#0096fa', '#ffffff', 'pixiv'),

  // 效率 / 学习
  notion: s('#ffffff', '#111827', 'notion'),
  trello: s('#0079bf', '#ffffff', 'trello'),
  dida365: s('#3b82f6', '#ffffff', 'dida365'),
  evernote: s('#00a82d', '#ffffff', 'evernote'),
  alipan: t('linear-gradient(145deg, #6c8cff, #4361ee)', '#ffffff', '盘'),
  googledrive: s('#1fa463', '#ffffff', 'googledrive'),
  deepl: s('#0f2b46', '#ffffff', 'deepl'),
  tencentmeeting: s('linear-gradient(145deg, #3b9dff, #1766e8)', '#ffffff', 'tencentmeeting'),
  kdocs: t('#2b6de0', '#ffffff', 'K', 0.48),
  canva: s('linear-gradient(145deg, #00c4cc, #7d2ae8)', '#ffffff', 'canva'),
  icourse163: t('#1aa06d', '#ffffff', '课'),
  imooc: t('#1ec76a', '#ffffff', '慕'),
  open163: s('#d9271e', '#ffffff', 'open163'),
  runoob: t('#4caf50', '#ffffff', '菜'),
  w3school: s('#04aa6d', '#ffffff', 'w3school'),
  mdn: s('#1b1b1b', '#ffffff', 'mdn'),
  cnki: t('#1f5fbf', '#ffffff', '知'),
  coursera: s('#0056d2', '#ffffff', 'coursera'),
  duolingo: s('#58cc02', '#ffffff', 'duolingo'),
  khanacademy: s('#14bf96', '#ffffff', 'khanacademy'),
  medium: s('#000000', '#ffffff', 'medium'),
  wikipedia: s('#ffffff', '#111827', 'wikipedia'),

  // 游戏
  steam: s('linear-gradient(145deg, #1b2838, #171a21)', '#ffffff', 'steam'),
  epicgames: s('#313131', '#ffffff', 'epicgames'),
  playstation: s('#003791', '#ffffff', 'playstation'),
  xbox: s('#107c10', '#ffffff', 'xbox'),
  nintendo: s('#e60012', '#ffffff', 'nintendo'),
  mihoyo: s('#1f6feb', '#ffffff', 'mihoyo'),
  taptap: s('#00c8c8', '#ffffff', 'taptap'),
  gamersky: t('#1e6fff', '#ffffff', '游'),
  threedm: t('#d71920', '#ffffff', '3DM', 0.3),
  ign: v('#bf1313', '#ffffff', ignSvg),

  // 购物 / 生活
  taobao: s('#ff5000', '#ffffff', 'taobao'),
  tmall: s('#e60012', '#ffffff', 'tmall'),
  jd: t('#e1251b', '#ffffff', '京'),
  pinduoduo: s('#e02e24', '#ffffff', 'pinduoduo'),
  alibaba1688: s('#ff6a00', '#ffffff', 'alibaba1688'),
  smzdm: s('#e4393c', '#ffffff', 'smzdm'),
  vip: s('#f10180', '#ffffff', 'vip'),
  dewu: s('#00c2c7', '#ffffff', 'dewu'),
  xianyu: s('#ffe60f', '#1f2937', 'xianyu'),
  meituan: s('#ffd100', '#1f2937', 'meituan'),
  dianping: s('#ff6600', '#ffffff', 'dianping'),

  // 社交
  wechat: s('#07c160', '#ffffff', 'wechat'),
  qq: s('#12b7f5', '#ffffff', 'qq'),
  sinaweibo: s('#e6162d', '#ffffff', 'sinaweibo'),
  xiaohongshu: s('#ff2442', '#ffffff', 'xiaohongshu'),
  douban: s('#007722', '#ffffff', 'douban'),
  doubanread: s('#2e963d', '#ffffff', 'doubanread'),
  telegram: s('#26a5e4', '#ffffff', 'telegram'),
  discord: s('#5865f2', '#ffffff', 'discord'),
  x: v('#000000', '#ffffff', xSvg),
  instagram: s('linear-gradient(45deg, #f58529, #dd2a7b 55%, #8134af)', '#ffffff', 'instagram'),
  reddit: s('#ff4500', '#ffffff', 'reddit'),
  whatsapp: s('#25d366', '#ffffff', 'whatsapp'),
  linkedin: s('#0a66c2', '#ffffff', 'linkedin'),
  tieba: s('#3385ff', '#ffffff', 'tieba'),

  // 出行
  amap: t('linear-gradient(145deg, #22b8ff, #0b74ff)', '#ffffff', '高'),
  baidumap: s('#2b7cff', '#ffffff', 'baidumap'),
  rail12306: s('linear-gradient(145deg, #3b82f6, #1d4ed8)', '#ffffff', 'rail12306'),
  ctrip: s('#2577e3', '#ffffff', 'ctrip'),
  qunar: s('#00b7c3', '#ffffff', 'qunar'),
  fliggy: t('#ff7a00', '#ffffff', '飞'),
  didi: s('#ff6a00', '#ffffff', 'didi'),
  googlemaps: c('#ffffff', 'googlemaps'),
  booking: s('#003580', '#ffffff', 'booking'),
  airbnb: s('#ff5a5f', '#ffffff', 'airbnb'),
  uber: v('#000000', '#ffffff', uberSvg),

  // 金融
  alipay: s('#1677ff', '#ffffff', 'alipay'),
  wechatpay: t('#07c160', '#ffffff', '付'),
  unionpay: s('linear-gradient(145deg, #e60012, #2f6bff 58%, #00a870)', '#ffffff', 'unionpay'),
  tonghuashun: s('#e60012', '#ffffff', 'tonghuashun'),
  eastmoney: t('#f26b1d', '#ffffff', '东'),
  xueqiu: t('#2b6de0', '#ffffff', '雪'),
  caixin: t('#0e4d92', '#ffffff', '财'),
  paypal: s('#0070e0', '#ffffff', 'paypal'),
  stripe: s('#635bff', '#ffffff', 'stripe'),
  tradingview: s('#2962ff', '#ffffff', 'tradingview'),

  // 其他
  imdb: v('#f5c518', '#1f2937', imdbSvg),
  appstore: v('linear-gradient(160deg, #2ea7ff, #0b74ff)', '#ffffff', appstoreSvg),
  goodreads: v('#6b4b2a', '#ffffff', goodreadsSvg),
  letterboxd: s('#202830', '#00e054', 'letterboxd'),
  zoom: v('#2d8cff', '#ffffff', zoomSvg),
  obsidian: s('#5b3fd9', '#ffffff', 'obsidian'),
  todoist: s('#e44332', '#ffffff', 'todoist'),

  // 核心高频品牌（原 CORE_BRANDS 文字占位升级为官方 SVG）
  csdn: s('#FC5531', '#ffffff', 'csdn'),
  feishu: s('linear-gradient(145deg, #4c8dff, #2e63f0)', '#ffffff', 'feishu'),
  wps: s('linear-gradient(145deg, #3b8cff, #1e5fe0)', '#ffffff', 'wps'),
};
