import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  FormControlLabel,
  IconButton,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useState } from 'react';

import type { AvailabilityKind, AvailabilitySlot, MyAvailability } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { clockMinutes, dayRowsError, endForApi, endForInput, isWholeDay, KIND_LABEL, rangeText, WEEKDAY_LONG, WEEKDAYS } from '../../lib/availability';
import { dayKey, fmtDate } from '../../lib/format';
import { useAccountMutation, useMyAvailability } from '../../lib/queries';
import { dayLabel, dayState, daysAway, weekText } from './myAvailabilityInsights';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

/** Haftalık düzenleyicide bir saat aralığı. Bitiş "00:00" gece yarısı demektir. */
type Row = { key: number; start: string; end: string; kind: AvailabilityKind; note: string };
type Week = Record<number, Row[]>;

let nextKey = 1;
const row = (over: Partial<Row> = {}): Row => ({ key: nextKey++, start: '09:00', end: '17:00', kind: 'AVAILABLE', note: '', ...over });

function weekFrom(slots: AvailabilitySlot[]): Week {
  const week: Week = {};
  for (const d of WEEKDAYS) week[d] = [];
  for (const s of slots) {
    if (!s.weekday) continue;
    week[s.weekday].push(row({ start: s.start, end: endForInput(s.end), kind: s.kind, note: s.note ?? '' }));
  }
  return week;
}

const wholeDayOff = (rows: Row[]) => rows.length === 1 && rows[0].kind === 'UNAVAILABLE' && isWholeDay({ start: rows[0].start, end: endForApi(rows[0].end) });

