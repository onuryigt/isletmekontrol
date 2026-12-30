import { Alert, Box, Button, Chip, Stack, Typography } from '@mui/material';
import { useRef, useState } from 'react';

import { numberFormat, t } from '../../../../i18n';
import { date, Pick, Row, Section, useRead, useSave } from '../KitchenPanel';

export interface ScaleSetup {
  port: string;
  baud: number;
  dataBits: number;
  parity: string;
  stopBits: number;
}
interface Bridge {
  terminalId: string;
  terminalName: string | null;
  version: string | null;
  online: boolean;
  lastSeenAt: string | null;
  /** Panelden seçilen tartı. Alan yoksa sunucu eskidir. */
  scale?: ScaleSetup | null;
  capabilities?: { scale?: boolean; scaleSetup?: boolean; scalePorts?: string[]; device?: { system: string; processor: string; memoryMb: number | null } };
}
interface Reading {
  ok: boolean;
  weightKg: number | null;
  stable: boolean;
  errorCode: string | null;
}

const BAUD = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const START: ScaleSetup = { port: '', baud: 9600, dataBits: 8, parity: 'NONE', stopBits: 1 };
/** "/dev/ttyUSB0" Arapçada tersine dönmesin. */
const portText = (v: string) => (v.startsWith('/') ? '\u200E' + v : v);
const same = (values: (string | number)[]) => Object.fromEntries(values.map((v) => [String(v), portText(String(v))]));

/** Yazdırma köprüsünün kurulu olduğu bilgisayarlar ve onlara takılı tartı. */
export function BridgeDevices({ branchId }: { branchId: string }) {
  const q = useRead<Bridge[]>('bridges?branchId=' + branchId, 15000);
  const bridges = (Array.isArray(q.data) ? q.data : []).filter((b) => b.scale !== undefined);
  if (!bridges.length) return null;
  return (
    <Section title={t('Köprü bilgisayarları ve tartı')}>
      {bridges.map((b) => <BridgeDevice key={b.terminalId} bridge={b} />)}
    </Section>
  );
}

function problem(code: string | null) {
  switch (code) {
    case 'NO_BRIDGE': return t('Köprü bağlı değil. Bilgisayarın açık ve internete bağlı olduğunu kontrol edin.');
    case 'UNSUPPORTED': return t('Bu köprüde tartı seçilmemiş.');
    case 'OFFLINE': return t('Bağlantı noktası açılamadı. Kablo çıkmış ya da başka bir program kullanıyor olabilir.');
    case 'TIMEOUT': return t('Tartıdan veri gelmiyor. Kabloyu, hızı ve tartının ağırlığı sürekli gönderme ayarını kontrol edin.');
    default: return t('Tartıdan gelen veri okunamadı. Hızı ve diğer ayarları tartının kılavuzuyla karşılaştırın.');
  }
}

