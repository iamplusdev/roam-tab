import { afterEach, describe, expect, it, vi } from 'vitest';
import { WeatherService } from '../src/services/weather-service.js';
import { HttpError } from '../src/http-error.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WeatherService 反向地理编码', () => {
  it('定位坐标反查中文地名并按坐标缓存', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request) => ({
      ok: true,
      json: async () => ({
        locality: '临颍县',
        city: '漯河市',
        principalSubdivision: '河南省',
        countryName: '中华人民共和国',
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new WeatherService();

    const first = await service.reverseGeocode(33.8, 113.9);
    expect(first).toEqual({ name: '临颍县' });
    const second = await service.reverseGeocode(33.8, 113.9);
    expect(second).toEqual({ name: '临颍县' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('localityLanguage=zh-Hans');
  });

  it('上游不可用时返回空地名，不阻塞定位', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const service = new WeatherService();
    await expect(service.reverseGeocode(30.59, 114.3)).resolves.toEqual({ name: null });
  });

  it('非法经纬度被拒绝', async () => {
    const service = new WeatherService();
    await expect(service.reverseGeocode(91, 0)).rejects.toBeInstanceOf(HttpError);
    await expect(service.reverseGeocode(0, 181)).rejects.toBeInstanceOf(HttpError);
  });
});
