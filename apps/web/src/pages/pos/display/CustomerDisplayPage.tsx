import { Alert, Box, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { DEFAULT_DESIGN, displayColors, DisplayStage, type DisplayDesign, type Slide } from './DisplayStage';
import { ScreenLogo } from '../ScreenLogo';
import { equivalent, type ForeignCash } from '../payment/foreignCash';
import { fmtMoney } from '../../../lib/format';
import { device, deviceHeaders, DeviceScreen, useClock } from '../deviceScreen';
import { connectLive } from '../liveStream';

export interface Display {
  currency?: string;
  business: { name: string; hasLogo?: boolean; logoUpdatedAt?: string | null }; design?: DisplayDesign; mode: string; setup?: { steps: string[]; terminalName: string }; serverNow: string;
  slides: Slide[]; wifi: { ssid: string; password: string }[]; changeDue?: number;
  cart?: { foreign?: ForeignCash; number: number; total: number; treatTotal?: number; remaining: number; lines: { id: string; name: string; quantity: number; net: number; detail?: string[] }[] };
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
  const [retryAt, postpone] = useState<Record<string, number>>({});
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
      // Include the server's 15 s ping for scheduled campaigns that start without a cart event.
      onEvent: () => void load(),
    });
    return () => { stopped = true; close(); };
  }, [link]);
  const design = data?.design ?? DEFAULT_DESIGN;
  const qr = data?.mode === 'PAYING' && data.qr && Date.parse(data.qr.expiresAt) > now ? data.qr : undefined;
  const playing = data?.mode === 'IDLE' || (data?.mode === 'PAYING' && !qr);
  const slides = playing && design.layout !== 'LOGO' ? (data?.slides ?? []).filter(s =>
    (!s.startsAt || Date.parse(s.startsAt) <= now) && (!s.endsAt || Date.parse(s.endsAt) > now)
    && !(retryAt[s.id] > Date.now())) : [];
  const slide = slides[index % slides.length];
  useEffect(() => {
    if (!slide || slides.length < 2) return;
    const t = setTimeout(() => rotate(n => n + 1), Math.max(1, slide.durationSec || 5) * 1000);
    return () => clearTimeout(t);
  }, [slide?.id, slide?.durationSec, slides.length, index]);
  const logo = design.showLogo && data?.business.hasLogo !== false && <ScreenLogo key={data?.business.logoUpdatedAt} size={80} />;
  const foreign = data?.cart?.foreign;
  const local = foreign && data?.currency && foreign.code !== data.currency ? equivalent(foreign, foreign.amount) : null;
  const stage = data && <DisplayStage currency={data.currency} design={design} name={data.business.name} logo={logo}
    slide={slide} onFailure={id => postpone(old => ({ ...old, [id]: Date.now() + 60000 }))} />;
  const aside = qr || (slide && data?.mode === 'PAYING');
  return <Stack component="main" sx={{ height: 'var(--rp-screen-height, 100dvh)', overflow: 'hidden', ...displayColors(design.background),
    fontSize: 'clamp(17px, 3vmin, 50px)', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
    {offline && <Alert severity="warning">Bağlantı yok. Kasa bağlantısı bekleniyor.</Alert>}
    {data && <>
      {data.mode === 'IDLE' ? <Box sx={{ minHeight: 0, flex: 1 }}>{stage}</Box> :
        <Box sx={{
          minHeight: 0, flex: 1, display: 'grid', gridTemplateColumns: aside ? '56% 44%' : '100%',
          gridTemplateRows: '100%',
          ...(aside && { '@media (orientation: portrait)': { gridTemplateColumns: '100%', gridTemplateRows: '60% 40%' } }),
        }}>
          <Stack spacing="2vmin" sx={{ minHeight: 0, p: '4vmin', overflow: 'auto' }}>
            <Stack direction="row" spacing={2} alignItems="center">
              {logo && <Box sx={{ '& img': { maxHeight: '8vmin', maxWidth: '16vmin' }, '&:empty': { display: 'none' } }}>{logo}</Box>}
              <Typography component="h1" fontSize="1.25em" fontWeight={700} noWrap>{data.business.name}</Typography>
            </Stack>
            {data.setup && <SectionSetup steps={data.setup.steps} name={data.setup.terminalName} />}
            {data.cart && <>
              <strong>Adisyon #{data.cart.number}</strong>
              <Box sx={{ flex: 1, minHeight: '2em', overflow: 'auto' }}>
                {data.cart.lines.map(l => <Box key={l.id} sx={{ display: 'flex', gap: 2, justifyContent: 'space-between', py: '1vmin', borderBottom: '1px solid currentColor' }}>
                  <span>{l.quantity} × {l.name} <small>{l.detail?.join(', ')}</small></span>
                  <span style={{ whiteSpace: 'nowrap' }}>{fmtMoney(l.net, data.currency)}</span>
                </Box>)}
              </Box>
              <strong>Toplam {fmtMoney(data.cart.total, data.currency)}</strong>
              {foreign && local !== null && <Typography role="status" fontSize="1em">
                Son ödeme · {fmtMoney(foreign.amount, foreign.code)} = {fmtMoney(local, data.currency)} · 1 {foreign.code} = {foreign.rate.toLocaleString('tr-TR', { maximumFractionDigits: 6 })} {data.currency}
              </Typography>}
              {data.mode === 'PAYING' && <strong style={{ fontSize: '1.5em' }}>Ödenecek {fmtMoney(data.cart.remaining, data.currency)}</strong>}
            </>}
            {data.mode === 'DONE' && <Typography fontSize="1.5em" fontWeight={700}>
              {data.cart?.total === 0
                ? (data.cart.treatTotal ? 'İkramla kapatıldı' : 'Adisyon kapatıldı')
                : `Ödeme tamamlandı · Para üstü ${fmtMoney(data.changeDue ?? 0, data.currency)}`}
            </Typography>}
          </Stack>
          {qr ? <Box sx={{ p: '4vmin', minHeight: 0, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
            <Box component="img" alt="Ödeme karekodu" sx={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} src={qr.image} />
          </Box> : aside && stage}
        </Box>}
      {data.wifi.length > 0 && <Stack direction="row" sx={{ justifyContent: 'center', flexWrap: 'wrap', gap: '2vmin', p: '1.2vmin', maxHeight: '14dvh', overflow: 'auto' }}>
        {data.wifi.map(w => <small key={w.ssid}>Wi-Fi · {w.ssid} {w.password}</small>)}
      </Stack>}
    </>}
  </Stack>;
}
function SectionSetup({ name, steps }: { name: string; steps: string[] }) {
  return <><strong>{name} · Müşteri ekranı kurulumu</strong><ol>{steps.map(s => <li key={s}>{s}</li>)}</ol></>;
}
