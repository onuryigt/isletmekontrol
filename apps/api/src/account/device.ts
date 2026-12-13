/**
 * Tarayıcı kimliğinden (User-Agent) okunur cihaz adı (saf mantık). Oturum
 * listesinde "Chrome · Windows" gibi gösterilir; tam metin ayrıca saklanır.
 */
export interface DeviceInfo {
  browser: string;
  os: string;
  kind: 'desktop' | 'phone' | 'tablet' | 'app' | 'unknown';
  label: string;
}

export function describeDevice(ua: string | null | undefined): DeviceInfo {
  const s = ua ?? '';
  if (!s) return { browser: 'Bilinmiyor', os: 'Bilinmiyor', kind: 'unknown', label: 'Bilinmeyen cihaz' };
  const os = /iPad/.test(s)
    ? 'iPadOS'
    : /iPhone|iPod/.test(s)
      ? 'iOS'
      : /Android/.test(s)
        ? 'Android'
        : /Windows/.test(s)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(s)
            ? 'macOS'
            : /CrOS/.test(s)
              ? 'ChromeOS'
              : /Linux/.test(s)
                ? 'Linux'
                : 'Bilinmiyor';
  const app = /Expo|okhttp|CFNetwork|Dalvik/.test(s);
  const browser = app
    ? 'Mobil uygulama'
    : /Edg\//.test(s)
      ? 'Edge'
      : /OPR\/|Opera/.test(s)
        ? 'Opera'
        : /SamsungBrowser/.test(s)
          ? 'Samsung Internet'
          : /Firefox\//.test(s)
            ? 'Firefox'
            : /Chrome\/|CriOS/.test(s)
              ? 'Chrome'
              : /Safari\//.test(s)
                ? 'Safari'
                : 'Bilinmeyen tarayıcı';
  const kind: DeviceInfo['kind'] = app ? 'app' : /iPad|Tablet/.test(s) ? 'tablet' : /Mobi|iPhone|Android/.test(s) ? 'phone' : 'desktop';
  return { browser, os, kind, label: os === 'Bilinmiyor' ? browser : `${browser} · ${os}` };
}
