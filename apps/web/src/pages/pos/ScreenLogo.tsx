import { useEffect, useState, type ReactNode } from 'react';
import { POS_TERMINAL_KEY, readTerminalToken } from '../../lib/posTerminal';
import { device } from './deviceScreen';

/** A paired screen can read its own logo without a staff or admin session. */
export function ScreenLogo({ size = 44, fallback = null }: { size?: number; fallback?: ReactNode }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let current = '';
    let revision = 0;
    function replace(next: string) {
      if (current) URL.revokeObjectURL(current);
      current = next;
      setUrl(next);
    }
    async function load() {
      const request = ++revision;
      const token = readTerminalToken();
      if (!token) return replace('');
      try {
        const { blob } = await device.download('/pos/terminal/logo', 'logo');
        if (request !== revision || token !== readTerminalToken()) return;
        replace(blob.size && /^image\/(png|jpeg|webp)$/.test(blob.type) ? URL.createObjectURL(blob) : '');
      } catch {
        if (request === revision) replace('');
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
    return () => {
      ++revision;
      window.removeEventListener('storage', change);
      window.removeEventListener('focus', load);
      if (current) URL.revokeObjectURL(current);
    };
  }, []);
  return url ? <img src={url} alt="İşletme logosu" width={size} height={size}
    style={{ objectFit: 'contain', flexShrink: 0 }} onError={() => setUrl('')} /> : <>{fallback}</>;
}
