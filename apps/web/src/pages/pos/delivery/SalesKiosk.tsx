import { useCallback, useEffect, useState } from 'react';
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import { GuestMenu, type Menu } from './MobileMenu';
import { useRead } from './shared';
import { ApiError } from '../../../api/client';
import type { Client, KioskType } from './types';

export function SalesKiosk({ api }: { api: Client }) {
  const [turn, setTurn] = useState(0);
  const [changed, setChanged] = useState(false);
  const reset = useCallback(() => { setChanged(false); setTurn(n => n + 1); }, []);
  const closed = useCallback(() => {
    setChanged(true);
    setTurn(n => n + 1);
  }, []);
  return <KioskSession key={turn} api={api} reset={reset} changed={changed} closed={closed} />;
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

type KioskMenu = Menu & { kioskSlides?: KioskSlide[]; orderTypes?: KioskType[] };
type SessionProps = { api: Client; reset(): void; closed(): void };

function SelectedMenu({ api, reset, closed, type }: SessionProps & { type: KioskType }) {
  const { data, error, refresh } = useRead<KioskMenu>(api, '?orderType=' + type, 0, err => {
    if (!(err instanceof ApiError && err.code === 'POS_KIOSK_TYPE_CLOSED')) return false;
    closed();
    return true;
  });
  if (data?.open && data.orderTypes?.includes(type) && data.session && data.ticketToken) {
    return <GuestMenu menu={data} api={api} reset={reset} orderType={type} closed={closed} />;
  }
  return <main className="p7 full kiosk"><div className="card stack">
    {error ? <p role="alert">{error} <button onClick={refresh}>Yenile</button></p>
      : data ? <p role="alert">Bu servis türü şu an kullanılamıyor.</p> : <p role="status">Menü hazırlanıyor…</p>}
    <button onClick={reset}>Başa dön</button>
  </div></main>;
}

function KioskSession({ api, reset, changed, closed }: SessionProps & { changed: boolean }) {
  const { data, error, refresh } = useRead<KioskMenu>(api, '');
  const [type, select] = useState<KioskType>();
  const [active, start] = useState(false);
  const [slide, next] = useState(0);
  const reel = kioskReel(data);
  const current = reel.length ? reel[slide % reel.length] : undefined;
  useEffect(() => {
    if (!active) {
      const step = reel.length > 1 ? setTimeout(() => next(n => n + 1), Math.max(1, current?.durationSec ?? 6) * 1000) : undefined;
      return () => clearTimeout(step);
    }
  }, [active, reel.length, current?.durationSec, slide]);
  useEffect(() => {
    if (!active) {
      const timer = setTimeout(reset, 60000);
      return () => clearTimeout(timer);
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
  }, [active, reset]);
  if (active && data) {
    if (type) return <SelectedMenu api={api} reset={reset} closed={closed} type={type} />;
    return <GuestMenu menu={data} api={api} reset={reset} orderType={data.orderTypes?.[0]} closed={closed} />;
  }
  const cover = data?.style.cover;
  return <main className={data?.orderTypes?.length === 2 ? "p7 full kiosk service-choice" : "p7 full kiosk"}>
    {current?.kind === 'VIDEO' && current.url ? <video key={current.id} src={API_BASE + current.url} autoPlay muted playsInline loop aria-label={current.title ?? 'Kiosk videosu'} />
      : current?.kind === 'PRODUCT' && current.product ? <figure key={current.id} className="kiosk-product" aria-label={current.title ?? current.product.name}>
        {current.product.imageUrl && <img src={API_BASE + current.product.imageUrl} alt="" />}
        <figcaption><strong>{current.title || current.product.name}</strong> <span>{fmtMoney(current.product.price)}</span></figcaption>
      </figure>
      : (current?.url || cover) ? <img key={current?.id ?? 'cover'} src={API_BASE + (current?.url || cover)} alt={current?.title ?? ''} /> : null}
    <div className="card stack">
      {changed && <p role="alert">Servis seçenekleri değişti. Sipariş gönderilmedi. Lütfen yeniden başlayın.</p>}
      <h1>{data?.name ?? 'Kiosk'}</h1>
      {error ? <p role="alert">{error} <button onClick={refresh}>Yenile</button></p>
        : !data ? 'Menü hazırlanıyor…' : !data.open ? 'Mutfak şu an kapalı.'
          : data.orderTypes?.length === 2 ? <>
            <h2>Nasıl servis edelim?</h2>
            <div className="service-options">
            {data.orderTypes.map(option => <button key={option} className="go" onClick={() => { select(option); start(true); }}>
              {option === 'DINE_IN' ? 'Burada' : 'Paket'}
            </button>)}
            </div>
          </> : <button className="go" onClick={() => start(true)}>Siparişe başla</button>}
    </div>
  </main>;
}
