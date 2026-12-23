import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettings, normalizeLegacySettingsPatch, sanitizeSettingsPatch } from './index';

describe('图标分组设置', () => {
  it('默认设置包含主页分组', () => {
    expect(DEFAULT_SETTINGS.groups.length).toBe(1);
    expect(DEFAULT_SETTINGS.groups[0].id).toBe('default');
    expect(DEFAULT_SETTINGS.groups[0].name).toBe('主页');
  });

  it('老库的「默认分组」升级后显示为「主页」', () => {
    const patch = normalizeLegacySettingsPatch({
      groups: [
        { id: 'default', name: '默认分组' },
        { id: 'work', name: '工作' },
      ],
    });
    const next = mergeSettings(DEFAULT_SETTINGS, patch);
    expect(next.groups.map((g) => g.name)).toEqual(['主页', '工作']);
  });

  it('groups 补丁整体替换现有分组', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, {
      groups: [
        { id: 'default', name: '常用' },
        { id: 'work', name: '工作' },
      ],
    });
    expect(next.groups.map((g) => g.name)).toEqual(['常用', '工作']);
  });

  it('清洗非法与重复分组，空数组不覆盖现有设置', () => {
    const cleaned = sanitizeSettingsPatch({
      groups: [
        { id: 'a', name: ' A ' },
        { id: 'a', name: '重复' },
        { id: '', name: '无 id' },
        { id: 'b', name: '   ' },
      ],
    });
    expect(cleaned.groups).toEqual([{ id: 'a', name: 'A' }]);

    const kept = mergeSettings(DEFAULT_SETTINGS, { groups: [] });
    expect(kept.groups).toEqual(DEFAULT_SETTINGS.groups);
  });

  it('showGroupSwitcher 默认开启且可关闭', () => {
    expect(DEFAULT_SETTINGS.showGroupSwitcher).toBe(true);
    expect(mergeSettings(DEFAULT_SETTINGS, { showGroupSwitcher: false }).showGroupSwitcher).toBe(false);
    const cleaned = sanitizeSettingsPatch({ showGroupSwitcher: 'yes' } as unknown as Parameters<
      typeof sanitizeSettingsPatch
    >[0]);
    expect(cleaned.showGroupSwitcher).toBeUndefined();
  });
});
