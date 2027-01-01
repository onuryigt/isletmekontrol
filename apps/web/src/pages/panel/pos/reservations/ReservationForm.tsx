/** Rezervasyon formu: açma, düzeltme ve onay. Uygun masa sunucudan önerilir, kişi dokunana kadar öneri izlenir. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../../../api/client';
import { ErrorAlert } from '../../../../components/common';
import { t } from '../../../../i18n';
import { fmtDuration } from '../../../../lib/format';
import { clockIn, phoneText, type Reservation, type ReservationDay, type SuggestedTable, useGuestLookup, useReservationWrite, useTableSuggestion } from '../../../../lib/reservations';
import { useNarrow } from '../common';

export type FormMode = 'create' | 'edit' | 'confirm';
type NewStatus = 'CONFIRMED' | 'PENDING' | 'WAITING';
const DURATIONS = [60, 90, 120, 150, 180, 240];
const HALF_HOUR = 30 * 60_000;

/** Yazma durunca değişen değer. */
function useSettled<T>(value: T, ms = 400): T {
  const text = JSON.stringify(value);
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return JSON.parse(settled) as T;
}

function firstSlot(d: ReservationDay, shown: string, mode: FormMode, r?: Reservation) {
  // Bekleyene masa şimdi verilir; listeye yazıldığı saat geçmiştir.
  if (r && !(mode === 'confirm' && r.status === 'WAITING')) return { day: r.day, time: r.time };
  if (r) return clockIn(d.serverNow, d.timezone);
  if (shown > d.today) return { day: shown, time: '19:00' };
  return clockIn((Math.floor(Date.parse(d.serverNow) / HALF_HOUR) + 1) * HALF_HOUR, d.timezone);
}

