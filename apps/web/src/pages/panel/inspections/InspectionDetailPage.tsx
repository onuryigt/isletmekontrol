/**
 * Denetim ayrıntısı. Açık denetimi yapabilen kişi soruları burada yanıtlar
 * (telefondakiyle aynı ekran). Tamamlanan denetimde puan, bölümler, önceki
 * denetimle fark, soru soru yanıtlar, notlar, fotoğraflar ve düzeltici
 * görevler görünür. Yeniden açma, iptal ve arşiv gerekçe ya da onayla yapılır.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintIcon from '@mui/icons-material/PrintOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { NeedFromSourceButton } from '../training/NeedFromSourceButton';
import { InspectionFill, PhotoThumb } from '../../../components/inspections/InspectionFill';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import {
  answerText,
  deltaText,
  groupBySection,
  INSPECTION_INVALIDATE,
  INSPECTION_PATHS,
  type InspectionAnswer,
  type InspectionDetail,
  pctText,
  useAuditors,
  useInspection,
} from '../../../lib/inspections';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { DayField, numCell, ReasonDialog, ResultBadge, todayKey } from './common';

function TaskDialog({ inspection, answer, onClose }: { inspection: InspectionDetail; answer: InspectionAnswer; onClose(): void }) {
  const { api, accountId } = useSession();
  const people = useQuery({ queryKey: ['inspection-people', accountId, inspection.id], queryFn: () => api.get<{ id: string; name: string; roleName: string }[]>(`/inspections/${inspection.id}/people`) });
  const [title, setTitle] = useState(`Düzelt: ${answer.text}`.slice(0, 160));
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [urgent, setUrgent] = useState(answer.critical);
  const [photoRequired, setPhotoRequired] = useState(answer.photoRule !== 'NONE');
  const create = useAccountMutation((a, body: Record<string, unknown>) => a.post(`/inspections/${inspection.id}/answers/${answer.id}/task`, body), INSPECTION_INVALIDATE);
  const submit = () =>
    create.mutate(
      { title: title.trim(), assigneeId: assigneeId || null, dueAt: dueDay ? new Date(`${dueDay}T23:59:00`).toISOString() : null, urgent, photoRequired },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Düzeltici görev</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {answer.sortOrder}. {answer.text} · Yanıt: {answerText(answer)}
            {answer.note ? ` · Not: ${answer.note}` : ''}
          </Typography>
          <TextField size="small" label="Görev başlığı" value={title} onChange={(e) => setTitle(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 160 } }} />
          <TextField select size="small" label="Kime" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} fullWidth helperText="Kişi seçilmezse şubedeki ekibe görev olarak açılır.">
            <MenuItem value="">Şube ekibi</MenuItem>
            {(people.data ?? []).map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name} · {p.roleName}
              </MenuItem>
            ))}
          </TextField>
          <DayField label="Son gün" value={dueDay} onChange={setDueDay} min={todayKey()} fullWidth />
          <Typography variant="caption" color="text.secondary">
            Son gün boş bırakılırsa formda tanımlı görev süresi kullanılır.
          </Typography>
          <FormControlLabel control={<Switch checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />} label="Acil" />
          <FormControlLabel control={<Switch checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />} label="Tamamlarken fotoğraf istensin" />
          <ErrorAlert error={create.error ?? people.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={create.isPending || title.trim().length < 3}>
          Görevi aç
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PlanDialog({ inspection, onClose }: { inspection: InspectionDetail; onClose(): void }) {
  const [plannedDay, setPlannedDay] = useState(inspection.plannedDay);
  const [auditorId, setAuditorId] = useState(inspection.auditorId ?? '');
  const auditors = useAuditors(inspection.branchId);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.patch(`/inspections/${inspection.id}`, body), INSPECTION_INVALIDATE);
  const planned = inspection.status === 'PLANNED';
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Planı değiştir</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {planned && <DayField label="Denetim günü" value={plannedDay} onChange={setPlannedDay} min={todayKey()} fullWidth />}
          <TextField select size="small" label="Denetçi" value={auditorId} onChange={(e) => setAuditorId(e.target.value)} fullWidth>
            <MenuItem value="">Atanmadı</MenuItem>
            {(auditors.data ?? []).map((a) => (
              <MenuItem key={a.id} value={a.id}>
                {a.name} · {a.roleName}
              </MenuItem>
            ))}
          </TextField>
          <ErrorAlert error={save.error ?? auditors.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate({ ...(planned ? { plannedDay } : {}), auditorId: auditorId || null }, { onSuccess: onClose })}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Tamamlanan ya da iptal edilen denetimin sonucu. */
