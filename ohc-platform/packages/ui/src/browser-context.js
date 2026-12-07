import { version } from '../package.json';

let hints = {};
let requestedHints = false;

export function warmBrowserContext() {
  if (requestedHints || typeof navigator === 'undefined') return;
  requestedHints = true;
  // Optional hints never delay sign-in or require a permission prompt.
  navigator.userAgentData?.getHighEntropyValues?.(['architecture', 'bitness', 'model', 'platformVersion', 'fullVersionList'])
    .then(value => { hints = value; }).catch(() => {});
}

export function browserContextHeaders() {
  try {
    const text = value => typeof value === 'string' ? value.slice(0, 120) : undefined;
    const number = value => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    const data = navigator.userAgentData;
    const brand = hints.fullVersionList?.find(item => !/not.?a.?brand|chromium/i.test(item.brand)) || hints.fullVersionList?.find(item => /chromium/i.test(item.brand));
    const connection = navigator.connection;
    const context = {
      app_version: version,
      client_timestamp: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timezone_offset_minutes: new Date().getTimezoneOffset(),
      language: text(navigator.language), languages: [...(navigator.languages || [])].slice(0, 10).map(text),
      platform: text(data?.platform || navigator.platform), platform_version: text(hints.platformVersion),
      architecture: text(hints.architecture), bitness: text(hints.bitness), model: text(hints.model),
      browser_brand: text(brand?.brand), browser_full_version: text(brand?.version), mobile: data?.mobile,
      screen_width: number(screen.width), screen_height: number(screen.height), color_depth: number(screen.colorDepth) || undefined,
      viewport_width: number(window.innerWidth), viewport_height: number(window.innerHeight), pixel_ratio: number(window.devicePixelRatio),
      touch_points: number(navigator.maxTouchPoints), hardware_concurrency: number(navigator.hardwareConcurrency), device_memory_gb: number(navigator.deviceMemory),
      online: navigator.onLine, cookies_enabled: navigator.cookieEnabled,
      connection_type: text(connection?.effectiveType), connection_downlink_mbps: number(connection?.downlink), connection_rtt_ms: number(connection?.rtt), connection_save_data: connection?.saveData,
    };
    const header = encodeURIComponent(JSON.stringify(context));
    return header.length <= 4096 ? { 'X-OHC-Client-Context': header } : {};
  } catch { return {}; }
}
