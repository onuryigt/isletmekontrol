import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import type { Leave } from '../../../api/types';
import { ErrorAlert } from '../../../components/common';
import { LEAVE_TYPE_LABEL } from '../../../lib/format';
import { LEAVE_KEYS, leaveLength } from '../../../lib/leaveTerms';
import { useAccountMutation } from '../../../lib/queries';
import { leaveRange } from '../../staff/MyLeavePage';
import { t } from '../../../i18n';

type RevokeTarget = Pick<Leave, 'id' | 'personName' | 'type' | 'startDate' | 'endDate' | 'days'> & Partial<Pick<Leave, 'workDays' | 'startTime' | 'endTime'>>;

/** Onaylı izni iptal eder (kayıt silinmez; neden yazılır, kişiye bildirilir). */
export function RevokeLeaveDialog({ leave, onClose, onDone }: { leave: RevokeTarget | null; onClose(): void; onDone?(message: string): void }) {
  const [note, setNote] = useState('');
  const revoke = useAccountMutation((api, id: string) => api.post(`/leaves/${id}/revoke`, { note: note.trim() }), LEAVE_KEYS);
  if (!leave) return null;
  return (
    <Dialog open onClose={revoke.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Onaylı izni iptal et')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={revoke.error} />
        <Typography sx={{ mb: 1 }}>
          {leave.personName} · {t(LEAVE_TYPE_LABEL[leave.type])} · {leaveRange(leave as Leave)} · {leaveLength(leave as Leave)}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t('İzin kaydı silinmez, iptal edildi olarak kalır. Günler bakiyeye geri döner ve kişiye bildirim gider. Kaldırılan vardiyalar geri gelmez.')}
        </Typography>
        <TextField fullWidth autoFocus label={t('İptal nedeni')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} required />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={revoke.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          color="error"
          disabled={note.trim().length < 3 || revoke.isPending}
          onClick={() => revoke.mutate(leave.id, { onSuccess: () => { onDone?.(t('İzin iptal edildi.')); onClose(); } })}
        >
          {t('İzni iptal et')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
