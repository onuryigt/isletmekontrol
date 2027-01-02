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
import { InspectionAppeals } from '../../components/inspections/InspectionAppeals';
import { BranchResponse, InspectionSignatures } from '../../components/inspections/InspectionResponses';
import { InspectionFill } from '../../components/inspections/InspectionFill';
import { StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { answerText, INSPECTION_INVALIDATE, INSPECTION_PATHS, type InspectionRow, pctText, resultStatus, staffInspectionPath, useInspection, useMyInspections } from '../../lib/inspections';
import { useAccountMutation, useAttendanceMe } from '../../lib/queries';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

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
                {open && r.dueAt ? ` · ${t('son {zaman}|teslim', { zaman: fmtDateTime(r.dueAt) })}` : ''}
              </Typography>
              {open ? (
                <Typography variant="caption" color="text.secondary">
                  {t('{yanitlanan} / {toplam} soru yanıtlandı', { yanitlanan: r.answeredCount, toplam: r.questionCount })}
                </Typography>
              ) : (
                r.status === 'COMPLETED' && (
                  <Typography variant="caption" color="text.secondary">
                    {pctText(r.scorePct)} · {t('{n} uygunsuz madde', { n: r.failedCount })}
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
  const attendance = useAttendanceMe(data.branches.length > 1);
  const [chosen, setBranchId] = useState('');
  const [chosenForm, setFormId] = useState('');
  const preferred = attendance.data?.open?.branchId ?? attendance.data?.suggestedBranchId;
  const branch = data.branches.length === 1 ? data.branches[0] : data.branches.find(b => b.id === (chosen || preferred));
  const branchId = branch?.id ?? '';
  const forms = data.forms.filter((f) => branch && (f.businessIds.length === 0 || f.businessIds.includes(branch.businessId)));
  const formId = forms.length === 1 ? forms[0].id : forms.find(f => f.id === chosenForm)?.id ?? '';
  const start = useAccountMutation((api, body: object) => api.post<{ id: string }>('/inspections', body), INSPECTION_INVALIDATE);
  const valid = !!branchId && forms.some((f) => f.id === formId);
  return (
    <Dialog open onClose={start.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t('Denetim başlat')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {data.branches.length === 1 ? <Typography>{t('Şube · {sube}', { sube: branch?.name ?? '' })}</Typography> :
          <TextField select size="small" label={t('Şube')} value={branchId} onChange={(e) => { setBranchId(e.target.value); setFormId(''); }} required fullWidth>
            {data.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>}
          {branch && !forms.length && <Alert severity="info">{t('Bu şube için kullanılabilir denetim formu yok.')}</Alert>}
          <TextField select size="small" label={t('Form')} value={formId} onChange={(e) => { setBranchId(branchId); setFormId(e.target.value); }} required fullWidth disabled={!branchId || !forms.length}>
            {forms.map((f) => (
              <MenuItem key={f.id} value={f.id}>
                {f.name} · {t('{n} soru', { n: f.questionCount })}
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={start.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={start.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={!valid || start.isPending} onClick={() => start.mutate({ branchId, formId, start: true }, { onSuccess: (r) => navigate(staffInspectionPath(r.id)) })}>
          {t('Başlat')}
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
    <StaffShell title={t('Denetimlerim')}>
      <ErrorAlert error={my.error} />
      {my.isPending ? (
        <Loading />
      ) : d ? (
        <Stack spacing={2}>
          {d.branches.length > 0 && d.forms.length > 0 && (
            <Button variant="contained" size="large" startIcon={<AddIcon />} onClick={() => setStarting(true)}>
              {t('Denetim başlat')}
            </Button>
          )}
          <Typography variant="subtitle2">{t('Açık denetimler')}</Typography>
          {d.open.length === 0 ? (
            <EmptyState title={t('Açık denetim yok')} text={t('Size atanan ya da şubenizde planlanan denetimler burada görünür.')} />
          ) : (
            <Stack spacing={1} aria-label={t('Açık denetimler')}>
              {d.open.map((r) => (
                <Row key={r.id} r={r} />
              ))}
            </Stack>
          )}
          {d.recent.length > 0 && (
            <>
              <Typography variant="subtitle2">{t('Son tamamlananlar')}</Typography>
              <Stack spacing={1} aria-label={t('Son denetimler')}>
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
    <StaffShell title={d?.formName ?? t('Denetim')} back={INSPECTION_PATHS.staff}>
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading />
      ) : d ? (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {d.branchName} · {fmtDate(d.plannedDay)} · {t('geçme eşiği %{oran}', { oran: d.passPct })}
          </Typography>
          {done && <Alert severity="success">{done}</Alert>}
          {open && d.canPerform ? (
            <InspectionFill
              inspection={d}
              onCompleted={(r) => setDone((r.passed ? t('Denetim tamamlandı: {puan}, geçti.', { puan: pctText(r.scorePct) }) : t('Denetim tamamlandı: {puan}, kaldı.', { puan: pctText(r.scorePct) })) + (r.taskId ? ` ${t('Uygunsuz maddeler için şube ekibine düzeltici görev açıldı.')}` : ''))}
            />
          ) : open ? (
            <Alert severity="info">{t('Bu denetim başka bir denetçiye atanmış.')}</Alert>
          ) : (
            <Stack spacing={1}>
              <Card>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="h5">{pctText(d.scorePct)}</Typography>
                    <StatusBadge {...resultStatus(d)} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {d.criticalFailed ? t('{n} uygunsuz madde, {kritik} kritik', { n: d.failedCount, kritik: d.criticalFailed }) : t('{n} uygunsuz madde', { n: d.failedCount })}
                    {d.completedAt ? ` · ${fmtDateTime(d.completedAt)}` : ''}
                  </Typography>
                </CardContent>
              </Card>
              <InspectionAppeals d={d} />
              <InspectionSignatures d={d} />
              {d.answers
                .filter((a) => a.passed === false || a.response || a.branchPhotos?.length)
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
                      <BranchResponse d={d} a={a} />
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
