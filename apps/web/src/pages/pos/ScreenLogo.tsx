import { useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '../../api/client';
import { POS_TERMINAL_KEY, readTerminalToken } from '../../lib/posTerminal';
import { device } from './deviceScreen';

/** A paired screen can read its own logo without a staff or admin session. */
function useScreenImage(asset: 'logo' | 'pin-cover') {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let current = '';
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 5000;
    let owner = '';
    function replace(next: string) {
      if (current) URL.revokeObjectURL(current);
      current = next;
      setUrl(next);
    }
    async function load() {
      clearTimeout(timer);
      const request = ++revision;
      const token = readTerminalToken();
      if (owner !== token) replace('');
      owner = token || '';
      if (!token) return;
      try {
        const { blob } = await device.download(`/pos/terminal/${asset}`, asset);
        if (request !== revision || token !== readTerminalToken()) return;
        replace(blob.size && /^image\/(png|jpeg|webp)$/.test(blob.type) ? URL.createObjectURL(blob) : '');
        // A kiosk can stay focused for an entire shift after a remote logo edit.
        delay = 5000;
        timer = setTimeout(load, 300000);
      } catch (error) {
        if (request !== revision || token !== readTerminalToken()) return;
        if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429) {
          replace('');
          return;
        }
        timer = setTimeout(load, delay);
        delay = Math.min(60000, delay * 2);
      }
    }
    const change = (event: StorageEvent) => {
      if (!event.key || event.key === POS_TERMINAL_KEY) {
        replace('');
        void load();
      }
    };
    void load();
    window.addEventListener('storage', change);
    window.addEventListener('focus', load);
    window.addEventListener('online', load);
    return () => {
      ++revision;
      clearTimeout(timer);
      window.removeEventListener('online', load);
      window.removeEventListener('storage', change);
      window.removeEventListener('focus', load);
      if (current) URL.revokeObjectURL(current);
    };
  }, [asset]);
  return { url, setUrl };
}

export function usePinCover() {
  return useScreenImage('pin-cover').url;
}

export function ScreenLogo({ size = 44, fallback = null }: { size?: number; fallback?: ReactNode }) {
  const { url, setUrl } = useScreenImage('logo');
  return url ? <img src={url} alt="İşletme logosu" width={size} height={size}
    style={{ objectFit: 'contain', flexShrink: 0 }} onError={() => setUrl('')} /> : <>{fallback}</>;
}
