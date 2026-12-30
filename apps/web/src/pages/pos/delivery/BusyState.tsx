/** Mutfak yoğunken kasadan iki dokunuş: süreler uzar ya da müşterinin kendi verdiği sipariş durur; kendiliğinden biter. */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { useRef, useState } from 'react';
import { errorText } from '../../../components/common';
import { timeOf } from '../../../lib/format';
import type { PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import type { Board } from './types';

const DURATIONS = [30, 60, 120];
const EXTRAS = [0, 10, 15, 20, 30];
const row = { display: 'flex', gap: 8, flexWrap: 'wrap' } as const;

export function BusyState({ busy, api, readLatest, onFatal }: {
  busy: Board['busy']; api: PosApi; readLatest(): Promise<Board | undefined>; onFatal(e: unknown): boolean;
}) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState<{ minutes: number; extra: number; stop: boolean }>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const title = t('Yoğun durumu', 'Busy status');
  const label = !busy ? t('Yoğun', 'Busy')
    : busy.stop ? t('Müşteri siparişi durdu · {time}', 'Customer orders paused · {time}', { time: timeOf(busy.until) })
      : t('Yoğun · +{n} dk · {time}', 'Busy · +{n} min · {time}', { n: busy.extra, time: timeOf(busy.until) });

  async function save(body: object) {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    setError('');
    try {
      await api.delivery.post('/busy', body);
      await readLatest();
      setDraft(undefined);
    } catch (e) {
      if (!onFatal(e)) setError(errorText(e));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  const choice = (text: string, on: boolean, pick: () => void) => <Button key={text} disabled={sending} aria-pressed={on} variant={on ? 'contained' : 'outlined'}
    sx={{ flex: '1 0 84px', minHeight: 48 }} onClick={pick}>{text}</Button>;

  return <>
    <button type="button" aria-haspopup="dialog" className={busy ? 'warn' : undefined}
      onClick={() => { setError(''); setDraft({ minutes: 60, extra: busy ? busy.extra : 15, stop: busy?.stop ?? false }); }}>{label}</button>
    {draft && <Dialog open fullWidth maxWidth="xs" aria-label={title} onClose={sending ? undefined : () => setDraft(undefined)}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <p>{t('Hazırlama süresine eklenecek', 'Add to preparation time')}</p>
        <div style={row}>{EXTRAS.map(n => choice(n ? t('+{n} dk', '+{n} min', { n }) : t('Yok', 'None'), draft.extra === n, () => setDraft({ ...draft, extra: n })))}</div>
        <p>{t('QR menü, uygulama ve kiosktan sipariş', 'Orders from the QR menu, app and kiosk')}</p>
        <div style={row}>{choice(t('Müşteri siparişini durdur', 'Pause customer orders'), draft.stop, () => setDraft({ ...draft, stop: !draft.stop, extra: draft.stop ? draft.extra || 15 : 0 }))}</div>
        <p>{t('Ne kadar sürsün?', 'For how long?')}</p>
        <div style={row}>{DURATIONS.map(n => choice(t('{n} dk', '{n} min', { n }), draft.minutes === n, () => setDraft({ ...draft, minutes: n })))}</div>
        <p>{t('Süre dolunca kendiliğinden biter. Onaylanmış siparişler değişmez.', 'It ends by itself when the time is up. Confirmed orders do not change.')}</p>
        {error && <p role="alert">{error}</p>}
      </DialogContent>
      <DialogActions>
        <Button disabled={sending} onClick={() => setDraft(undefined)} sx={{ minHeight: 48 }}>{t('Vazgeç', 'Cancel')}</Button>
        {busy && <Button disabled={sending} onClick={() => void save({ minutes: 0 })} sx={{ minHeight: 48 }}>{t('Bitir', 'End now')}</Button>}
        <Button variant="contained" disabled={sending || (!draft.extra && !draft.stop)} onClick={() => void save(draft)} sx={{ minHeight: 48 }}>
          {busy ? t('Güncelle', 'Update') : t('Başlat', 'Start now')}</Button>
      </DialogActions>
    </Dialog>}
  </>;
}
