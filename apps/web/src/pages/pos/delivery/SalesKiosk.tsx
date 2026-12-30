import { guestWords } from './guestWords';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './kioskAccess.css';
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import { KioskVoice, type KioskStep } from './KioskVoice';
import { GuestMenu, MenuLanguage, type Menu } from './MobileMenu';
import { useRead } from './shared';
import { say } from './guestSay';
import type { Client } from './types';

export function SalesKiosk({ api }: { api: Client }) {
  const [turn, setTurn] = useState(0);
  // Önceki oturumun geç yanıtı sonraki misafirin sepetini sıfırlamamalı.
  const reset = useCallback(() => setTurn(n => n === turn ? n + 1 : n), [turn]);
  return <KioskSession key={turn} api={api} reset={reset} />;
}

/** Panelden yönetilen kiosk slaytı (Müşteri ekranı ve slaytlar sayfası, "Kiosk" ya da "İkisi"). */
export type KioskSlide = {
  id: string; kind: 'IMAGE' | 'VIDEO' | 'PRODUCT'; title: string | null; url: string | null; durationSec: number;
  product: { id: string; name: string; price: number; imageUrl: string | null } | null;
};

/** Gösterilecek slaytlar: paneldeki kiosk slaytları; yoksa QR ayarındaki eski görsel listesi (6 sn). */
export function kioskReel(data: (Menu & { kioskSlides?: KioskSlide[] }) | undefined): KioskSlide[] {
  if (data?.kioskSlides?.length) return data.kioskSlides;
  return (data?.style.slides ?? []).map((url, i) => ({ id: 'qr' + i, kind: 'IMAGE', title: null, url, durationSec: 6, product: null }));
}

function KioskSession({ api: device, reset }: { api: Client; reset: () => void }) {
  const guestLang = useRef('tr');
  const api = useMemo<Client>(() => ({
    get: path => device.get(path),
    post: (path, body) => (guestLang.current === 'tr' ? device.post(path, body) : device.post(path, body, guestLang.current)),
  }), [device]);
  const { data, error, refresh } = useRead<Menu & { kioskSlides?: KioskSlide[] }>(api, '');
  const [lang, setLang] = useState('tr');
  guestLang.current = lang;
  const w = guestWords(lang);
  const [step, setStep] = useState<KioskStep>();
  const [low, setLow] = useState(false);
  const [large, setLarge] = useState(false);
  const [active, start] = useState(false);
  const [slide, next] = useState(0);
  const reel = kioskReel(data);
  // Ayrıntı ekranında hareketsiz kalma süresi; panelden gelmezse 90 sn.
  const idleMs = (data?.kioskSettings?.idleSeconds ?? 90) * 1000;
  const current = reel.length ? reel[slide % reel.length] : undefined;
  useEffect(() => {
    if (!active) {
      const step = reel.length > 1 ? setTimeout(() => next(n => n + 1), Math.max(1, current?.durationSec ?? 6) * 1000) : undefined;
      return () => clearTimeout(step);
    }
  }, [active, reel.length, current?.durationSec, slide]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const touch = () => { clearTimeout(timer); timer = setTimeout(reset, active ? idleMs : 60000); };
    touch();
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [active, reset, idleMs]);

  const cover = data?.style.cover;
  return <div className="sales-kiosk" data-low={low} data-large={large}>
    <div className="p7 kiosk-tools" role="group" lang={lang} dir={lang.startsWith('ar') ? 'rtl' : 'ltr'} aria-label={w.display}>
      <KioskVoice direct={!!data?.style.direct} lang={lang} step={active ? step : error || data?.kioskSettings?.outOfService || data?.open === false ? 'closed' : data ? 'welcome' : undefined} />
      <button aria-pressed={low} onClick={() => setLow(v => !v)}>{w.low}</button>
      <button aria-pressed={large} onClick={() => setLarge(v => !v)}>{w.large}</button>
    </div>
    <div className="kiosk-viewport" key={active ? 'order' : 'welcome'}>
      {active && data ? <GuestMenu initialLanguage={lang} onLanguage={setLang} onStep={setStep} menu={data} api={api} reset={reset} /> : <main className="p7 full kiosk" lang={lang} dir={lang.startsWith('ar') ? 'rtl' : 'ltr'}>
          {current?.kind === 'VIDEO' && current.url ? <video key={current.id} src={API_BASE + current.url} autoPlay muted playsInline loop aria-label={current.title ?? w.kioskVideo} />
            : current?.kind === 'PRODUCT' && current.product ? <figure key={current.id} className="kiosk-product" aria-label={current.title ?? current.product.name}>
              {current.product.imageUrl && <img src={API_BASE + current.product.imageUrl} alt="" />}
              <figcaption><strong>{current.title || current.product.name}</strong> <span>{fmtMoney(current.product.price, data?.currency)}</span></figcaption>
            </figure>
            : (current?.url || cover) ? <img key={current?.id ?? 'cover'} src={API_BASE + (current?.url || cover)} alt={current?.title ?? ''} /> : null}
          <div className="card stack">
            <h1>{data?.name ?? 'Kiosk'}</h1>
            {data && <MenuLanguage menu={data} lang={lang} change={setLang} />}
            {error ? <p role="alert">{error} <button onClick={refresh}>{w.refresh}</button></p>
              : !data ? say(lang, 'Menü hazırlanıyor…') : data.kioskSettings?.outOfService ? w.outOfService
                : data.busy?.stop ? say(lang, 'Mutfak şu an çok yoğun, yeni sipariş alınmıyor. Kısa süre sonra yeniden deneyin.')
                : !data.open ? w.kitchenClosed
                : <button className="go" onClick={() => start(true)}>{w.startOrder}</button>}
          </div>
      </main>}
    </div>
  </div>;
}
