import WarningIcon from '@mui/icons-material/WarningAmber';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import type { Leave } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { LEAVE_TYPE_LABEL } from '../../lib/format';
import { useAccountMutation, useLeaves } from '../../lib/queries';
import { LeaveStatusChip, leaveRange } from '../staff/MyLeavePage';

type Deciding = { leave: Leave; decision: 'APPROVED' | 'REJECTED' };

export function LeavesPanelPage() {
  const [tab, setTab] = useState<'PENDING' | 'ALL'>('PENDING');
  const leaves = useLeaves(tab === 'PENDING' ? 'PENDING' : undefined);
  const [deciding, setDeciding] = useState<Deciding | null>(null);
  const list = leaves.data ?? [];

  return (
    <>
      <PageHeader title="İzinler" subtitle="Ekibinizin izin talepleri. Onaylanan günlere vardiya yazılamaz." />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab value="PENDING" label="Bekleyen" />
        <Tab value="ALL" label="Tümü" />
      </Tabs>
      <ErrorAlert error={leaves.error} />
      {leaves.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title={tab === 'PENDING' ? 'Bekleyen talep yok' : 'Talep yok'} />
      ) : (
        <Stack spacing={1.5}>
          {list.map((l) => (
            <Card key={l.id} component="section" aria-label={`${l.personName} izin talebi`}>
              <CardContent>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <div>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography fontWeight={700}>{l.personName}</Typography>
                      <LeaveStatusChip leave={l} />
                    </Stack>
                    <Typography>
                      {LEAVE_TYPE_LABEL[l.type]} · {leaveRange(l)}
                    </Typography>
                    {l.note && (
                      <Typography variant="body2" color="text.secondary">
                        “{l.note}”
                      </Typography>
                    )}
                    {l.decisionNote && (
                      <Typography variant="body2" color="text.secondary">
                        Yanıt: {l.decisionNote}
                      </Typography>
                    )}
                  </div>
                  {l.canDecide && (
                    <Stack direction="row" spacing={1}>
                      <Button variant="outlined" color="error" onClick={() => setDeciding({ leave: l, decision: 'REJECTED' })}>
                        Reddet
                      </Button>
                      <Button variant="contained" color="success" onClick={() => setDeciding({ leave: l, decision: 'APPROVED' })}>
                        Onayla
                      </Button>
                    </Stack>
                  )}
                </Stack>
                {!!l.shiftConflicts && l.status === 'PENDING' && (
                  <Alert severity="warning" icon={<WarningIcon />} sx={{ mt: 1.5 }}>
                    Bu tarihlerde {l.shiftConflicts} vardiyası var. Onaylarsanız vardiya planını da düzenleyin.
                  </Alert>
                )}
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}
      {deciding && <DecideDialog deciding={deciding} onClose={() => setDeciding(null)} />}
    </>
  );
}

function DecideDialog({ deciding, onClose }: { deciding: Deciding; onClose(): void }) {
  const [note, setNote] = useState('');
  const decide = useAccountMutation(
    (api, body: object) => api.post(`/leaves/${deciding.leave.id}/decide`, body),
    ['leaves', 'leaves-mine'],
  );
  const approve = deciding.decision === 'APPROVED';
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{approve ? 'İzni onayla' : 'İzni reddet'}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={decide.error} />
        <Typography sx={{ mb: 2 }}>
          {deciding.leave.personName} · {LEAVE_TYPE_LABEL[deciding.leave.type]} · {leaveRange(deciding.leave)}
        </Typography>
        <TextField fullWidth label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          color={approve ? 'success' : 'error'}
          disabled={decide.isPending}
          onClick={() => decide.mutate({ decision: deciding.decision, note: note.trim() || undefined }, { onSuccess: onClose })}
        >
          {approve ? 'Onayla' : 'Reddet'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
