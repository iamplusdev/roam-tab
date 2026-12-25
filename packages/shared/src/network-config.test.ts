import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NETWORK_ADDRESSES,
  DEFAULT_SETTINGS,
  configuredNetworkBase,
  containerAddress,
  firstConfiguredScope,
  hasNetworkConfig,
  mergeSettings,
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
  it('无端口时返回基础地址，有端口时追加且省略默认端口', () => {
    expect(containerAddress('192.168.1.10', 'lan')).toBe('http://192.168.1.10');
    expect(containerAddress('192.168.1.10', 'lan', 8080)).toBe('http://192.168.1.10:8080');
    expect(containerAddress('192.168.1.10', 'lan', 80)).toBe('http://192.168.1.10');
    expect(containerAddress('nas.example.com', 'public4', 443)).toBe('https://nas.example.com');
    expect(containerAddress('nas.example.com', 'public4', 8096)).toBe('https://nas.example.com:8096');
  });

  it('基础地址已带端口或路径时原样返回，等待手动补充', () => {
    expect(containerAddress('192.168.1.10:5666', 'lan', 8080)).toBe('http://192.168.1.10:5666');
    expect(containerAddress('https://nas.example.com/app', 'public4', 8080)).toBe('https://nas.example.com/app');
    expect(containerAddress('', 'lan', 8080)).toBe('');
    expect(containerAddress('bad url', 'lan', 8080)).toBe('');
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
