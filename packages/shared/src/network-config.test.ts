import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NETWORK_ADDRESSES,
  DEFAULT_SETTINGS,
  classifyClientIp,
  configuredNetworkBase,
  containerAddress,
  containerUrls,
  firstConfiguredScope,
  hasNetworkConfig,
  mergeSettings,
  normalizeIpAddress,
  normalizeNetworkBase,
  sanitizeSettingsPatch,
} from './index';

describe('网络配置地址归一化', () => {
  it('按范围补全协议，裸 IPv6 自动加方括号', () => {
    expect(normalizeNetworkBase('192.168.1.10', 'lan')).toBe('http://192.168.1.10');
    expect(normalizeNetworkBase('nas.local:5666/', 'lan')).toBe('http://nas.local:5666');
    expect(normalizeNetworkBase('100.64.0.5', 'mesh')).toBe('http://100.64.0.5');
    expect(normalizeNetworkBase('240e:3b7::1', 'public6')).toBe('https://[240e:3b7::1]');
    expect(normalizeNetworkBase('[240e:3b7::1]:8443', 'public6')).toBe('https://[240e:3b7::1]:8443');
    expect(normalizeNetworkBase('v4.example.com', 'public4')).toBe('https://v4.example.com');
  });

  it('保留显式协议与路径，拒绝非法地址', () => {
    expect(normalizeNetworkBase('http://nas.example.com/nas', 'public4')).toBe('http://nas.example.com/nas');
    expect(normalizeNetworkBase('https://nas.example.com/', 'lan')).toBe('https://nas.example.com');
    expect(normalizeNetworkBase('javascript:alert(1)', 'lan')).toBeNull();
    expect(normalizeNetworkBase('not a url', 'lan')).toBeNull();
    expect(normalizeNetworkBase('   ', 'lan')).toBeNull();
  });
});

describe('用网络配置生成容器访问地址', () => {
  it('局域网/组网无端口时返回基础地址，有端口时追加且省略默认端口', () => {
    expect(containerAddress('192.168.1.10', 'lan')).toBe('http://192.168.1.10');
    expect(containerAddress('192.168.1.10', 'lan', 8080)).toBe('http://192.168.1.10:8080');
    expect(containerAddress('192.168.1.10', 'lan', 80)).toBe('http://192.168.1.10');
    expect(containerAddress('100.64.0.5', 'mesh', 8096)).toBe('http://100.64.0.5:8096');
  });

  it('外网V4/V6 走子域名反代：端口非必填，且不追加或替换容器端口', () => {
    expect(containerAddress('nas.example.com', 'public4', 443)).toBe('https://nas.example.com');
    expect(containerAddress('nas.example.com', 'public4', 8096)).toBe('https://nas.example.com');
    expect(containerAddress('https://nas.example.com:5666', 'public4', 8096)).toBe('https://nas.example.com:5666');
    expect(containerAddress('[240e:3b7::1]', 'public6', 8096)).toBe('https://[240e:3b7::1]');
    expect(containerAddress('[240e:3b7::1]:3001', 'public6', 8080)).toBe('https://[240e:3b7::1]:3001');
    expect(containerAddress('v6.example.com', 'public6')).toBe('https://v6.example.com');
  });

  it('基础地址已带端口时用容器端口替换，带路径的反代地址原样返回', () => {
    expect(containerAddress('192.168.1.10:5666', 'lan', 8080)).toBe('http://192.168.1.10:8080');
    expect(containerAddress('192.168.1.10:3001', 'lan', 80)).toBe('http://192.168.1.10');
    expect(containerAddress('https://nas.example.com:5666/app', 'public4', 8080)).toBe('https://nas.example.com:5666/app');
    expect(containerAddress('https://nas.example.com/app', 'public4', 8080)).toBe('https://nas.example.com/app');
    expect(containerAddress('192.168.1.10:5666', 'lan')).toBe('http://192.168.1.10:5666');
    expect(containerAddress('', 'lan', 8080)).toBe('');
    expect(containerAddress('bad url', 'lan', 8080)).toBe('');
  });

  it('containerUrls 外网使用子域名反代地址，局域网/组网才使用容器端口', () => {
    expect(
      containerUrls(
        {
          lan: '192.168.1.10:3001',
          mesh: '100.64.0.5',
          public4: 'v4.example.com',
          public6: 'v6.example.com',
        },
        8096,
      ),
    ).toEqual({
      public4: 'https://v4.example.com',
      public6: 'https://v6.example.com',
      lan: 'http://192.168.1.10:8096',
      mesh: 'http://100.64.0.5:8096',
    });
    expect(containerUrls({ public4: 'v4.example.com' }, 8096)).toEqual({
      public4: 'https://v4.example.com',
    });
  });
});