/** Bir günün aralıkları; "Tüm gün uygun değilim" seçiliyse saat kutuları gizlenir. */
function DayEditor({ weekday, rows, onChange }: { weekday: number; rows: Row[]; onChange(rows: Row[]): void }) {
  const name = t(WEEKDAY_LONG[weekday]);
  const off = wholeDayOff(rows);
  const label = dayLabel(dayState(rows));
  const patch = (key: number, p: Partial<Row>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  return (
    <Card component="section" aria-label={name}>
      <CardContent>
        <Stack direction="row" alignItems="center" spacing={1}>
          <Box sx={{ flex: 1 }}>
            <Typography fontWeight={700}>{name}</Typography>
            {label && !off && (
              <Typography variant="caption" color="text.secondary">
                {label}
              </Typography>
            )}
          </Box>
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={off}
                onChange={(e) => onChange(e.target.checked ? [row({ start: '00:00', end: '00:00', kind: 'UNAVAILABLE', note: rows[0]?.note ?? '' })] : [])}
              />
            }
            label={t('Tüm gün uygun değilim')}
            slotProps={{ typography: { variant: 'body2' } }}
            sx={{ mr: 0 }}
          />
        </Stack>
        {off ? (
          <TextField
            size="small"
            fullWidth
            label={t('Not (isteğe bağlı)')}
            placeholder={t('Ör. okul')}
            value={rows[0].note}
            onChange={(e) => patch(rows[0].key, { note: e.target.value })}
            slotProps={{ htmlInput: { maxLength: 120 } }}
            sx={{ mt: 1 }}
          />
        ) : rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {t('Bilgi girilmedi.')}
          </Typography>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {rows.map((r, i) => (
              <Box key={r.key} sx={{ pt: i ? 1.5 : 0, borderTop: i ? '1px solid' : 'none', borderColor: 'divider' }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={r.kind}
                    onChange={(_, v: AvailabilityKind | null) => v && patch(r.key, { kind: v })}
                    aria-label={t('{name} {deger}. aralık durumu', { name, deger: i + 1 })}
                    sx={{ flex: 1 }}
                  >
                    <ToggleButton value="AVAILABLE" color="success">
                      {t(KIND_LABEL.AVAILABLE)}
                    </ToggleButton>
                    <ToggleButton value="UNAVAILABLE" color="error">
                      {t(KIND_LABEL.UNAVAILABLE)}
                    </ToggleButton>
                  </ToggleButtonGroup>
                  <IconButton aria-label={t('{name} {deger}. aralığı sil', { name, deger: i + 1 })} onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Stack>
                <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                  <TextField
                    size="small"
                    fullWidth
                    type="time"
                    label={t('Başlangıç')}
                    value={r.start}
                    onChange={(e) => patch(r.key, { start: e.target.value })}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                  <TextField
                    size="small"
                    fullWidth
                    type="time"
                    label={t('Bitiş')}
                    value={r.end}
                    onChange={(e) => patch(r.key, { end: e.target.value })}
                    helperText={r.end === '00:00' ? t('Gece yarısına kadar') : undefined}
                    slotProps={{ inputLabel: { shrink: true } }}
                  />
                </Stack>
                <TextField
                  size="small"
                  fullWidth
                  label={t('Not (isteğe bağlı)')}
                  value={r.note}
                  onChange={(e) => patch(r.key, { note: e.target.value })}
                  slotProps={{ htmlInput: { maxLength: 120 } }}
                  sx={{ mt: 1 }}
                />
              </Box>
            ))}
          </Stack>
        )}
        {!off && (
          <Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...rows, row()])} sx={{ mt: 1, px: 0 }} aria-label={t('{name} için aralık ekle', { name })}>
            {t('Aralık ekle')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** Tek seferlik kayıt ekleme formu (ör. "20 Aralık tüm gün uygun değilim"). */
function DateSlotForm() {
  const [date, setDate] = useState('');
  const [whole, setWhole] = useState(true);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('17:00');
  const [kind, setKind] = useState<AvailabilityKind>('UNAVAILABLE');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const add = useAccountMutation((api, body: Record<string, unknown>) => api.post<MyAvailability>('/availability/mine/dates', body), ['availability-mine']);
  const today = dayKey(new Date());

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!date) return setFormError(t('Tarih seçin.'));
    if (date < today) return setFormError(t('Geçmiş bir tarih için müsaitlik girilemez.'));
    const range = whole ? { start: '00:00', end: '24:00' } : { start, end: endForApi(end) };
    if (!whole) {
      const a = clockMinutes(range.start);
      const b = clockMinutes(range.end, true);
      if (a === null || b === null) return setFormError(t('Saatleri SS:DD biçiminde yazın.'));
      if (b <= a) return setFormError(t('Bitiş saati başlangıçtan sonra olmalı.'));
    }
    add.mutate(
      { date, ...range, kind, ...(note.trim() ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          setDate('');
          setNote('');
        },
      },
    );
  }

  return (
    <Card component="form" onSubmit={submit} noValidate aria-label={t('Tek seferlik kayıt ekle')}>
      <CardContent>
        <Typography fontWeight={700}>{t('Tek seferlik kayıt ekle')}</Typography>
        {formError && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {formError}
          </Alert>
        )}
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={add.error} />
        </Box>
        <Stack spacing={1.5}>
          <TextField
            size="small"
            type="date"
            label={t('Tarih')}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: today } }}
          />
          <ToggleButtonGroup size="small" exclusive value={kind} onChange={(_, v: AvailabilityKind | null) => v && setKind(v)} aria-label={t('Tek seferlik kaydın durumu')}>
            <ToggleButton value="AVAILABLE" color="success">
              {t(KIND_LABEL.AVAILABLE)}
            </ToggleButton>
            <ToggleButton value="UNAVAILABLE" color="error">
              {t(KIND_LABEL.UNAVAILABLE)}
            </ToggleButton>
          </ToggleButtonGroup>
          <FormControlLabel control={<Checkbox size="small" checked={whole} onChange={(e) => setWhole(e.target.checked)} />} label={t('Tüm gün')} />
          {!whole && (
            <Stack direction="row" spacing={1}>
              <TextField size="small" fullWidth type="time" label={t('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField
                size="small"
                fullWidth
                type="time"
                label={t('Bitiş')}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                helperText={end === '00:00' ? t('Gece yarısına kadar') : undefined}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Stack>
          )}
          <TextField
            size="small"
            label={t('Not (isteğe bağlı)')}
            placeholder={t('Ör. sınav günü')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }}
          />
          <Stack direction="row" justifyContent="flex-end">
            <Button type="submit" variant="contained" disabled={add.isPending}>
              {t('Ekle')}
            </Button>
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}

/**
 * Personel (V1, mobil web): haftalık müsaitlik ve tek seferlik kayıtlar.
 * Yönetici vardiya yazarken bunları görür; kişinin uygun olmadığı saate
 * vardiya yazmadan önce uyarılır.
 */
