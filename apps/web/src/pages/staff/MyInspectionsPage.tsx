/**
 * Denetimlerim, personel ekranı (44. aşama). Denetçi ya da vardiya
 * sorumlusu kendisine atanmış ya da şubesinde açık olan denetimleri görür,
 * yeni bir denetim başlatır ve soruları telefonda yanıtlar: evet / hayır,
 * 1–5 puan, ölçüm, not ve kameradan fotoğraf.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Button, Card, CardActionArea, CardContent, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { InspectionFill } from '../../components/inspections/InspectionFill';
import { StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { answerText, INSPECTION_INVALIDATE, INSPECTION_PATHS, type InspectionRow, pctText, resultStatus, staffInspectionPath, useInspection, useMyInspections } from '../../lib/inspections';
import { useAccountMutation } from '../../lib/queries';
import { StaffShell } from './StaffShell';

function Row({ r }: { r: InspectionRow }) {
  const navigate = useNavigate();
  const st = resultStatus(r);
  const open = r.status === 'PLANNED' || r.status === 'IN_PROGRESS';
  return (
    <Card>
      <CardActionArea onClick={() => navigate(staffInspectionPath(r.id))} aria-label={`${r.formName}, ${r.branchName}`}>
        <CardContent sx={{ py: 1.5 }}>
          <Stack direction="row" justifyContent="space-between" spacing={1} alignItems="flex-start">
            <div>
              <Typography fontWeight={600}>{r.formName}</Typography>
              <Typography variant="body2" color="text.secondary">
                {r.branchName} · {fmtDate(r.plannedDay)}
                {open && r.dueAt ? ` · son ${fmtDateTime(r.dueAt)}` : ''}
              </Typography>
              {open ? (
                <Typography variant="caption" color="text.secondary">
                  {r.answeredCount} / {r.questionCount} soru yanıtlandı
                </Typography>
              ) : (
                r.status === 'COMPLETED' && (
                  <Typography variant="caption" color="text.secondary">
                    {pctText(r.scorePct)} · {r.failedCount} uygunsuz madde
                  </Typography>
                )
              )}
            </div>
            <StatusBadge status={st.status} label={st.label} />
          </Stack>
        </CardContent>
      </CardActionArea>
    </Card>
  );
}

function StartDialog({ data, onClose }: { data: NonNullable<ReturnType<typeof useMyInspections>['data']>; onClose(): void }) {
  const navigate = useNavigate();
  const [branchId, setBranchId] = useState(data.branches.length === 1 ? data.branches[0].id : '');
  const [formId, setFormId] = useState('');
  const branch = data.branches.find((b) => b.id === branchId);
  const forms = data.forms.filter((f) => !branch || f.businessIds.length === 0 || f.businessIds.includes(branch.businessId));
  const start = useAccountMutation((api, body: object) => api.post<{ id: string }>('/inspections', body), INSPECTION_INVALIDATE);
  const valid = !!branchId && forms.some((f) => f.id === formId);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Denetim başlat</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} required fullWidth>
            {data.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label="Form" value={forms.some((f) => f.id === formId) ? formId : ''} onChange={(e) => setFormId(e.target.value)} required fullWidth disabled={!branchId}>
            {forms.map((f) => (
              <MenuItem key={f.id} value={f.id}>
                {f.name} · {f.questionCount} soru
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={start.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!valid || start.isPending} onClick={() => start.mutate({ branchId, formId, start: true }, { onSuccess: (r) => navigate(staffInspectionPath(r.id)) })}>
          Başlat
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function MyInspectionsPage() {
  const my = useMyInspections();
  const [starting, setStarting] = useState(false);
  const d = my.data;
  return (
    <StaffShell title="Denetimlerim">
      <ErrorAlert error={my.error} />
      {my.isPending ? (
        <Loading />
      ) : d ? (
        <Stack spacing={2}>
          {d.branches.length > 0 && d.forms.length > 0 && (
            <Button variant="contained" size="large" startIcon={<AddIcon />} onClick={() => setStarting(true)}>
              Denetim başlat
            </Button>
          )}
          <Typography variant="subtitle2">Açık denetimler</Typography>
          {d.open.length === 0 ? (
            <EmptyState title="Açık denetim yok" text="Size atanan ya da şubenizde planlanan denetimler burada görünür." />
          ) : (
            <Stack spacing={1} aria-label="Açık denetimler">
              {d.open.map((r) => (
                <Row key={r.id} r={r} />
              ))}
            </Stack>
          )}
          {d.recent.length > 0 && (
            <>
              <Typography variant="subtitle2">Son tamamlananlar</Typography>
              <Stack spacing={1} aria-label="Son denetimler">
                {d.recent.map((r) => (
                  <Row key={r.id} r={r} />
                ))}
              </Stack>
            </>
          )}
        </Stack>
      ) : null}
      {starting && d && <StartDialog data={d} onClose={() => setStarting(false)} />}
    </StaffShell>
  );
}

export function MyInspectionPage() {
  const { id } = useParams<{ id: string }>();
  const q = useInspection(id);
  const [done, setDone] = useState<string | null>(null);
  const d = q.data;
  const open = d && (d.status === 'PLANNED' || d.status === 'IN_PROGRESS');
  return (
    <StaffShell title={d?.formName ?? 'Denetim'} back={INSPECTION_PATHS.staff}>
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading />
      ) : d ? (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {d.branchName} · {fmtDate(d.plannedDay)} · geçme eşiği %{d.passPct}
          </Typography>
          {done && <Alert severity="success">{done}</Alert>}
          {open && d.canPerform ? (
            <InspectionFill
              inspection={d}
              onCompleted={(r) => setDone(`Denetim tamamlandı: ${pctText(r.scorePct)}, ${r.passed ? 'geçti' : 'kaldı'}.${r.taskId ? ' Uygunsuz maddeler için şubeye düzeltici görev açıldı.' : ''}`)}
            />
          ) : open ? (
            <Alert severity="info">Bu denetim başka bir denetçiye atanmış.</Alert>
          ) : (
            <Stack spacing={1}>
              <Card>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="h5">{pctText(d.scorePct)}</Typography>
                    <StatusBadge {...resultStatus(d)} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {d.failedCount} uygunsuz madde{d.criticalFailed ? `, ${d.criticalFailed} kritik` : ''}
                    {d.completedAt ? ` · ${fmtDateTime(d.completedAt)}` : ''}
                  </Typography>
                </CardContent>
              </Card>
              {d.answers
                .filter((a) => a.passed === false)
                .map((a) => (
                  <Card key={a.id} variant="outlined">
                    <CardContent sx={{ py: 1.25 }}>
                      <Typography variant="body2" fontWeight={500}>
                        {a.sortOrder}. {a.text}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {answerText(a)}
                        {a.note ? ` · ${a.note}` : ''}
                      </Typography>
                    </CardContent>
                  </Card>
                ))}
            </Stack>
          )}
        </Stack>
      ) : null}
    </StaffShell>
  );
}
