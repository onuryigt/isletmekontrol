import { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../../../config';
import { GuestMenu, type Menu } from './MobileMenu';
import { useRead } from './shared';
import type { Client } from './types';

export function SalesKiosk({ api }: { api: Client }) {
  const [turn, setTurn] = useState(0);
  const reset = useCallback(() => setTurn(n => n + 1), []);
  return <KioskSession key={turn} api={api} reset={reset} />;
}

function KioskSession({ api, reset }: { api: Client; reset: () => void }) {
  const { data, error, refresh } = useRead<Menu>(api, '');
  const [active, start] = useState(false);
  const [slide, next] = useState(0);
  const slides = data?.style.slides ?? [];
  useEffect(() => {
    if (!active) {
      const interval = slides.length > 1 ? setInterval(() => next(n => n + 1), 6000) : undefined;
      const timer = setTimeout(reset, 60000);
      return () => { clearInterval(interval); clearTimeout(timer); };
    }
    let timer: ReturnType<typeof setTimeout>;
    const touch = () => { clearTimeout(timer); timer = setTimeout(reset, 90000); };
    touch();
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [active, slides.length, reset]);
  if (active && data) return <GuestMenu menu={data} api={api} reset={reset} />;
  const photo = slides[slide % slides.length] || data?.style.cover;
  return <main className="p7 full kiosk">
    {photo && <img src={API_BASE + photo} alt="" />}
    <div className="card stack">
      <h1>{data?.name ?? 'Kiosk'}</h1>
      {error ? <p role="alert">{error} <button onClick={refresh}>Yenile</button></p>
        : !data ? 'Menü hazırlanıyor…' : !data.open ? 'Mutfak şu an kapalı.'
          : <button className="go" onClick={() => start(true)}>Siparişe başla</button>}
    </div>
  </main>;
}
