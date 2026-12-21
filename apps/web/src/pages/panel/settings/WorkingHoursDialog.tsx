/**
 * Şubenin haftalık çalışma saatleri (54. aşama): gün gün açılış, kapanış ya
 * da kapalı. Gece yarısını geçen kapanış ertesi güne sayılır. İş günü kesim
 * saati aynı pencerede gösterilir (öneriyle); değişikliği satış raporlarının
 * iş günü ayarından yapılır. Ciro hedefi tanımlıysa açılış-kapanış saati
 * oradan da güncellenir.
 */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { BranchWorkingHours, WorkingDay } from '../../../api/phase54';
import { ErrorAlert, Loading } from '../../../components/common';
import { minuteToTime, SETTINGS_KEYS, timeToMinute, useBranchWorkingHours, WEEKDAY_LABELS } from '../../../lib/phase54';
import { useAccountMutation } from '../../../lib/queries';
import { HolidaysSection } from './HolidaysSection';
import { t } from '../../../i18n';

type Row = { weekday: number; closed: boolean; open: string; close: string };

export function rowsFromDays(days: WorkingDay[]): Row[] {
  return [...days].sort((a, b) => a.weekday - b.weekday).map((d) => ({ weekday: d.weekday, closed: d.closed, open: minuteToTime(d.openMinute), close: minuteToTime(d.closeMinute) }));
}

/** Satırları doğrular; hatasızsa sunucuya gidecek günleri döner. */
export function daysFromRows(rows: Row[]): { days: WorkingDay[] } | { error: string } {
  const days: WorkingDay[] = [];
  for (const r of rows) {
    const open = timeToMinute(r.open);
    const close = timeToMinute(r.close);
    if (!r.closed) {
      if (open === null || close === null) return { error: t('{WEEKDAY_LABELS} için saatleri SS:DD biçiminde yazın.', { WEEKDAY_LABELS: WEEKDAY_LABELS[r.weekday] }) };
      if (open === close) return { error: t('{WEEKDAY_LABELS} için açılış ve kapanış aynı olamaz.', { WEEKDAY_LABELS: WEEKDAY_LABELS[r.weekday] }) };
    }
    days.push({ weekday: r.weekday, closed: r.closed, openMinute: open ?? 540, closeMinute: close ?? 1380 });
  }
  return { days };
}

export function WorkingHoursDialog({ branchId, onClose }: { branchId: string; onClose(): void }) {
  const hours = useBranchWorkingHours(branchId);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('Çalışma saatleri|şube')}{hours.data ? `: ${hours.data.branchName}` : ''}</DialogTitle>
      {hours.isPending ? (
        <DialogContent>
          <Loading rows={4} />
        </DialogContent>
      ) : hours.data ? (
        <WorkingHoursForm data={hours.data} onClose={onClose} />
      ) : (
        <DialogContent>
          <ErrorAlert error={hours.error} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function WorkingHoursForm({ data, onClose }: { data: BranchWorkingHours; onClose(): void }) {
  const [rows, setRows] = useState<Row[]>(() => rowsFromDays(data.days));
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BranchWorkingHours | null>(null);
  const [holiday, setHoliday] = useState<BranchWorkingHours | null>(null);
  useEffect(() => setHoliday(null), [data]);
  useEffect(() => setRows(rowsFromDays(data.days)), [data]);
  const save = useAccountMutation<WorkingDay[], BranchWorkingHours>((api, days) => api.put(`/branches/${data.branchId}/working-hours`, { days }), SETTINGS_KEYS);
  const edit = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const view = result ?? data;

  function submit() {
    const parsed = daysFromRows(rows);
    if ('error' in parsed) return setError(parsed.error);
    setError(null);
    save.mutate(parsed.days, { onSuccess: (r) => setResult(r) });
  }

  return (
    <>
      <DialogContent>
        <ErrorAlert error={save.error} />
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        {result && (
          <Alert severity="success" sx={{ mb: 2 }}>
            {t('Çalışma saatleri kaydedildi.')}{result.salesTargetSynced ? ' ' + t('Ciro hedefinin açılış ve kapanış saati de güncellendi.') : ''}
          </Alert>
        )}
        {!data.configured && !result && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {data.salesTarget ? t('Bu şubenin çalışma saatleri henüz girilmedi. Aşağıdaki öneri ciro hedefindeki saatlerden geliyor.') : t('Bu şubenin çalışma saatleri henüz girilmedi. Aşağıdaki öneri varsayılan saatlerden geliyor.')}
          </Alert>
        )}
        <Stack spacing={1}>
          {rows.map((r, i) => (
            <Stack key={r.weekday} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
              <Typography sx={{ width: 100, fontWeight: 500 }}>{t(WEEKDAY_LABELS[r.weekday])}</Typography>
              <TextField
                size="small"
                label={t('Açılış')}
                type="time"
                value={r.open}
                disabled={r.closed || !data.canEdit}
                onChange={(e) => edit(i, { open: e.target.value })}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': t('{WEEKDAY_LABELS} açılış', { WEEKDAY_LABELS: WEEKDAY_LABELS[r.weekday] }) } }}
              />
              <TextField
                size="small"
                label={t('Kapanış')}
                type="time"
                value={r.close}
                disabled={r.closed || !data.canEdit}
                onChange={(e) => edit(i, { close: e.target.value })}
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': t('{WEEKDAY_LABELS} kapanış', { WEEKDAY_LABELS: WEEKDAY_LABELS[r.weekday] }) } }}
              />
              <FormControlLabel
                control={<Checkbox checked={r.closed} disabled={!data.canEdit} onChange={(e) => edit(i, { closed: e.target.checked })} />}
                label={t('Kapalı')}
              />
              {!r.closed && (timeToMinute(r.close) ?? 0) <= (timeToMinute(r.open) ?? 0) && (
                <Typography variant="caption" color="text.secondary">
                  {t('ertesi gün kapanır')}
                </Typography>
              )}
            </Stack>
          ))}
        </Stack>
        <Box sx={{ mt: 2, p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
          <Typography variant="body2">
            {t('İş günü kesim saati:')}{' '}<b>{view.dayCutoffHour === null ? t('otomatik (ciro hedefi saatlerinden)') : `${String(view.dayCutoffHour).padStart(2, '0')}:00`}</b>
            {view.suggestedCutoffHour !== null && view.suggestedCutoffHour !== view.dayCutoffHour && (
              <>{' · '}{t('Bu saatlere göre önerilen: {saat}', { saat: `${String(view.suggestedCutoffHour).padStart(2, '0')}:00` })}</>
            )}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('Gece yarısından sonraki satışların hangi güne yazılacağını belirler.')}{' '}
            <Link component={RouterLink} to="/panel/satis-raporlari/is-gunu">
              {t('İş günü ayarı')}
            </Link>
          </Typography>
        </Box>
        <HolidaysSection data={holiday ?? data} onSaved={setHoliday} />
        {!data.canEdit && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t('Bu şubenin saatlerini değiştirme yetkiniz yok.')}
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{result ? t('Kapat') : t('Vazgeç')}</Button>
        {data.canEdit && (
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            {t('Kaydet')}
          </Button>
        )}
      </DialogActions>
    </>
  );
}
