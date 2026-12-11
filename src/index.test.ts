import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAds, DEFAULT_BASE_URL, getInitialized, initialize, NaijaAdsError } from './index';
import { resetSessionId } from './session';
import { getRenderRootForTests, setGeometryChecksForTests, setPaintTimeoutForTests } from './render';

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
}

function stubTestFill(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/v1/ads/request')) {
      return jsonResponse(200, { fill: true, test: true, impression_id: 'imp_1', ad_type: 'banner', banner_size: '320x50', expires_in: 600 });
    }
    return jsonResponse(202, { accepted: true, duplicate: false });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('initialize', () => {
  beforeEach(() => {
    resetSessionId();
    setPaintTimeoutForTests(50);
    setGeometryChecksForTests(false);
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates config and never initializes a broken instance', () => {
    expect(() => initialize({ appId: '', baseUrl: 'http://api.test' })).toThrow(NaijaAdsError);
    expect(() => initialize({ appId: 'app_1', baseUrl: 'not-a-url' })).toThrow(NaijaAdsError);
    expect(() => initialize({ appId: 'app_1', baseUrl: 'http://api.test', mode: 'prod' as never })).toThrow(NaijaAdsError);
    expect(() => getInitialized()).toThrow(/initialize/i);
  });

  it('defaults to test mode — the safe default', async () => {
    const fetchMock = stubTestFill();
    initialize({ appId: 'app_1', baseUrl: 'http://api.test' });
    const container = document.createElement('div');
    document.body.appendChild(container);
    await getInitialized().loadBanner('pl', { container, widthDp: 320 });
    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as Record<string, unknown>;
    expect(body.mode).toBe('test');
  });

  it('re-initializing tears down the previous instance’s ads', async () => {
    stubTestFill();
    const first = initialize({ appId: 'app_1', baseUrl: 'http://api.test' });
    const container = document.createElement('div');
    document.body.appendChild(container);
    await first.loadBanner('pl', { container, widthDp: 320 });
    const host = container.querySelector<HTMLElement>('[data-naija-ads="banner"]')!;
    expect(getRenderRootForTests(host)?.querySelector('.naija-test')).toBeTruthy();

    const second = initialize({ appId: 'app_1', baseUrl: 'http://api.test' });
    expect(container.querySelector('[data-naija-ads="banner"]')).toBeNull();
    expect(second.sessionId).toBe(first.sessionId); // same page session
  });

  it('destroyAll removes rendered ads and detaches references', async () => {
    stubTestFill();
    const naijaAds = initialize({ appId: 'app_1', baseUrl: 'http://api.test' });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const ad = await naijaAds.loadBanner('pl', { container, widthDp: 320 });
    naijaAds.destroyAll();
    expect(container.querySelector('[data-naija-ads="banner"]')).toBeNull();
    await expect(ad.show(container)).rejects.toMatchObject({ code: 'destroyed' });
  });

  it('defaults baseUrl to DEFAULT_BASE_URL when omitted', async () => {
    const fetchMock = stubTestFill();
    const ads = initialize({ appId: 'app_1' });
    const container = document.createElement('div');
    document.body.appendChild(container);
    await ads.loadBanner('pl', { container, widthDp: 320 });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${DEFAULT_BASE_URL}/v1/ads/request`);
  });

  it('createAds returns isolated instances without tearing down the global singleton', async () => {
    stubTestFill();
    const globalAds = initialize({ appId: 'app_1', baseUrl: 'http://api.test' });
    const slot1 = document.createElement('div');
    const slot2 = document.createElement('div');
    document.body.append(slot1, slot2);
    await globalAds.loadBanner('pl_1', { container: slot1, widthDp: 320 });

    const localAds = createAds({ appId: 'app_2', baseUrl: 'http://api.test' });
    await localAds.loadBanner('pl_2', { container: slot2, widthDp: 320 });

    expect(slot1.querySelector('[data-naija-ads="banner"]')).not.toBeNull();
    expect(slot2.querySelector('[data-naija-ads="banner"]')).not.toBeNull();
    localAds.destroyAll();
    expect(slot1.querySelector('[data-naija-ads="banner"]')).not.toBeNull();
    expect(slot2.querySelector('[data-naija-ads="banner"]')).toBeNull();
  });

  it('debug logs lifecycle steps only when enabled and once() unsubscribes after first event', async () => {
    stubTestFill();
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const ads = createAds({ appId: 'app_1', baseUrl: 'http://api.test', debug: true });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const ad = await ads.loadBanner('pl', { container, widthDp: 320 });

    expect(debugSpy).toHaveBeenCalledWith('[NaijaAds] requestAd', expect.objectContaining({ placementId: 'pl' }));
    expect(debugSpy).toHaveBeenCalledWith('[NaijaAds] fill', expect.objectContaining({ impressionId: 'imp_1' }));

    const clickCalls: Array<{ url: string | null; test: boolean }> = [];
    ad.once('click', (payload) => clickCalls.push(payload));
    const host = container.querySelector<HTMLElement>('[data-naija-ads="banner"]')!;
    const button = getRenderRootForTests(host)?.querySelector<HTMLButtonElement>('.naija-click');
    button?.click();
    button?.click();
    expect(clickCalls).toHaveLength(1);
    expect(clickCalls[0]).toEqual({ url: null, test: true });

    debugSpy.mockRestore();
  });
});
