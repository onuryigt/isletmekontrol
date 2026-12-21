/**
 * u-merkez F4: resmi tatil ve özel günler. İşletmenin tatil listesi (puantaj
 * ayarındaki liste) şubenin saatine kendiliğinden uygulanır: şube "resmi
 * tatillerde kapalıyız" derse listedeki her gün kapalıdır. Tek tek günler için
 * "bu tatilde açığız" (isteğe bağlı özel saatle) ya da "bu gün kapalıyız"
 * istisnası yazılır. Bugünün geçerli saati QR menü, paket, kiosk ve müşteri
 * uygulamasındaki "şu an açık" hesabında kullanılır.
 */
import { Alert, Box, Button, Chip, FormControlLabel, IconButton, Stack, Switch, TextField, Tooltip, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useState } from 'react';

import type { BranchWorkingHours, ResolvedDay } from '../../../api/phase54';
import { ErrorAlert } from '../../../components/common';
import { minuteToTime, SETTINGS_KEYS, timeToMinute } from '../../../lib/phase54';
import { useAccountMutation } from '../../../lib/queries';

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long', timeZone: 'UTC' });

/** Günün geçerli saatinin kısa açıklaması. */
export function describeDay(d: ResolvedDay): string {
  if (d.source === 'ALWAYS') return 'Saat tanımlı değil (açık sayılır)';
  if (d.closed) {
    if (d.source === 'HOLIDAY_CLOSED') return 'Kapalı (resmi tatil)';
    if (d.source === 'SPECIAL_CLOSED') return 'Kapalı (şube istisnası)';
    return 'Kapalı';
  }
  const hours = d.openMinute === d.closeMinute ? 'gün boyu' : `${minuteToTime(d.openMinute)} - ${minuteToTime(d.closeMinute)}`;
  return d.source === 'SPECIAL_OPEN' ? `Açık ${hours} (istisna)` : `Açık ${hours}`;
}

type Draft = { date: string; open: boolean; from: string; to: string; note: string };

export function HolidaysSection({ data, onSaved }: { data: BranchWorkingHours; onSaved(next: BranchWorkingHours): void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/branches/${data.branchId}/working-hours`;
  const policy = useAccountMutation<boolean, BranchWorkingHours>((api, closedOnHolidays) => api.put(`${base}/holiday-policy`, { closedOnHolidays }), SETTINGS_KEYS);
  const save = useAccountMutation<Draft, BranchWorkingHours>((api, d) => {
    const openMinute = d.open && d.from ? timeToMinute(d.from) : null;
    const closeMinute = d.open && d.to ? timeToMinute(d.to) : null;
    return api.put(`${base}/special-days/${d.date}`, { open: d.open, openMinute, closeMinute, note: d.note.trim() || null });
  }, SETTINGS_KEYS);
  const remove = useAccountMutation<string, BranchWorkingHours>((api, date) => api.delete(`${base}/special-days/${date}`), SETTINGS_KEYS);
  if (data.today === undefined) return null;
  const days = data.specialDays ?? [];

  function submit() {
    if (!draft) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return setError('Günü seçin.');
    if (draft.open && (!!draft.from !== !!draft.to)) return setError('Özel saat için açılış ve kapanışı birlikte girin ya da ikisini de boş bırakın.');
    if (draft.open && draft.from && draft.from === draft.to) return setError('Açılış ve kapanış aynı olamaz.');
    setError(null);
    save.mutate(draft, { onSuccess: (r) => { setDraft(null); onSaved(r); } });
  }

  return (
    <Box component="section" aria-label="Resmi tatil ve özel günler" sx={{ mt: 2 }}>
      <Typography variant="subtitle2" gutterBottom>
        Resmi tatil ve özel günler
      </Typography>
      <Alert severity={data.today.closed ? 'warning' : 'info'} sx={{ mb: 1 }}>
        Bugün geçerli saat: <b>{describeDay(data.today)}</b>
        {data.today.holidayName ? ` · ${data.today.holidayName}` : ''}. QR menü, paket, kiosk ve müşteri uygulamasındaki "şu an açık" bu saati kullanır.
      </Alert>
      <ErrorAlert error={policy.error ?? save.error ?? remove.error} />
      {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
      <FormControlLabel
        control={
          <Switch
            checked={!!data.closedOnHolidays}
            disabled={!data.canEdit || policy.isPending}
            onChange={(e) => policy.mutate(e.target.checked, { onSuccess: onSaved })}
          />
        }
        label="Resmi tatillerde kendiliğinden kapalı"
      />
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
        Tatil listesi işletmenin puantaj ayarındaki listedir. Açık bir tatil için aşağıdan "bu tatilde açığız" istisnası yazın.
      </Typography>
      {days.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Önümüzdeki bir yılda tatil ya da özel gün yok.</Typography>
      ) : (
        <Stack spacing={0.5} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {days.map((d) => {
            const special = d.source === 'SPECIAL_OPEN' || d.source === 'SPECIAL_CLOSED';
            return (
              <Stack key={d.date} component="li" direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={500}>{dayLabel(d.date)}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {d.holidayName ?? 'Özel gün'}{d.note ? ` · ${d.note}` : ''}
                  </Typography>
                </Box>
                <Chip size="small" color={d.closed ? 'default' : 'success'} label={describeDay(d)} />
                {data.canEdit && (special ? (
                  <Tooltip title="İstisnayı kaldır">
                    <IconButton size="small" aria-label={`${dayLabel(d.date)} istisnasını kaldır`} disabled={remove.isPending} onClick={() => remove.mutate(d.date, { onSuccess: onSaved })}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                ) : (
                  <Button size="small" onClick={() => setDraft({ date: d.date, open: d.closed, from: '', to: '', note: '' })}>
                    {d.closed ? 'Bu tatilde açığız' : 'Bu gün kapalıyız'}
                  </Button>
                ))}
              </Stack>
            );
          })}
        </Stack>
      )}
      {data.canEdit && !draft && (
        <Button size="small" sx={{ mt: 1 }} onClick={() => setDraft({ date: '', open: false, from: '', to: '', note: '' })}>
          Özel gün ekle
        </Button>
      )}
      {draft && (
        <Box sx={{ mt: 1, p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
            <TextField size="small" type="date" label="Gün" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
            <FormControlLabel control={<Switch checked={draft.open} onChange={(e) => setDraft({ ...draft, open: e.target.checked })} />} label={draft.open ? 'Açık' : 'Kapalı'} />
            {draft.open && (
              <>
                <TextField size="small" type="time" label="Açılış" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': 'Özel gün açılış' } }} />
                <TextField size="small" type="time" label="Kapanış" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': 'Özel gün kapanış' } }} />
              </>
            )}
            <TextField size="small" label="Not" value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
          </Stack>
          {draft.open && (
            <Typography variant="caption" color="text.secondary" component="p">Saat boş kalırsa o günün haftalık saati geçerlidir.</Typography>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
            <Button size="small" variant="contained" onClick={submit} disabled={save.isPending}>İstisnayı kaydet</Button>
            <Button size="small" onClick={() => { setDraft(null); setError(null); }}>Vazgeç</Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
}
