import { describe, expect, it } from 'vitest';
import {
  detectNetworkScope,
  normalizeLinkUrl,
  normalizeNodeUrls,
  pickNodeAddress,
  resolveNodeAddresses,
  withPrimaryUrl,
} from './index';

describe('链接地址范围与规范化', () => {
  it('外网默认补 https，内网/组网默认补 http', () => {
    expect(normalizeLinkUrl('example.com', 'public')).toBe('https://example.com');
    expect(normalizeLinkUrl('example.com/nas', 'public')).toBe('https://example.com/nas');
    expect(normalizeLinkUrl('192.168.1.10:8096', 'lan')).toBe('http://192.168.1.10:8096');
    expect(normalizeLinkUrl('100.64.0.10:8096/ui', 'mesh')).toBe('http://100.64.0.10:8096/ui');
    expect(normalizeLinkUrl('nas.local:5000', 'lan')).toBe('http://nas.local:5000');
  });

  it('保留显式协议，拒绝非 http(s) 与无效地址', () => {
    expect(normalizeLinkUrl('http://192.168.1.10:8096', 'public')).toBe('http://192.168.1.10:8096');
    expect(normalizeLinkUrl('https://nas.example.com/', 'lan')).toBe('https://nas.example.com/');
    expect(normalizeLinkUrl('javascript:alert(1)', 'public')).toBeNull();
    expect(normalizeLinkUrl('ftp://example.com', 'public')).toBeNull();
    expect(normalizeLinkUrl('  ', 'public')).toBeNull();
    expect(normalizeLinkUrl('http://exa mple.com', 'public')).toBeNull();
    expect(normalizeLinkUrl('https://', 'public')).toBeNull();
  });

  it('根据主机名推断网络范围', () => {
    expect(detectNetworkScope('https://example.com')).toBe('public');
    expect(detectNetworkScope('192.168.1.10:8096')).toBe('lan');
    expect(detectNetworkScope('http://10.0.0.5')).toBe('lan');
    expect(detectNetworkScope('http://172.20.1.2:3000')).toBe('lan');
    expect(detectNetworkScope('nas.local')).toBe('lan');
    expect(detectNetworkScope('100.64.0.10:8096')).toBe('mesh');
    expect(detectNetworkScope('http://nas.tail1234.ts.net:8096')).toBe('mesh');
    expect(detectNetworkScope('http://8.8.8.8')).toBe('public');
    expect(detectNetworkScope('')).toBe('public');
  });

  it('多范围地址清洗：按范围补全协议并丢弃空值/非法值', () => {
    expect(normalizeNodeUrls({ public: 'nas.example.com', lan: '192.168.1.10:8096', mesh: '  ' })).toEqual({
      public: 'https://nas.example.com',
      lan: 'http://192.168.1.10:8096',
    });
    expect(normalizeNodeUrls({ lan: 'javascript:alert(1)' })).toBeUndefined();
    expect(normalizeNodeUrls('bad')).toBeUndefined();
    expect(normalizeNodeUrls(null)).toBeUndefined();
  });

  it('主地址写入对应范围，解析时按外网→局域网→组网排序', () => {
    const urls = withPrimaryUrl({ mesh: 'http://100.64.0.10:8096' }, 'http://192.168.1.20:8096', 'lan');
    expect(urls).toEqual({ lan: 'http://192.168.1.20:8096', mesh: 'http://100.64.0.10:8096' });
    expect(withPrimaryUrl(undefined, undefined, undefined)).toBeUndefined();

    expect(resolveNodeAddresses({ url: 'https://example.com', network: 'public', urls })).toEqual([
      { scope: 'public', url: 'https://example.com' },
      { scope: 'lan', url: 'http://192.168.1.20:8096' },
      { scope: 'mesh', url: 'http://100.64.0.10:8096' },
    ]);
    // 旧数据无 urls 时按主机名推断所属范围
    expect(resolveNodeAddresses({ url: 'http://192.168.1.30:8080' })).toEqual([
      { scope: 'lan', url: 'http://192.168.1.30:8080' },
    ]);
    // 主地址与同范围项冲突时以主地址为准
    expect(
      resolveNodeAddresses({ url: 'http://192.168.1.99', network: 'lan', urls: { lan: 'http://192.168.1.1' } }),
    ).toEqual([{ scope: 'lan', url: 'http://192.168.1.99' }]);
  });

  it('按当前网络环境挑选地址：优先当前网络，兜底顺序为局域网→外网→组网', () => {
    const node = {
      url: 'https://nas.example.com',
      network: 'public' as const,
      urls: {
        public: 'https://nas.example.com',
        lan: 'http://192.168.1.10:8096',
        mesh: 'http://100.64.0.10:8096',
      },
    };
    expect(pickNodeAddress(node, 'lan')).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    expect(pickNodeAddress(node, 'public')).toEqual({ scope: 'public', url: 'https://nas.example.com' });
    expect(pickNodeAddress(node, 'mesh')).toEqual({ scope: 'mesh', url: 'http://100.64.0.10:8096' });
    // 未提供环境 / 离线时：局域网优先，其次外网，最后组网
    expect(pickNodeAddress(node)).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    expect(pickNodeAddress(node, 'offline')).toEqual({ scope: 'lan', url: 'http://192.168.1.10:8096' });
    // 当前环境未配置时按优先级兜底
    expect(pickNodeAddress({ url: 'https://nas.example.com', network: 'public', urls: { public: 'https://nas.example.com', mesh: 'http://100.64.0.10:8096' } }, 'lan')).toEqual({
      scope: 'public',
      url: 'https://nas.example.com',
    });
    // 只有组网地址时也能选中组网
    expect(pickNodeAddress({ url: 'http://100.64.0.10:8096', network: 'mesh' }, 'lan')).toEqual({
      scope: 'mesh',
      url: 'http://100.64.0.10:8096',
    });
    // 没有任何地址返回 null
    expect(pickNodeAddress({ url: '' })).toBeNull();
  });
});
