import { describe, expect, it } from 'vitest';
import {
  ADDRESS_PRIORITY,
  NETWORK_ENV_PRIORITY,
  detectNetworkEnv,
  detectNetworkScope,
  normalizeLinkUrl,
  normalizeNetworkScope,
  normalizeNodeUrls,
  pickNodeAddress,
  resolveNodeAddresses,
  withPrimaryUrl,
  type NetworkScope,
  type NodeUrls,
} from './index';

/** 旧版数据可能携带已废弃的 'public' 范围 / urls 键，这里用于测试兼容读取 */
const legacyScope = 'public' as unknown as NetworkScope;
const legacyUrls = (urls: Record<string, string>) => urls as unknown as NodeUrls;

describe('链接地址范围与规范化', () => {
  it('外网V4/外网V6默认补 https，内网/组网默认补 http', () => {
    expect(normalizeLinkUrl('example.com', 'public4')).toBe('https://example.com');
    expect(normalizeLinkUrl('example.com/nas', 'public4')).toBe('https://example.com/nas');
    expect(normalizeLinkUrl('v6.example.com', 'public6')).toBe('https://v6.example.com');
    expect(normalizeLinkUrl('[240e:3b7::1]:8096', 'public6')).toBe('https://[240e:3b7::1]:8096');
    expect(normalizeLinkUrl('example.com', 'public')).toBe('https://example.com');
    expect(normalizeLinkUrl('192.168.1.10:8096', 'lan')).toBe('http://192.168.1.10:8096');
    expect(normalizeLinkUrl('100.64.0.10:8096/ui', 'mesh')).toBe('http://100.64.0.10:8096/ui');
    expect(normalizeLinkUrl('nas.local:5000', 'lan')).toBe('http://nas.local:5000');
  });

  it('保留显式协议，拒绝非 http(s) 与无效地址', () => {
    expect(normalizeLinkUrl('http://192.168.1.10:8096', 'public4')).toBe('http://192.168.1.10:8096');
    expect(normalizeLinkUrl('http://[240e:3b7::1]:8080', 'public6')).toBe('http://[240e:3b7::1]:8080');
    expect(normalizeLinkUrl('https://nas.example.com/', 'lan')).toBe('https://nas.example.com/');
    expect(normalizeLinkUrl('javascript:alert(1)', 'public4')).toBeNull();
    expect(normalizeLinkUrl('ftp://example.com', 'public4')).toBeNull();
    expect(normalizeLinkUrl('  ', 'public4')).toBeNull();
    expect(normalizeLinkUrl('http://exa mple.com', 'public4')).toBeNull();
    expect(normalizeLinkUrl('https://', 'public4')).toBeNull();
  });

  it('根据主机名推断网络范围（区分外网V4与外网V6）', () => {
    expect(detectNetworkScope('https://example.com')).toBe('public4');
    expect(detectNetworkScope('192.168.1.10:8096')).toBe('lan');
    expect(detectNetworkScope('http://10.0.0.5')).toBe('lan');
    expect(detectNetworkScope('http://172.20.1.2:3000')).toBe('lan');
    expect(detectNetworkScope('nas.local')).toBe('lan');
    expect(detectNetworkScope('100.64.0.10:8096')).toBe('mesh');
    expect(detectNetworkScope('http://nas.tail1234.ts.net:8096')).toBe('mesh');
    expect(detectNetworkScope('http://8.8.8.8')).toBe('public4');
    expect(detectNetworkScope('')).toBe('public4');
    // IPv6：公网归外网V6，Tailscale / ULA / 链路本地仍分别归组网与局域网
    expect(detectNetworkScope('http://[240e:3b7:1234::1]:8096')).toBe('public6');
    expect(detectNetworkScope('https://[2001:db8::1]')).toBe('public6');
    expect(detectNetworkScope('http://[fd7a:115c:a1e0::10]:8096')).toBe('mesh');
    expect(detectNetworkScope('http://[fd12:3456::1]')).toBe('lan');
    expect(detectNetworkScope('http://[fe80::1]')).toBe('lan');
  });

  it('归一化网络范围：兼容旧版 public', () => {
    expect(normalizeNetworkScope('public4')).toBe('public4');
    expect(normalizeNetworkScope('public6')).toBe('public6');
    expect(normalizeNetworkScope('lan')).toBe('lan');
    expect(normalizeNetworkScope('mesh')).toBe('mesh');
    expect(normalizeNetworkScope('public')).toBe('public4');
    expect(normalizeNetworkScope('public', 'https://example.com')).toBe('public4');
    expect(normalizeNetworkScope('public', 'http://[240e:3b7::1]:8080')).toBe('public6');
    expect(normalizeNetworkScope('unknown')).toBeUndefined();
  });

  it('多范围地址清洗：按范围补全协议并丢弃空值/非法值，兼容旧 public 键', () => {
    expect(normalizeNodeUrls({ public: 'nas.example.com', lan: '192.168.1.10:8096', mesh: '  ' })).toEqual({
      public4: 'https://nas.example.com',
      lan: 'http://192.168.1.10:8096',
    });
    expect(normalizeNodeUrls({ public: 'http://[240e:3b7::1]:8080' })).toEqual({
      public6: 'http://[240e:3b7::1]:8080',
    });
    expect(
      normalizeNodeUrls({
        public4: 'v4.example.com',
        public6: '[240e:3b7::1]:8096',
        lan: '192.168.1.10:8096',
        mesh: '   ',
      }),
    ).toEqual({
      public4: 'https://v4.example.com',
      public6: 'https://[240e:3b7::1]:8096',
      lan: 'http://192.168.1.10:8096',
    });
    // 新键优先于旧 public 键
    expect(normalizeNodeUrls({ public: 'https://old.example.com', public4: 'https://new.example.com' })).toEqual({
      public4: 'https://new.example.com',
    });
    expect(normalizeNodeUrls({ lan: 'javascript:alert(1)' })).toBeUndefined();
    expect(normalizeNodeUrls('bad')).toBeUndefined();
    expect(normalizeNodeUrls(null)).toBeUndefined();
  });

  it('主地址写入对应范围，解析时按外网V4→外网V6→局域网→组网排序', () => {
    const urls = withPrimaryUrl({ mesh: 'http://100.64.0.10:8096' }, 'http://192.168.1.20:8096', 'lan');
    expect(urls).toEqual({ lan: 'http://192.168.1.20:8096', mesh: 'http://100.64.0.10:8096' });
    expect(withPrimaryUrl(undefined, undefined, undefined)).toBeUndefined();
    expect(withPrimaryUrl({ public4: 'https://v4.example.com' }, 'http://[240e:3b7::1]:8080', 'public6')).toEqual({
      public4: 'https://v4.example.com',
      public6: 'http://[240e:3b7::1]:8080',
    });
    expect(withPrimaryUrl(undefined, 'http://[240e:3b7::1]:8080', undefined)).toEqual({
      public6: 'http://[240e:3b7::1]:8080',
    });

    expect(
      resolveNodeAddresses({
        url: 'https://example.com',
        network: 'public4',
        urls: { public4: 'https://example.com', public6: 'https://v6.example.com', ...urls },
      }),
    ).toEqual([
      { scope: 'public4', url: 'https://example.com' },
      { scope: 'public6', url: 'https://v6.example.com' },
      { scope: 'lan', url: 'http://192.168.1.20:8096' },
      { scope: 'mesh', url: 'http://100.64.0.10:8096' },
    ]);
    // 旧数据无 urls 时按主机名推断所属范围（IPv6 归外网V6）
    expect(resolveNodeAddresses({ url: 'http://192.168.1.30:8080' })).toEqual([
      { scope: 'lan', url: 'http://192.168.1.30:8080' },
    ]);
    expect(resolveNodeAddresses({ url: 'http://[240e:3b7::1]:8080', network: legacyScope })).toEqual([
      { scope: 'public6', url: 'http://[240e:3b7::1]:8080' },
    ]);
    // 旧数据 urls.public 按地址类型兼容归类
    expect(
      resolveNodeAddresses({
        url: 'https://nas.example.com',
        network: legacyScope,
        urls: legacyUrls({ public: 'https://nas.example.com', lan: 'http://192.168.1.10:8096' }),
      }),
    ).toEqual([
      { scope: 'public4', url: 'https://nas.example.com' },
      { scope: 'lan', url: 'http://192.168.1.10:8096' },
    ]);
    // 主地址与同范围项冲突时以主地址为准
    expect(
      resolveNodeAddresses({ url: 'http://192.168.1.99', network: 'lan', urls: { lan: 'http://192.168.1.1' } }),
    ).toEqual([{ scope: 'lan', url: 'http://192.168.1.99' }]);
  });

  it('手动指定范围优先，兜底顺序为局域网→外网V4→外网V6→组网', () => {
    const node = {
      url: 'https://v4.example.com',
      network: 'public4' as const,
      urls: {
        public4: 'https://v4.example.com',
        public6: 'https://v6.example.com',
        lan: 'http://192.168.1.10:8096',
        mesh: 'http://100.64.0.10:8096',
      },
    };
    expect(pickNodeAddress(node, 'lan')).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    expect(pickNodeAddress(node, 'public4')).toEqual({ scope: 'public4', url: 'https://v4.example.com' });
    expect(pickNodeAddress(node, 'public6')).toEqual({ scope: 'public6', url: 'https://v6.example.com' });
    expect(pickNodeAddress(node, 'mesh')).toEqual({ scope: 'mesh', url: 'http://100.64.0.10:8096' });
    // 当前环境（自动检测 / 手动指定）优先于其它可达范围的更低延迟
    expect(
      pickNodeAddress(node, 'lan', { lan: 320, public4: 12, public6: 20, mesh: 40 }),
    ).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    // 当前环境已明确但该图标未配置对应地址时，回退到图标主地址，不因其它范围延迟更低而切到另一环境
    expect(
      pickNodeAddress(
        {
          url: 'https://v4.example.com',
          network: 'public4',
          urls: { public4: 'https://v4.example.com', public6: 'https://v6.example.com' },
        },
        'lan',
        { lan: 320, public4: 80, public6: 12 },
      ),
    ).toEqual({ scope: 'public4', url: 'https://v4.example.com' });
    // 未手动指定 / 离线时：局域网优先，其次外网V4、外网V6，最后组网
    expect(pickNodeAddress(node)).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    expect(pickNodeAddress(node, 'offline')).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    // 当前环境未配置时按优先级兜底
    expect(
      pickNodeAddress(
        {
          url: 'https://nas.example.com',
          network: 'public4',
          urls: { public4: 'https://nas.example.com', mesh: 'http://100.64.0.10:8096' },
        },
        'lan',
      ),
    ).toEqual({ scope: 'public4', url: 'https://nas.example.com' });
    expect(
      pickNodeAddress(
        {
          url: 'https://v6.example.com',
          network: 'public6',
          urls: { public6: 'https://v6.example.com', mesh: 'http://100.64.0.10:8096' },
        },
        'public4',
      ),
    ).toEqual({ scope: 'public6', url: 'https://v6.example.com' });
    // 只有组网地址时也能选中组网
    expect(pickNodeAddress({ url: 'http://100.64.0.10:8096', network: 'mesh' }, 'lan')).toEqual({
      scope: 'mesh',
      url: 'http://100.64.0.10:8096',
    });
    // 没有任何地址返回 null
    expect(pickNodeAddress({ url: '' })).toBeNull();
  });

  it('环境判定与地址选择共用同一份优先级（局域网→外网V4→外网V6→组网）', () => {
    expect(ADDRESS_PRIORITY).toEqual(['lan', 'public4', 'public6', 'mesh']);
    expect([...NETWORK_ENV_PRIORITY]).toEqual(ADDRESS_PRIORITY);
    expect(detectNetworkEnv({ public6: 20, mesh: 10, public4: 30 })).toBe('public4');
    expect(detectNetworkEnv({ mesh: 10, public6: 20 })).toBe('public6');
    expect(detectNetworkEnv({ mesh: 10 })).toBe('mesh');
    expect(detectNetworkEnv({ lan: 5, public4: 30 })).toBe('lan');
    expect(detectNetworkEnv({})).toBe('public4');
    expect(detectNetworkEnv(null, false)).toBe('offline');
  });

  it('可达范围按延迟最低选择，延迟相同按优先级兜底，且跳过不可达范围', () => {
    const node = {
      url: 'https://v4.example.com',
      network: 'public4' as const,
      urls: {
        public4: 'https://v4.example.com',
        public6: 'https://v6.example.com',
        lan: 'http://192.168.1.10:8096',
        mesh: 'http://100.64.0.10:8096',
      },
    };
    // 只有组网可达时：节点没有其它可达范围地址，才落到组网（不会因环境是 mesh 直接插队）
    expect(pickNodeAddress(node, null, { mesh: 12 })).toEqual({ scope: 'mesh', url: 'http://100.64.0.10:8096' });
    // 外网V4 与组网都可达时，按延迟最低选择组网
    expect(pickNodeAddress(node, null, { public4: 30, mesh: 8 })).toEqual({
      scope: 'mesh',
      url: 'http://100.64.0.10:8096',
    });
    // 局域网延迟高于外网V4 时，选择外网V4
    expect(pickNodeAddress(node, null, { lan: 40, public4: 10 })).toEqual({
      scope: 'public4',
      url: 'https://v4.example.com',
    });
    // 延迟最低的局域网优先
    expect(pickNodeAddress(node, null, { lan: 3, public4: 30, mesh: 8 })).toEqual({
      scope: 'lan',
      url: 'http://192.168.1.10:8096',
    });
    // 延迟相同按统一优先级兜底
    expect(pickNodeAddress(node, null, { lan: 12, public4: 12, mesh: 12 })).toEqual({
      scope: 'lan',
      url: 'http://192.168.1.10:8096',
    });
    // 没有任何可达范围时回退到统一优先级，保证离线仍可点击
    expect(pickNodeAddress(node, null, {})).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    // 手动指定优先于可达性
    expect(pickNodeAddress(node, 'mesh', { lan: 3, public4: 30 })).toEqual({
      scope: 'mesh',
      url: 'http://100.64.0.10:8096',
    });
  });
});
