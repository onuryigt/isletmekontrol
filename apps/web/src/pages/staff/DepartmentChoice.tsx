/** Girişten sonra "bugün hangi bölümdesiniz": uygulamadan, kiosk QR'ından ya da satış terminalinden giren herkes için aynı yer. */
import { Alert, Box, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { ApiError } from '../../api/client';
import type { AttendanceMe, AttendanceRecord } from '../../api/types';
import { errorText } from '../../components/common';
import { t } from '../../i18n';
import { DEPARTMENT_CHOICE_MS } from '../../lib/departments';
import { useAccountMutation } from '../../lib/queries';

export function DepartmentChoice({ me }: { me: AttendanceMe | undefined }) {
  const open = me?.open;
  const departments = me?.branches.find((b) => b.id === open?.branchId)?.departments ?? [];
  const save = useAccountMutation((api, departmentId: string | null) => api.post<AttendanceRecord>('/attendance/department', { departmentId }), ['attendance-me', 'attendance']);
  const endsAt = open ? new Date(open.clockInAt).getTime() + DEPARTMENT_CHOICE_MS : 0;
  // Süre dolunca seçim kendiliğinden kapanır; sayfa açık kalsa da eski düğme durmaz.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const left = endsAt - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(timer);
  }, [endsAt]);
  if (!open || open.missingClockOut) return null;
  const closed = Math.max(now, Date.now()) >= endsAt || (save.error instanceof ApiError && save.error.code === 'DEPARTMENT_CHOICE_CLOSED');
  if (closed || !departments.length) {
    return (
      <>
        {closed && save.error && <Alert severity="info" sx={{ mt: 2, textAlign: 'start' }}>{errorText(save.error)}</Alert>}
        {open.departmentName && <Typography sx={{ mt: 1.5 }}>{t('Bölümünüz: {ad}', { ad: open.departmentName })}</Typography>}
      </>
    );
  }
  const value = save.isPending ? save.variables : (open.departmentId ?? null);
  return (
    <Box sx={{ mt: 2 }} role="group" aria-labelledby="bolum-secimi">
      <Typography id="bolum-secimi" fontWeight={600}>
        {t('Bugün hangi bölümde çalışıyorsunuz?')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Girişten sonraki 10 dakika içinde seçebilirsiniz.')}
      </Typography>
      <ToggleButtonGroup exclusive value={value} disabled={save.isPending} onChange={(_, id: string | null) => save.mutate(id)} sx={{ flexWrap: 'wrap', justifyContent: 'center' }}>
        {departments.map((d) => (
          <ToggleButton key={d.id} value={d.id} sx={{ minHeight: 48, px: 2, textTransform: 'none', overflowWrap: 'anywhere' }}>
            {d.name}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {save.error && (
        <Alert severity="error" sx={{ mt: 1, textAlign: 'start' }}>
          {errorText(save.error)}
        </Alert>
      )}
      <Typography variant="body2" color="text.secondary" role="status" sx={{ mt: 0.5 }}>
        {save.isPending ? t('Kaydediliyor…') : open.departmentName ? t('Bölümünüz: {ad}', { ad: open.departmentName }) : ''}
      </Typography>
    </Box>
  );
}