describe('网络配置读取与默认选择', () => {
  it('configuredNetworkBase 兼容未清洗的旧数据并忽略空值', () => {
    expect(configuredNetworkBase({ lan: '192.168.1.10' }, 'lan')).toBe('http://192.168.1.10');
    expect(configuredNetworkBase({ lan: '  ' }, 'lan')).toBe('');
    expect(configuredNetworkBase(undefined, 'lan')).toBe('');
    expect(configuredNetworkBase({ public4: 'v4.example.com' }, 'lan')).toBe('');
  });

  it('默认范围按 局域网 → 组网 → 外网V4 → 外网V6 选择', () => {
    expect(firstConfiguredScope({})).toBeNull();
    expect(hasNetworkConfig({})).toBe(false);
    expect(firstConfiguredScope({ public4: 'v4.example.com', lan: '192.168.1.10' })).toBe('lan');
    expect(firstConfiguredScope({ public4: 'v4.example.com', mesh: '100.64.0.5' })).toBe('mesh');
    expect(firstConfiguredScope({ public4: 'v4.example.com', public6: '240e::1' })).toBe('public4');
    expect(firstConfiguredScope({ public6: '240e::1' })).toBe('public6');
    expect(hasNetworkConfig({ lan: '192.168.1.10' })).toBe(true);
  });
});

describe('按客户端 IP 推断网络范围', () => {
  const network = {
    lan: 'http://192.168.2.11:3001',
    mesh: 'http://100.94.0.11',
    public4: 'https://fnos.example.com',
    public6: 'https://fn.example.com',
  };

  it('规范化 IPv4 / IPv6 与带端口、映射地址', () => {
    expect(normalizeIpAddress('::ffff:192.168.2.50')).toBe('192.168.2.50');
    expect(normalizeIpAddress('192.168.2.50:3001')).toBe('192.168.2.50');
    expect(normalizeIpAddress('[240e:3b7::2]')).toBe('240e:3b7:0:0:0:0:0:2');
    expect(normalizeIpAddress('fe80::1%eth0')).toBe('fe80:0:0:0:0:0:0:1');
    expect(normalizeIpAddress('not-an-ip')).toBeNull();
    expect(normalizeIpAddress('999.1.1.1')).toBeNull();
  });

  it('局域网同网段、组网、外网与回环', () => {
    expect(classifyClientIp('192.168.2.50', network)).toBe('lan');
    expect(classifyClientIp('::ffff:192.168.2.50', network)).toBe('lan');
    expect(classifyClientIp('192.168.3.50', network)).toBeNull();
    expect(classifyClientIp('10.0.0.8', network)).toBeNull();
    expect(classifyClientIp('100.94.0.20', network)).toBe('mesh');
    expect(classifyClientIp('100.94.0.20', {})).toBeNull();
    expect(classifyClientIp('8.8.8.8', network)).toBe('public4');
    expect(classifyClientIp('127.0.0.1', network)).toBeNull();
    expect(classifyClientIp('::1', network)).toBeNull();
  });

  it('IPv6 前缀匹配与链路本地', () => {
    expect(classifyClientIp('240e:3b7::2', network)).toBe('public6');
    expect(classifyClientIp('fe80::2', network)).toBe('lan');
    expect(classifyClientIp('fe80::2', {})).toBeNull();
    expect(classifyClientIp('fd00::2', { lan: 'http://[fd00::10]:3001' })).toBe('lan');
    expect(classifyClientIp('fd00:1::2', { lan: 'http://[fd00::10]:3001' })).toBeNull();
    expect(classifyClientIp('fd00::2', network)).toBeNull();
  });

  it('局域网为域名时不猜测私有地址', () => {
    expect(classifyClientIp('192.168.2.50', { lan: 'http://nas.local:3001' })).toBeNull();
    expect(classifyClientIp('10.1.2.3', { lan: 'http://10.0.0.11:3001' })).toBe('lan');
  });
});

describe('设置中的网络配置读写', () => {
  it('默认全部为空，局部补丁逐键合并且可清空', () => {
    expect(DEFAULT_SETTINGS.network).toEqual(DEFAULT_NETWORK_ADDRESSES);
    const saved = mergeSettings(DEFAULT_SETTINGS, {
      network: { lan: ' 192.168.1.10 ', public4: 'v4.example.com' },
    });
    expect(saved.network).toEqual({
      public4: 'v4.example.com',
      public6: '',
      lan: '192.168.1.10',
      mesh: '',
    });

    const partial = mergeSettings(saved, { network: { mesh: '100.64.0.5' } });
    expect(partial.network).toEqual({
      public4: 'v4.example.com',
      public6: '',
      lan: '192.168.1.10',
      mesh: '100.64.0.5',
    });

    const cleared = mergeSettings(partial, { network: { lan: '' } });
    expect(cleared.network.lan).toBe('');
    expect(cleared.network.mesh).toBe('100.64.0.5');
  });

  it('清洗非法值，不覆盖已有配置', () => {
    const cleaned = sanitizeSettingsPatch({
      network: { lan: '192.168.1.10', mesh: 123, public4: null } as unknown as Parameters<
        typeof sanitizeSettingsPatch
      >[0]['network'],
    });
    expect(cleaned.network).toEqual({ lan: '192.168.1.10' });
    expect(
      sanitizeSettingsPatch({ network: 'bad' } as unknown as Parameters<typeof sanitizeSettingsPatch>[0]).network,
    ).toBeUndefined();
  });
});