export function MyAvailabilityPage() {
  const mine = useMyAvailability();
  const [week, setWeek] = useState<Week | null>(null);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const save = useAccountMutation((api, slots: Record<string, unknown>[]) => api.put<MyAvailability>('/availability/mine/weekly', { slots }), ['availability-mine']);
  const remove = useAccountMutation((api, id: string) => api.delete<MyAvailability>(`/availability/mine/${id}`), ['availability-mine']);

  useEffect(() => {
    if (!week && mine.data) setWeek(weekFrom(mine.data.weekly));
  }, [week, mine.data]);

  function setDay(weekday: number, rows: Row[]) {
    setSaved(false);
    setDirty(true);
    setWeek((w) => ({ ...(w ?? {}), [weekday]: rows }));
  }

  function submit() {
    if (!week) return;
    setFormError(null);
    setSaved(false);
    const slots: Record<string, unknown>[] = [];
    for (const d of WEEKDAYS) {
      const rows = week[d].map((r) => ({ ...r, end: endForApi(r.end) }));
      const err = dayRowsError(d, rows);
      if (err) return setFormError(err);
      for (const r of rows) slots.push({ weekday: d, start: r.start, end: r.end, kind: r.kind, ...(r.note.trim() ? { note: r.note.trim() } : {}) });
    }
    save.mutate(slots, {
      onSuccess: (res) => {
        setWeek(weekFrom(res.weekly));
        setSaved(true);
        setDirty(false);
      },
    });
  }

  const dates = [...(mine.data?.dates ?? [])].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.start.localeCompare(b.start));

  return (
    <StaffShell title={t('Müsaitliğim')}>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {t('Hangi gün ve saatlerde çalışabileceğinizi bildirin. Yöneticiniz vardiya yazarken bunu görür; uygun olmadığınız saate vardiya yazmadan önce uyarılır. Bilmediğiniz günleri boş bırakabilirsiniz.')}
      </Typography>
      <ErrorAlert error={mine.error} />
      {mine.isPending || (!week && !mine.error) ? (
        <Loading />
      ) : week ? (
        <>
          <Typography variant="subtitle1" component="h2" fontWeight={700}>
            {t('Haftalık')}
          </Typography>
          <Typography aria-label={t('Haftalık özet')} variant="body2" sx={{ mb: 1 }}>
            {weekText(week)}
          </Typography>
          <Stack spacing={1.5}>
            {WEEKDAYS.map((d) => (
              <DayEditor key={d} weekday={d} rows={week[d]} onChange={(rows) => setDay(d, rows)} />
            ))}
          </Stack>
          <Box sx={{ mt: 2 }}>
            {formError && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {formError}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
            {saved && (
              <Alert severity="success" sx={{ mb: 2 }}>
                {t('Haftalık müsaitliğiniz kaydedildi.')}
              </Alert>
            )}
            {dirty && (
              <Typography variant="body2" color="warning.main" sx={{ mb: 1 }}>
                {t('Kaydedilmemiş değişiklikleriniz var.')}
              </Typography>
            )}
            <Button fullWidth variant="contained" size="large" onClick={submit} disabled={save.isPending}>
              {t('Kaydet')}
            </Button>
          </Box>

          <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mt: 4 }}>
            {t('Tek seferlik')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('Belirli bir gün için (ör. sınav, doktor randevusu). Tek seferlik kayıt, o günün haftalık kaydının yerine geçer.')}
          </Typography>
          <ErrorAlert error={remove.error} />
          {dates.length === 0 ? (
            <EmptyState title={t('Tek seferlik kayıt yok')} />
          ) : (
            <Stack spacing={1} sx={{ mb: 2 }}>
              {dates.map((s) => (
                <Card key={s.id} component="section" aria-label={t('{tarih} kaydı', { tarih: fmtDate(s.date!) })}>
                  <CardContent sx={{ py: 1.5, '&:last-child': { pb: 1.5 } }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Box sx={{ flex: 1 }}>
                        <Typography fontWeight={600}>
                          {fmtDate(s.date!)} · {rangeText(s)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {daysAway(s.date!, dayKey(new Date()))}
                        </Typography>
                        {s.note && (
                          <Typography variant="body2" color="text.secondary">
                            {s.note}
                          </Typography>
                        )}
                      </Box>
                      <Chip size="small" color={s.kind === 'AVAILABLE' ? 'success' : 'error'} variant="outlined" label={t(KIND_LABEL[s.kind])} />
                      <IconButton aria-label={t('{tarih} {rangeText} kaydını sil', { tarih: fmtDate(s.date!), rangeText: rangeText(s) })} onClick={() => remove.mutate(s.id)} disabled={remove.isPending}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </CardContent>
                </Card>
              ))}
            </Stack>
          )}
          <Box sx={{ mt: 2 }}>
            <DateSlotForm />
          </Box>
        </>
      ) : null}
    </StaffShell>
  );
}
