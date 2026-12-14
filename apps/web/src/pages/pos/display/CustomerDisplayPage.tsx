import { Alert, Box, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { API_BASE } from '../../../config';
import { fmtMoney } from '../../../lib/format';
import { device, deviceHeaders, DeviceScreen, useClock } from '../deviceScreen';
import { connectLive } from '../liveStream';

interface Slide { id: string; kind: string; durationSec: number; url: string; endsAt: string; title: string; product?: { name: string; price: number; imageUrl?: string } }
export interface Display {
  business: { name: string }; mode: string; setup?: { steps: string[]; terminalName: string }; serverNow: string;
  slides: Slide[]; wifi: { ssid: string; password: string }[]; changeDue?: number;
  cart?: { number: number; total: number; treatTotal?: number; remaining: number; lines: { id: string; name: string; quantity: number; net: number; detail?: string[] }[] };
  qr?: { image: string; expiresAt: string };
}
export function CustomerDisplayPage() {
  const link = location.hash.slice(1);
  return link ? <Screen link={link} /> : <DeviceScreen><Screen /></DeviceScreen>;
}
function Screen({ link }: { link?: string }) {
  const [data, set] = useState<Display>();
  const [offline, lost] = useState(false);
  const [offset, sync] = useState(0);
  const [index, rotate] = useState(0);
  const now = useClock() + offset;
  useEffect(() => {
    let current = 0, stopped = false;
    const clear = () => { current++; lost(true); set(undefined); };
    const apply = (d: Display) => { lost(false); sync(Date.parse(d.serverNow) - Date.now()); set(d); };
    if (link) {
      const channel = new BroadcastChannel('pos-display-' + link);
      let timeout = setTimeout(clear, 6000);
      channel.onmessage = ({ data }) => {
        clearTimeout(timeout);
        if (data) apply(data); else clear();
        timeout = setTimeout(clear, 6000);
      };
      return () => { clearTimeout(timeout); channel.close(); };
    }
    const load = async () => {
      const seq = ++current;
      try {
        const result = await device.get<Display>('/pos/customer-display/state');
        if (!stopped && seq === current) apply(result);
      } catch { if (!stopped && seq === current) clear(); }
    };
    void load();
    const close = connectLive({
      path: '/pos/customer-display/stream', headers: deviceHeaders, idleMs: 32000,
      onStatus: s => { if (s === 'polling') clear(); }, onFatal: clear,
      onEvent: () => void load(),
    });
    return () => { stopped = true; close(); };
  }, [link]);
  const slides = (data?.slides ?? []).filter(s => !s.endsAt || Date.parse(s.endsAt) > now);
  const slide = slides[index % slides.length];
  useEffect(() => {
    if (!slide) return;
    const t = setTimeout(() => rotate(n => n + 1), slide.durationSec * 1000);
    return () => clearTimeout(t);
  }, [slide?.id, slide?.durationSec, index]);
  return <Stack spacing={3} component="main" sx={{ p: '4vw', minHeight: '100dvh', bgcolor: 'background.paper', color: 'text.primary', fontSize: 'clamp(18px,3vw,50px)' }}>
    {offline && <Alert severity="warning">Bağlantı yok. Kasa bağlantısı bekleniyor.</Alert>}
    {data && <>
      <Typography variant="h3">{data.business.name}</Typography>
      {data.setup && <SectionSetup steps={data.setup.steps} name={data.setup.terminalName} />}
      {data.cart && <>
        <strong>Adisyon #{data.cart.number}</strong>
        {data.cart.lines.map(l => <Box key={l.id} sx={{ display: 'flex', gap: 2, justifyContent: 'space-between', borderBottom: 1, borderColor: 'divider' }}>
          <span>{l.quantity} × {l.name} <small>{l.detail?.join(', ')}</small></span>
          <span>{fmtMoney(l.net)}</span>
        </Box>)}
        <strong>Toplam {fmtMoney(data.cart.total)}</strong>
        {data.mode === 'PAYING' && <strong>Ödenecek {fmtMoney(data.cart.remaining)}</strong>}
      </>}
      {data.mode === 'PAYING' && data.qr && Date.parse(data.qr.expiresAt) > now && <Box component="img" alt="Ödeme karekodu" sx={{ width: 'min(40vh,90vw)' }} src={data.qr.image} />}
      {data.mode === 'DONE' && <Typography variant="h3" color="success.main">
        {data.cart?.total === 0
          ? (data.cart.treatTotal ? 'İkramla kapatıldı' : 'Adisyon kapatıldı')
          : `Ödeme tamamlandı · Para üstü ${fmtMoney(data.changeDue ?? 0)}`}
      </Typography>}
      {(data.mode === 'IDLE' || data.mode === 'PAYING') && slide && <Box key={slide.id} sx={{ textAlign: 'center', '& img, & video': { maxWidth: '100%', maxHeight: data.mode === 'IDLE' ? '60vh' : '28vh' } }}>
        {slide.kind === 'VIDEO' ? <video autoPlay muted playsInline loop src={API_BASE + slide.url} /> : slide.kind === 'IMAGE' ? <img alt={slide.title ?? ''} src={API_BASE + slide.url} /> : slide.product && <>
          {slide.product.imageUrl && <img alt="" src={API_BASE + slide.product.imageUrl} />}
          <div>{slide.product.name} · {fmtMoney(slide.product.price)}</div>
        </>}
        <div>{slide.title}</div>
      </Box>}
      {data.wifi.map(w => <small key={w.ssid}>Wi-Fi · {w.ssid} {w.password}</small>)}
    </>}
  </Stack>;
}
function SectionSetup({ name, steps }: { name: string; steps: string[] }) {
  return <><strong>{name} · Müşteri ekranı kurulumu</strong><ol>{steps.map(s => <li key={s}>{s}</li>)}</ol></>;
}