function BridgeDevice({ bridge }: { bridge: Bridge }) {
  const save = useSave();
  const [draft, setDraft] = useState<ScaleSetup>();
  const [more, setMore] = useState(false);
  const [reading, setReading] = useState<Reading>();
  const [pending, setPending] = useState<'applied' | 'waiting'>();
  // Ayar değişince geç gelen eski okuma gösterilmez.
  const turn = useRef(0);
  const caps = bridge.capabilities ?? {};
  const device = caps.device;
  const value = draft ?? bridge.scale ?? START;
  const ports = caps.scalePorts ?? [];
  const missing = !!value.port && !ports.includes(value.port);
  const clear = () => { turn.current++; setReading(undefined); setPending(undefined); };
  const edit = (patch: Partial<ScaleSetup>) => { clear(); setDraft({ ...value, ...patch }); };
  const path = `/pos/bridges/${bridge.terminalId}/scale`;
  const store = () => {
    clear();
    void save.run(async (api) => {
      const r = await api.put<{ applied: boolean }>(path, value.port ? value : { port: null });
      setDraft(undefined);
      setPending(r.applied ? 'applied' : 'waiting');
    }, '');
  };
  const read = () => {
    clear();
    const mine = turn.current;
    void save.run(async (api) => {
      const r = await api.post<Reading>(path + '/read');
      if (mine === turn.current) setReading(r);
    }, '');
  };
  const details = [
    device && [device.system, device.processor].filter(Boolean).join(' · '),
    device?.memoryMb && t('{n} GB bellek', { n: numberFormat({ maximumFractionDigits: 1 }).format(device.memoryMb / 1024) }),
    bridge.version && t('Köprü sürümü {surum}', { surum: bridge.version }),
    !bridge.online && t('Son görülme: {tarih}', { tarih: date(bridge.lastSeenAt) }),
  ].filter(Boolean);
  return (
    <Box component="article" aria-label={bridge.terminalName ?? ''} sx={{ '&:not(:first-of-type)': { borderTop: 1, borderColor: 'divider', pt: 2 } }}>
      <Stack spacing={1.5}>
        <Row>
          <Typography component="h3" variant="subtitle1" fontWeight={600}>{bridge.terminalName}</Typography>
          <Chip size="small" color={bridge.online ? 'success' : 'default'} label={bridge.online ? t('Çevrimiçi') : t('Çevrimdışı')} />
        </Row>
        {details.length > 0 && <Typography variant="body2" color="text.secondary">{details.join(' · ')}</Typography>}
        {!caps.scaleSetup && <Typography variant="body2" color="text.secondary">{t('Bu köprünün sürümü tartıyı panelden seçmeyi desteklemiyor.')}</Typography>}
        {caps.scaleSetup && (
          <>
            <Row>
              <Pick
                label={t('Tartının bağlantı noktası')} value={value.port} empty={t('Seçilmedi')}
                options={same(missing ? [value.port, ...ports] : ports)} onChange={(port) => edit({ port })}
              />
              {value.port && <Pick label={t('Hız (baud)')} value={String(value.baud)} options={same(BAUD)} onChange={(v) => edit({ baud: Number(v) })} />}
              {value.port && <Button aria-expanded={more} onClick={() => setMore(!more)}>{t('Diğer ayarlar')}</Button>}
            </Row>
            {value.port && more && (
              <Row>
                <Pick label={t('Veri biti')} value={String(value.dataBits)} options={same([7, 8])} onChange={(v) => edit({ dataBits: Number(v) })} />
                <Pick label={t('Eşlik (parity)')} value={value.parity} options={{ NONE: t('Yok'), EVEN: t('Çift|eşlik'), ODD: t('Tek|eşlik') }} onChange={(parity) => edit({ parity })} />
                <Pick label={t('Dur biti')} value={String(value.stopBits)} options={same([1, 2])} onChange={(v) => edit({ stopBits: Number(v) })} />
              </Row>
            )}
            {!ports.length && !value.port && <Typography variant="body2" color="text.secondary">{t('Bu bilgisayarda takılı seri ya da USB tartı bağlantısı bulunamadı. Kabloyu takıp listeyi yenileyin.')}</Typography>}
            {missing && <Alert severity="warning">{t('{port} şu an bilgisayarda görünmüyor. Kabloyu takıp listeyi yenileyin.', { port: portText(value.port) })}</Alert>}
            {!bridge.scale && caps.scale && !draft && <Typography variant="body2" color="text.secondary">{t('Tartı köprünün kendi ayar dosyasından okunuyor. Buradan seçerseniz seçiminiz geçerli olur.')}</Typography>}
            {save.feedback}
            {pending === 'applied' && <Alert severity="success" role="status">{t('Tartı ayarı köprüye uygulandı.')}</Alert>}
            {pending === 'waiting' && <Alert severity="info" role="status">{t('Ayar kaydedildi. Köprü bağlanınca uygulanacak.')}</Alert>}
            {reading?.ok && (
              <Alert severity={reading.stable ? 'success' : 'warning'} role="status">
                {t('Okunan ağırlık: {kg} kg', { kg: numberFormat({ minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(reading.weightKg ?? 0) })}
                {' · '}{reading.stable ? t('Dengede') : t('Dengede değil')}
              </Alert>
            )}
            {reading && !reading.ok && <Alert severity="error">{problem(reading.errorCode)}</Alert>}
            <Row>
              <Button variant="contained" disabled={!draft || missing || save.busy} onClick={store}>{t('Tartı ayarını kaydet')}</Button>
              <Button variant="outlined" disabled={!!draft || !caps.scale || !bridge.online || save.busy} onClick={read}>{t('Tartıyı dene')}</Button>
              <Button disabled={!bridge.online || save.busy} onClick={() => { clear(); void save.run((api) => api.post(path + '/scan'), ''); }}>{t('Listeyi yenile')}</Button>
            </Row>
          </>
        )}
      </Stack>
    </Box>
  );
}