function TableChoice({ tables, value, onChange }: { tables: SuggestedTable[]; value: string[]; onChange(ids: string[]): void }) {
  const areas = [...new Map(tables.map((x) => [x.areaId, x.areaName]))];
  return (
    <Stack spacing={1}>
      {areas.map(([id, name]) => (
        <Box key={id} role="group" aria-label={name}>
          {areas.length > 1 && <Typography variant="caption" color="text.secondary">{name}</Typography>}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {tables.filter((x) => x.areaId === id).map((x) => {
              const on = value.includes(x.id);
              return (
                <ToggleButton key={x.id} value={x.id} selected={on} disabled={!x.free && !on} size="small" sx={{ minHeight: 44, textTransform: 'none' }}
                  onChange={() => onChange(on ? value.filter((v) => v !== x.id) : [...value, x.id])}>
                  {x.name} · {t('{n} kişilik', { n: x.seats })}{x.free ? (x.occupied ? ` · ${t('şu an dolu')}` : x.dirty ? ` · ${t('Temizlenecek')}` : '') : ` · ${t('ayrılmış')}`}
                </ToggleButton>
              );
            })}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
}

export function ReservationForm({ branchId, d, shown, mode, r, offer, onClose }: { /** Bekleyene listede söylenen boş masa. */ offer?: string[]; branchId: string; d: ReservationDay; shown: string; mode: FormMode; r?: Reservation; onClose(): void }) {
  const narrow = useNarrow();
  const [first] = useState(() => firstSlot(d, shown, mode, r));
  const [status, setStatus] = useState<NewStatus>('CONFIRMED');
  const [name, setName] = useState(r?.name ?? '');
  const [phone, setPhone] = useState(r?.guest ? phoneText(r.guest.phone) : '');
  const [party, setParty] = useState(String(r?.partySize ?? 2));
  const [day, setDay] = useState(first.day);
  const [time, setTime] = useState(first.time);
  const [duration, setDuration] = useState(r?.durationMinutes ?? 120);
  const [note, setNote] = useState(r?.note ?? '');
  const [picked, setPicked] = useState<string[] | null>(r?.tables.length ? r.tables.map((x) => x.id) : null);
  const [error, setError] = useState<string | null>(null);
  const save = useReservationWrite(branchId);
  const locked = save.isPending || save.uncertain;

  const seated = r?.status === 'SEATED';
  const waiting = mode === 'create' ? status === 'WAITING' : mode === 'edit' && r?.status === 'WAITING';
  const slotted = !waiting && !seated;
  const partySize = /^\d{1,3}$/.test(party) ? Number(party) : 0;
  const question = slotted && partySize > 0 && day && time ? { partySize, day, time, durationMinutes: duration, ...(r ? { exceptId: r.id } : {}) } : null;
  const ask = useSettled(question);
  const suggestion = useTableSuggestion(branchId, slotted ? ask : null);
  const tables = suggestion.data?.tables ?? [];
  // Yalnız masası olmayan onaylı kayda kendiliğinden masa verilir; istek onaylanana kadar masa tutmaz.
  const auto = mode === 'confirm' || (mode === 'create' && status === 'CONFIRMED');
  // Listede söylenen masa, form açılana kadar dolmadıysa ve soru değişmediyse önerinin önüne geçer.
  const offered = !!offer?.length && partySize === r?.partySize && day === first.day && time === first.time && offer.every((id) => tables.some((x) => x.id === id && x.free && !x.occupied && !x.dirty));
  const suggested = offered ? offer! : suggestion.data?.suggested ?? [];
  // Gönderilen masa, yanıtı belli olana kadar sabittir: kayıt yazılmışsa sunucu artık başka masa önerir.
  const [sent, setSent] = useState<string[]>([]);
  const chosen = locked ? sent : picked ?? (auto ? suggested : []);
  const chosenTables = chosen.flatMap((id) => tables.filter((x) => x.id === id));
  // Kendiliğinden masa verilen kayıt, tam bu soruya yanıt gelmeden yazılmaz: ilk öneri beklenir, eski sorunun önerisi ve hatası sayılmaz.
  const answered = JSON.stringify(question) === JSON.stringify(ask) && (!!suggestion.error || (!!suggestion.data && !suggestion.isPlaceholderData));
  const suggesting = !locked && !!question && auto && picked === null && !answered;
  const taken = locked ? [] : chosenTables.filter((x) => !x.free);
  const seats = chosenTables.reduce((n, x) => n + x.seats, 0);

  const number = mode !== 'confirm' && phone.replace(/\D/g, '').length >= 10 ? phone.trim() : null;
  const asked = useSettled(number);
  const lookup = useGuestLookup(branchId, asked);
  // Yalnız kutudaki numaranın yanıtı; önceki numaranın misafiri yenisine yazılmaz.
  const guest = number && number === asked && !lookup.isPlaceholderData ? (lookup.data?.guest ?? null) : null;
  // Tanınan misafirden gelen ad numarayla birlikte gider; kişinin yazdığı ad kalır.
  const autoName = useRef('');
  useEffect(() => {
    if (guest && mode === 'create' && !name.trim() && !autoName.current) { autoName.current = guest.name; setName(guest.name); }
  }, [guest, mode, name]);
  const blocked = save.error instanceof ApiError && save.error.code === 'RESERVATION_GUEST_BLOCKED';
  const changePhone = (value: string) => {
    if (autoName.current) { if (name === autoName.current) setName(''); autoName.current = ''; }
    if (blocked) save.reset();
    setPhone(value);
  };

  const submit = (acceptBlocked = false) => {
    if (mode !== 'confirm' && !name.trim()) return setError(t('Misafirin adını yazın.'));
    if (partySize < 1) return setError(t('Kişi sayısını yazın.'));
    if (slotted && (!day || !time)) return setError(t('Günü ve saati seçin.'));
    if (suggesting) return;
    setError(null);
    setSent(chosen);
    const accept = acceptBlocked ? { acceptBlocked: true } : {};
    if (mode === 'create') {
      const body = { name: name.trim(), partySize, status, ...(phone.trim() ? { phone: phone.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(slotted ? { day, time, durationMinutes: duration, tableIds: chosen } : {}), ...accept };
      return save.mutate({ body }, { onSuccess: onClose });
    }
    const was = r!;
    const sameTables = JSON.stringify(chosen) === JSON.stringify(was.tables.map((x) => x.id));
    const slot = {
      ...(slotted && (day !== was.day || time !== was.time) ? { day, time } : {}),
      ...(!waiting && duration !== was.durationMinutes ? { durationMinutes: duration } : {}),
      ...(slotted && !sameTables ? { tableIds: chosen } : {}),
    };
    if (mode === 'confirm') return save.mutate({ path: `/${was.id}/confirm`, body: { version: was.version, ...slot, ...accept } }, { onSuccess: onClose });
    const body = {
      ...(name.trim() !== was.name ? { name: name.trim() } : {}),
      ...(phone.trim() !== (was.guest ? phoneText(was.guest.phone) : '') ? { phone: phone.trim() || null } : {}),
      ...(partySize !== was.partySize ? { partySize } : {}),
      ...(note.trim() !== (was.note ?? '') ? { note: note.trim() || null } : {}),
      ...slot,
    };
    if (!Object.keys(body).length) return onClose();
    return save.mutate({ path: `/${was.id}`, body: { version: was.version, ...body, ...accept } }, { onSuccess: onClose });
  };

  const waitForTable = save.isPending || suggesting;
  const title = mode === 'create' ? t('Rezervasyon al') : mode === 'edit' ? t('Rezervasyonu düzelt') : r?.status === 'PENDING' ? t('İsteği onayla') : r?.status === 'WAITING' ? t('Masa ver') : t('Rezervasyonu geri aç');
  const go = save.uncertain ? t('Yeniden dene') : mode !== 'confirm' ? t('Kaydet') : r?.status === 'PENDING' ? t('Onayla') : r?.status === 'WAITING' ? t('Masayı ver') : t('Geri aç');
  return (
    <Dialog open onClose={locked ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="rez-form">
      <DialogTitle id="rez-form">{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} component="fieldset" disabled={locked} sx={{ border: 0, m: 0, p: 0, pt: 1, minWidth: 0 }}>
          {mode === 'confirm' && <Typography variant="body2">{r!.name} · {t('{n} kişi', { n: r!.partySize })}</Typography>}
          {mode === 'create' && (
            <ToggleButtonGroup exclusive size="small" value={status} onChange={(_, v: NewStatus | null) => v && setStatus(v)} aria-label={t('Kayıt türü')} sx={{ flexWrap: 'wrap' }}>
              <ToggleButton value="CONFIRMED" sx={{ minHeight: 44 }}>{t('Onaylı')}</ToggleButton>
              <ToggleButton value="PENDING" sx={{ minHeight: 44 }}>{t('Onay bekleyen')}</ToggleButton>
              <ToggleButton value="WAITING" sx={{ minHeight: 44 }}>{t('Bekleme listesi')}</ToggleButton>
            </ToggleButtonGroup>
          )}
          {mode !== 'confirm' && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField size="small" type="tel" label={t('Telefon')} value={phone} onChange={(e) => changePhone(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 20, autoComplete: 'off' } }} />
                <TextField size="small" label={t('Misafirin adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 60, autoComplete: 'off' } }} />
                <TextField size="small" label={t('Kişi sayısı')} value={party} onChange={(e) => setParty(e.target.value.replace(/\D/g, ''))} sx={{ minWidth: 110 }} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
              </Stack>
              {guest && (
                <Alert severity={guest.blocked ? 'warning' : 'info'}>
                  <Typography variant="body2">{[guest.name, t('{n} ziyaret', { n: guest.visits }), guest.noShows ? t('{n} kez gelmedi', { n: guest.noShows }) : null].filter(Boolean).join(' · ')}</Typography>
                  {guest.note && <Typography variant="body2">{guest.note}</Typography>}
                  {guest.block && <Typography variant="body2" sx={{ fontWeight: 600 }}>{guest.block.note}</Typography>}
                </Alert>
              )}
            </>
          )}
          {slotted && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField size="small" type="date" label={t('Gün')} value={day} onChange={(e) => setDay(e.target.value)} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
              <TextField size="small" type="time" label={t('Saat')} value={time} onChange={(e) => setTime(e.target.value)} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
          )}
          {!waiting && (
            <TextField select size="small" label={seated ? t('Oturduğu andan beri süre') : t('Süre')} value={duration} disabled={locked} onChange={(e) => setDuration(Number(e.target.value))}>
              {[...new Set([...DURATIONS, duration])].sort((a, b) => a - b).map((n) => <MenuItem key={n} value={n}>{fmtDuration(n)}</MenuItem>)}
            </TextField>
          )}
          {seated && <Typography variant="body2" color="text.secondary">{t('Oturan misafirin masasını satış ekranında "Masa taşı" ile değiştirin.')}</Typography>}
          {slotted && (
            <Box role="group" aria-label={t('Masalar')}>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {t('Masa')}{picked === null && auto && suggested.length > 0 && ` · ${t('önerilen seçildi')}`}
              </Typography>
              {/* Öneri gelmeden kaydın kendi masaları görünür. */}
              <TableChoice tables={tables.length ? tables : (r?.tables ?? []).map((x) => ({ ...x, seats: 0, areaId: '', areaName: '', free: true, occupied: false }))} value={chosen} onChange={setPicked} />
              <ErrorAlert error={suggestion.error} />
              {suggestion.data && !tables.length && <Typography variant="body2" color="text.secondary">{t('Şubede masa tanımlı değil.')}</Typography>}
              {taken.length > 0 && <Alert severity="warning" sx={{ mt: 1 }}>{t('{masa} bu saatte ayrılmış. Başka masa ya da saat seçin.', { masa: taken.map((x) => x.name).join(', ') })}</Alert>}
              {!taken.length && chosenTables.length > 0 && seats < partySize && <Alert severity="info" sx={{ mt: 1 }}>{t('Seçilen masalar {n} kişilik.', { n: seats })}</Alert>}
              {suggestion.data && tables.length > 0 && !chosen.length && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{auto && picked === null ? t('Bu saatte yeten boş masa yok. Masasız kaydedip sonra verebilirsiniz.') : t('Masayı sonra da verebilirsiniz.')}</Typography>}
              {chosen.length > 1 && <Typography variant="caption" color="text.secondary">{t('Adisyon ilk seçilen masada açılır.')}</Typography>}
            </Box>
          )}
          {mode !== 'confirm' && <TextField size="small" label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline slotProps={{ htmlInput: { maxLength: 500 } }} />}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
        <Box sx={{ mt: 2 }}>
          {blocked ? (
            <Alert severity="warning" action={<Button color="inherit" onClick={() => submit(true)} disabled={waitForTable}>{t('Yine de al')}</Button>}>{(save.error as ApiError).message}</Alert>
          ) : <ErrorAlert error={save.error} />}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => submit()} disabled={waitForTable}>{go}</Button>
      </DialogActions>
    </Dialog>
  );
}
