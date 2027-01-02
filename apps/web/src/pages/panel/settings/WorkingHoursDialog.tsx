/**
 * Şubenin haftalık çalışma saatleri (54. aşama): gün gün açılış, kapanış ya
 * da kapalı. Gece yarısını geçen kapanış ertesi güne sayılır. İş günü kesim
 * saati aynı pencerede gösterilir (öneriyle); değişikliği satış raporlarının
 * iş günü ayarından yapılır. Ciro hedefi tanımlıysa açılış-kapanış saati
 * oradan da güncellenir.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { BranchWorkingHours, WorkingDay } from '../../../api/phase54';
import { ErrorAlert, Loading } from '../../../components/common';
import { SETTINGS_KEYS, useBranchWorkingHours } from '../../../lib/phase54';
import { useAccountMutation } from '../../../lib/queries';
import { HolidaysSection } from './HolidaysSection';
import { daysFromRows, type Row, rowsFromDays, WorkingHoursRows } from './WorkingHoursRows';
import { t } from '../../../i18n';

export { daysFromRows, rowsFromDays };

export function WorkingHoursDialog({ branchId, onClose }: { branchId: string; onClose(): void }) {
  const hours = useBranchWorkingHours(branchId);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('Çalışma saatleri|şube')}{hours.data ? `: ${hours.data.branchName}` : ''}</DialogTitle>
      {hours.isPending ? (
        <DialogContent>
          <Loading rows={4} />
        </DialogContent>
      ) : hours.data ? (
        <WorkingHoursForm data={hours.data} onClose={onClose} onSaving={setSaving} />
      ) : (
        <DialogContent>
          <ErrorAlert error={hours.error} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function WorkingHoursForm({ data, onClose, onSaving }: { data: BranchWorkingHours; onClose(): void; onSaving(on: boolean): void }) {
  const [rows, setRows] = useState<Row[]>(() => rowsFromDays(data.days));
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BranchWorkingHours | null>(null);
  const [holiday, setHoliday] = useState<BranchWorkingHours | null>(null);
  useEffect(() => setHoliday(null), [data]);
  useEffect(() => setRows(rowsFromDays(data.days)), [data]);
  const save = useAccountMutation<WorkingDay[], BranchWorkingHours>((api, days) => api.put(`/branches/${data.branchId}/working-hours`, { days }), SETTINGS_KEYS);
  useEffect(() => {
    onSaving(save.isPending);
    return () => onSaving(false);
  }, [onSaving, save.isPending]);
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
        <WorkingHoursRows rows={rows} disabled={!data.canEdit} onChange={setRows} />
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
        <Button onClick={onClose} disabled={save.isPending}>{result ? t('Kapat') : t('Vazgeç')}</Button>
        {data.canEdit && (
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            {t('Kaydet')}
          </Button>
        )}
      </DialogActions>
    </>
  );
}