function Result({ d, onTask }: { d: InspectionDetail; onTask(a: InspectionAnswer): void }) {
  const groups = groupBySection(d.answers);
  const delta = d.previous && d.scorePct !== null && d.previous.scorePct !== null ? Math.round((d.scorePct - d.previous.scorePct) * 10) / 10 : null;
  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label="Puan"
            value={pctText(d.status === 'COMPLETED' ? d.scorePct : d.live.pct)}
            change={deltaText(delta)}
            trend={delta === null ? 'neutral' : delta >= 0 ? 'good' : 'bad'}
            note={d.previous ? `önceki denetim ${fmtDate(d.previous.plannedDay)}: ${pctText(d.previous.scorePct)}` : `eşik %${d.passPct}`}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Kazanılan puan" value={`${d.earned.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} / ${d.possible.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}`} note={`${d.questionCount} soru`} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Uygunsuz madde" value={d.failedCount} note={d.criticalFailed ? `${d.criticalFailed} kritik` : 'Kritik yok'} trend={d.criticalFailed ? 'bad' : 'neutral'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Düzeltici görev" value={d.taskCount ? `${d.openTaskCount} açık / ${d.taskCount}` : '–'} note={d.taskCount ? 'Görevler ekranında' : 'Açılmadı'} />
        </Grid>
      </Grid>
      {d.sections.length > 1 && (
        <SectionCard title="Bölümler">
          <Stack spacing={1.25}>
            {d.sections.map((s) => (
              <div key={s.name}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2">{s.name}</Typography>
                  <Typography variant="body2" sx={numCell}>
                    {pctText(s.pct)} · {s.failed} uygunsuz
                  </Typography>
                </Stack>
                {s.pct !== null && <Meter value={s.pct} max={100} label={`${s.name}: ${pctText(s.pct)}`} height={6} />}
              </div>
            ))}
          </Stack>
        </SectionCard>
      )}
      {groups.map((g) => (
        <TableContainer key={g.name} component={Card}>
          <Table size="small" aria-label={`${g.name} yanıtları`}>
            <TableHead>
              <TableRow>
                <TableCell colSpan={2}>
                  <Typography variant="subtitle2">{g.name}</Typography>
                </TableCell>
                <TableCell>Yanıt</TableCell>
                <TableCell align="right">Puan</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Not ve fotoğraf</TableCell>
                <TableCell>Düzeltici görev</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {g.rows.map((a) => (
                <TableRow key={a.id} sx={a.passed === false ? { bgcolor: 'action.hover' } : undefined}>
                  <TableCell sx={{ ...numCell, width: 32, verticalAlign: 'top' }}>{a.sortOrder}.</TableCell>
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    {a.text}
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      {a.critical && <StatusBadge status="critical" label="Kritik" />}
                      {a.previousPassed === false && a.passed === false && <StatusBadge status="behind" label="Tekrarlayan" />}
                    </Stack>
                  </TableCell>
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    {a.passed === false ? <StatusBadge status="behind" label={answerText(a)} /> : a.passed === true ? <StatusBadge status="ahead" label={answerText(a)} /> : <Typography variant="body2">{answerText(a)}</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, verticalAlign: 'top' }}>
                    {a.earned === null ? '–' : `${a.earned.toLocaleString('tr-TR', { maximumFractionDigits: 2 })} / ${a.possible}`}
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, verticalAlign: 'top', maxWidth: 320 }}>
                    {a.note && <Typography variant="body2">{a.note}</Typography>}
                    {a.photos.length > 0 && (
                      <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                        {a.photos.map((p, i) => (
                          <PhotoThumb key={p.id} inspectionId={d.id} photoId={p.id} label={`${a.sortOrder}. soru fotoğraf ${i + 1}`} />
                        ))}
                      </Stack>
                    )}
                    {!a.note && a.photos.length === 0 && '–'}
                  </TableCell>
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    {a.task ? (
                      <Box>
                        <StatusBadge status={a.task.status === 'DONE' ? 'ahead' : a.task.urgent ? 'critical' : 'info'} label={a.task.status === 'DONE' ? 'Tamamlandı' : a.task.urgent ? 'Açık, acil' : 'Açık'} />
                        <Typography variant="caption" color="text.secondary" display="block">
                          {a.task.assigneeName ?? 'Şube ekibi'}
                          {a.task.dueAt ? ` · son ${fmtDateTime(a.task.dueAt)}` : ''}
                        </Typography>
                      </Box>
                    ) : a.passed === false && d.canManage && d.status === 'COMPLETED' ? (
                      <Button size="small" onClick={() => onTask(a)} aria-label={`${a.sortOrder}. soru için görev aç`}>
                        Görev aç
                      </Button>
                    ) : (
                      '–'
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ))}
    </Stack>
  );
}

export function InspectionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = useInspection(id);
  const d = q.data;
  const [dialog, setDialog] = useState<'reopen' | 'cancel' | 'archive' | 'plan' | null>(null);
  const [task, setTask] = useState<InspectionAnswer | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const reopen = useAccountMutation((api, reason: string) => api.post(`/inspections/${id}/reopen`, { reason }), INSPECTION_INVALIDATE);
  const cancel = useAccountMutation((api, reason: string) => api.post(`/inspections/${id}/cancel`, { reason }), INSPECTION_INVALIDATE);
  const archive = useAccountMutation((api, archived: boolean) => api.post(`/inspections/${id}/${archived ? 'archive' : 'restore'}`), INSPECTION_INVALIDATE);
  const start = useAccountMutation((api) => api.post(`/inspections/${id}/start`), INSPECTION_INVALIDATE);

  if (q.isPending) return <Loading />;
  if (!d) return <ErrorAlert error={q.error} />;
  const open = d.status === 'PLANNED' || d.status === 'IN_PROGRESS';
  const fill = open && d.canPerform && !d.archived;

  return (
    <>
      <Button component={Link} to={INSPECTION_PATHS.list} startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1 }}>
        Denetimler
      </Button>
      <PageHeader
        title={d.formName}
        subtitle={`${d.businessName} › ${d.branchName} · ${fmtDate(d.plannedDay)}${d.dueAt && open ? ` · son ${fmtDateTime(d.dueAt)}` : ''}`}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end">
            <Button component={Link} to={`/denetim-raporu/${d.id}`} target="_blank" startIcon={<PrintIcon />} variant="outlined" size="small">
              Yazdır / PDF
            </Button>
            {d.status === 'COMPLETED' && <NeedFromSourceButton sourceType="INSPECTION" sourceId={d.id} label={`Denetim: ${d.formName} · ${fmtDate(d.plannedDay)}`} />}
            {open && d.canManage && !d.archived && (
              <Button size="small" variant="outlined" onClick={() => setDialog('plan')}>
                Planı değiştir
              </Button>
            )}
            {d.status === 'COMPLETED' && d.canOversee && !d.archived && (
              <Button size="small" variant="outlined" onClick={() => setDialog('reopen')}>
                Yeniden aç
              </Button>
            )}
            {open && d.canManage && !d.archived && (
              <Button size="small" color="error" variant="outlined" onClick={() => setDialog('cancel')}>
                İptal et
              </Button>
            )}
            {!open && (d.status === 'COMPLETED' ? d.canOversee : d.canManage) && (
              <Button size="small" variant="outlined" onClick={() => (d.archived ? archive.mutate(false) : setDialog('archive'))}>
                {d.archived ? 'Arşivden çıkar' : 'Arşivle'}
              </Button>
            )}
          </Stack>
        }
      />
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <ResultBadge row={d} />
        {d.archived && <StatusBadge status="locked" label="Arşivde" />}
        <Typography variant="body2" color="text.secondary">
          Denetçi: {d.completedByName ?? d.auditorName ?? 'Atanmadı'}
          {d.completedAt ? ` · tamamlandı ${fmtDateTime(d.completedAt)}` : d.startedAt ? ` · başladı ${fmtDateTime(d.startedAt)}` : ''}
          {` · geçme eşiği %${d.passPct}`}
        </Typography>
      </Stack>
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {d.cancelReason && d.status === 'CANCELLED' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          İptal gerekçesi: {d.cancelReason}
        </Alert>
      )}
      {d.summary && d.status === 'COMPLETED' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Denetçinin notu: {d.summary}
        </Alert>
      )}
      <ErrorAlert error={archive.error ?? start.error} />
      {fill ? (
        <>
          {d.status === 'PLANNED' && (
            <Alert severity="info" sx={{ mb: 2 }} action={<Button onClick={() => start.mutate(undefined)}>Başlat</Button>}>
              Denetim planlandı; ilk yanıtla kendiliğinden başlar.
            </Alert>
          )}
          <InspectionFill
            inspection={d}
            onCompleted={(r) =>
              setDone(`Denetim tamamlandı: ${pctText(r.scorePct)}, ${r.passed ? 'geçti' : 'kaldı'}.${r.taskId ? ' Uygunsuz maddeler için şube ekibine düzeltici görev açıldı.' : ''}`)
            }
          />
        </>
      ) : open ? (
        <Alert severity="info">Denetim henüz tamamlanmadı. {d.live.answered} / {d.live.total} soru yanıtlandı; anlık puan {pctText(d.live.pct)}.</Alert>
      ) : (
        <Result d={d} onTask={setTask} />
      )}

      {dialog === 'reopen' && (
        <ReasonDialog
          title="Denetim yeniden açılsın mı?"
          text="Sonuç geri alınır ve denetçi yanıtları değiştirebilir. Açılmış düzeltici görevler olduğu gibi kalır. Gerekçe denetim kaydına yazılır."
          confirmLabel="Yeniden aç"
          busy={reopen.isPending}
          error={reopen.error}
          onConfirm={(reason) => reopen.mutate(reason, { onSuccess: () => setDialog(null) })}
          onClose={() => {
            reopen.reset();
            setDialog(null);
          }}
        />
      )}
      {dialog === 'cancel' && (
        <ReasonDialog
          title="Denetim iptal edilsin mi?"
          text="Denetim silinmez; iptal edildi olarak listede kalır ve puanlara katılmaz."
          confirmLabel="Denetimi iptal et"
          busy={cancel.isPending}
          error={cancel.error}
          onConfirm={(reason) => cancel.mutate(reason, { onSuccess: () => setDialog(null) })}
          onClose={() => {
            cancel.reset();
            setDialog(null);
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === 'archive'}
        title="Denetim arşivlensin mi?"
        text="Arşivdeki denetim listelerde, raporlarda ve şube karşılaştırmasında sayılmaz. Arşiv sekmesinden geri alınabilir."
        confirmLabel="Arşivle"
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archive.mutate(true, { onSuccess: () => setDialog(null) })}
        onClose={() => setDialog(null)}
      />
      {dialog === 'plan' && <PlanDialog inspection={d} onClose={() => setDialog(null)} />}
      {task && <TaskDialog inspection={d} answer={task} onClose={() => setTask(null)} />}
    </>
  );
}

