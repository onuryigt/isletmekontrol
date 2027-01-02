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
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading, PageHeader, RecordError } from '../../../components/common';
import { NeedFromSourceButton } from '../training/NeedFromSourceButton';
import { InspectionAppeals } from '../../../components/inspections/InspectionAppeals';
import { BranchResponse, InspectionSignatures } from '../../../components/inspections/InspectionResponses';
import { InspectionFill, PhotoThumb } from '../../../components/inspections/InspectionFill';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime, fmtNumber } from '../../../lib/format';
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
import { t, t as translate, plainText } from '../../../i18n';

function TaskDialog({ inspection, answer, onClose }: { inspection: InspectionDetail; answer: InspectionAnswer; onClose(): void }) {
  const { api, accountId } = useSession();
  const people = useQuery({ queryKey: ['inspection-people', accountId, inspection.id], queryFn: () => api.get<{ id: string; name: string; roleName: string }[]>(`/inspections/${inspection.id}/people`) });
  const [title, setTitle] = useState(plainText(t('Düzelt: {text}', { text: answer.text })).slice(0, 160));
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
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Düzeltici görev')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {answer.sortOrder}. {answer.text} · {t('Yanıt: {yanit}', { yanit: answerText(answer) })}
            {answer.note ? ` · ${t('Not: {not}', { not: answer.note })}` : ''}
          </Typography>
          <TextField size="small" label={t('Görev başlığı')} value={title} onChange={(e) => setTitle(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 160 } }} />
          <TextField select size="small" label={t('Kime')} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} fullWidth helperText={t('Kişi seçilmezse şubedeki ekibe görev olarak açılır.')}>
            <MenuItem value="">{t('Şube ekibi')}</MenuItem>
            {(people.data ?? []).map((p) => (
              <MenuItem key={p.id} value={p.id}>
                {p.name} · {p.roleName}
              </MenuItem>
            ))}
          </TextField>
          <DayField label={t('Son gün')} value={dueDay} onChange={setDueDay} min={todayKey()} fullWidth />
          <Typography variant="caption" color="text.secondary">
            {t('Son gün boş bırakılırsa formda tanımlı görev süresi kullanılır.')}
          </Typography>
          <FormControlLabel control={<Switch checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />} label={t('Acil')} />
          <FormControlLabel control={<Switch checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} />} label={t('Tamamlarken fotoğraf istensin')} />
          <ErrorAlert error={create.error ?? people.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={create.isPending || title.trim().length < 3}>
          {t('Görevi aç')}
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
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Planı değiştir')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {planned && <DayField label={t('Denetim günü')} value={plannedDay} onChange={setPlannedDay} min={todayKey()} fullWidth />}
          <TextField select size="small" label={t('Denetçi')} value={auditorId} onChange={(e) => setAuditorId(e.target.value)} fullWidth>
            <MenuItem value="">{t('Atanmadı')}</MenuItem>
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
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate({ ...(planned ? { plannedDay } : {}), auditorId: auditorId || null }, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Denetçinin notu ve fotoğrafları. */
function Evidence({ d, a }: { d: InspectionDetail; a: InspectionAnswer }) {
  return (
    <>
      {a.note && <Typography variant="body2">{a.note}</Typography>}
      {a.photos.length > 0 && (
        <Stack direction="row" spacing={1} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
          {a.photos.map((p, i) => (
            <PhotoThumb key={p.id} inspectionId={d.id} photoId={p.id} label={t('{soru}. soru fotoğraf {n}', { soru: a.sortOrder, n: i + 1 })} />
          ))}
        </Stack>
      )}
    </>
  );
}

/** Tamamlanan ya da iptal edilen denetimin sonucu. */
function Result({ d, onTask }: { d: InspectionDetail; onTask(a: InspectionAnswer): void }) {
  const groups = groupBySection(d.answers);
  // Dar ekranda not sütunu yoktur; not ve fotoğraf sorunun altında durur.
  const wide = useMediaQuery(useTheme().breakpoints.up('md'));
  const delta = d.previous && d.scorePct !== null && d.previous.scorePct !== null ? Math.round((d.scorePct - d.previous.scorePct) * 10) / 10 : null;
  return (
    <Stack spacing={2}>
      <Grid container spacing={2}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={t('Puan|skor')}
            value={pctText(d.status === 'COMPLETED' ? d.scorePct : d.live.pct)}
            change={deltaText(delta)}
            trend={delta === null ? 'neutral' : delta >= 0 ? 'good' : 'bad'}
            note={d.previous ? t('önceki denetim {tarih}: {puan}', { tarih: fmtDate(d.previous.plannedDay), puan: pctText(d.previous.scorePct) }) : t('eşik %{oran}', { oran: d.passPct })}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Kazanılan puan')} value={`${fmtNumber(d.earned)} / ${fmtNumber(d.possible)}`} note={t('{n} soru', { n: d.questionCount })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Uygunsuz madde')} value={d.failedCount} note={d.criticalFailed ? t('{n} kritik', { n: d.criticalFailed }) : translate('Kritik yok')} trend={d.criticalFailed ? 'bad' : 'neutral'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={t('Düzeltici görev')} value={d.taskCount ? translate('{openTaskCount} açık / {taskCount}', { openTaskCount: d.openTaskCount, taskCount: d.taskCount }) : '–'} note={d.taskCount ? t('Görevler ekranında') : t('Açılmadı')} />
        </Grid>
      </Grid>
      {d.sections.length > 1 && (
        <SectionCard title={t('Bölümler')}>
          <Stack spacing={1.25}>
            {d.sections.map((s) => (
              <div key={s.name}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2">{s.name}</Typography>
                  <Typography variant="body2" sx={numCell}>
                    {pctText(s.pct)} · {t('{n} uygunsuz', { n: s.failed })}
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
          <Table size="small" aria-label={t('{name} yanıtları', { name: g.name })}>
            <TableHead>
              <TableRow>
                <TableCell>
                  <Typography variant="subtitle2">{g.name}</Typography>
                </TableCell>
                <TableCell>{t('Yanıt')}</TableCell>
                <TableCell align="right">{t('Puan|skor')}</TableCell>
                {wide && <TableCell>{t('Not ve fotoğraf')}</TableCell>}
                <TableCell>{t('Düzeltici görev')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {g.rows.map((a) => (
                <TableRow key={a.id} sx={a.passed === false ? { bgcolor: 'action.hover' } : undefined}>
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    {`${a.sortOrder}. ${a.text}`}
                    <Stack direction="row" spacing={0.5} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      {a.critical && <StatusBadge status="critical" label={t('Kritik')} />}
                      {a.previousPassed === false && a.passed === false && <StatusBadge status="behind" label={t('Tekrarlayan')} />}
                    </Stack>
                    {!wide && <Evidence d={d} a={a} />}
                    {!wide && <BranchResponse d={d} a={a} />}
                  </TableCell>
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    {a.passed === false ? <StatusBadge status="behind" label={answerText(a)} /> : a.passed === true ? <StatusBadge status="ahead" label={answerText(a)} /> : <Typography variant="body2">{answerText(a)}</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ ...numCell, verticalAlign: 'top' }}>
                    {a.earned === null ? '–' : `${fmtNumber(a.earned)} / ${a.possible}`}
                  </TableCell>
                  {wide && (
                    <TableCell sx={{ verticalAlign: 'top', maxWidth: 320 }}>
                      <Evidence d={d} a={a} />
                      {!a.note && a.photos.length === 0 && '–'}
                      <BranchResponse d={d} a={a} />
                    </TableCell>
                  )}
                  <TableCell sx={{ verticalAlign: 'top' }}>
                    {a.task ? (
                      <Box>
                        <StatusBadge status={a.task.status === 'DONE' ? 'ahead' : a.task.urgent ? 'critical' : 'info'} label={a.task.status === 'DONE' ? t('Tamamlandı') : a.task.urgent ? t('Açık, acil') : t('Açık')} />
                        <Typography variant="caption" color="text.secondary" display="block">
                          {a.task.assigneeName ?? t('Şube ekibi')}
                          {a.task.dueAt ? ` · ${t('son {tarih}', { tarih: fmtDateTime(a.task.dueAt) })}` : ''}
                        </Typography>
                      </Box>
                    ) : a.passed === false && d.canManage && d.status === 'COMPLETED' ? (
                      <Button size="small" sx={{ minHeight: 44 }} onClick={() => onTask(a)} aria-label={t('{sortOrder}. soru için görev aç', { sortOrder: a.sortOrder })}>
                        {t('Görev aç')}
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
  if (!d) return <RecordError error={q.error} to={INSPECTION_PATHS.list} label={t('Denetimler')} />;
  const open = d.status === 'PLANNED' || d.status === 'IN_PROGRESS';
  // Karar bekleyen itiraz varken sunucu yeniden açmayı ve arşivlemeyi kabul etmez.
  const appealPending = d.appealStatus === 'PENDING';
  const fill = open && d.canPerform && !d.archived;

  return (
    <>
      <Button component={Link} to={INSPECTION_PATHS.list} startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1 }}>
        {t('Denetimler')}
      </Button>
      <PageHeader
        title={d.formName}
        subtitle={`${d.businessName} › ${d.branchName} · ${fmtDate(d.plannedDay)}${d.dueAt && open ? ` · ${t('son {zaman}|teslim', { zaman: fmtDateTime(d.dueAt) })}` : ''}`}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap justifyContent="flex-end" sx={{ '& .MuiButton-root': { minHeight: 44 } }}>
            <Button component={Link} to={`/denetim-raporu/${d.id}`} target="_blank" startIcon={<PrintIcon />} variant="outlined" size="small">
              {t('Yazdır / PDF')}
            </Button>
            {d.status === 'COMPLETED' && <NeedFromSourceButton sourceType="INSPECTION" sourceId={d.id} label={t('Denetim: {formName} · {fmtDate}', { formName: d.formName, fmtDate: fmtDate(d.plannedDay) })} />}
            {open && d.canManage && !d.archived && (
              <Button size="small" variant="outlined" onClick={() => setDialog('plan')}>
                {t('Planı değiştir')}
              </Button>
            )}
            {d.status === 'COMPLETED' && d.canOversee && !d.archived && !appealPending && (
              <Button size="small" variant="outlined" onClick={() => setDialog('reopen')}>
                {t('Yeniden aç')}
              </Button>
            )}
            {open && d.canManage && !d.archived && (
              <Button size="small" color="error" variant="outlined" onClick={() => setDialog('cancel')}>
                {t('İptal et')}
              </Button>
            )}
            {!open && !appealPending && (d.status === 'COMPLETED' ? d.canOversee : d.canManage) && (
              <Button size="small" variant="outlined" onClick={() => (d.archived ? archive.mutate(false) : setDialog('archive'))}>
                {d.archived ? t('Arşivden çıkar') : t('Arşivle')}
              </Button>
            )}
          </Stack>
        }
      />
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <ResultBadge row={d} />
        {d.archived && <StatusBadge status="locked" label={t('Arşivde')} />}
        <Typography variant="body2" color="text.secondary">
          {t('Denetçi: {kisi}', { kisi: d.completedByName ?? d.auditorName ?? t('Atanmadı') })}
          {d.completedAt ? ` · ${t('tamamlandı {tarih}', { tarih: fmtDateTime(d.completedAt) })}` : d.startedAt ? ` · ${t('başladı {tarih}', { tarih: fmtDateTime(d.startedAt) })}` : ''}
          {` · ${t('geçme eşiği %{oran}', { oran: d.passPct })}`}
        </Typography>
      </Stack>
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {d.cancelReason && d.status === 'CANCELLED' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('İptal gerekçesi: {neden}', { neden: d.cancelReason ?? '' })}
        </Alert>
      )}
      {d.summary && d.status === 'COMPLETED' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Denetçinin notu: {not}', { not: d.summary ?? '' })}
        </Alert>
      )}
      <ErrorAlert error={archive.error ?? start.error} />
      {fill ? (
        <>
          {d.status === 'PLANNED' && (
            <Alert severity="info" sx={{ mb: 2 }} action={<Button onClick={() => start.mutate(undefined)}>{t('Başlat')}</Button>}>
              {t('Denetim planlandı; ilk yanıtla kendiliğinden başlar.')}
            </Alert>
          )}
          <InspectionFill
            inspection={d}
            onCompleted={(r) =>
              setDone((r.passed ? t('Denetim tamamlandı: {puan}, geçti.', { puan: pctText(r.scorePct) }) : t('Denetim tamamlandı: {puan}, kaldı.', { puan: pctText(r.scorePct) })) + (r.taskId ? ` ${t('Uygunsuz maddeler için şube ekibine düzeltici görev açıldı.')}` : ''))
            }
          />
        </>
      ) : open ? (
        <Alert severity="info">{t('Denetim henüz tamamlanmadı.')}{' '}{t('{yanitlanan} / {toplam} soru yanıtlandı; anlık puan {puan}.', { yanitlanan: d.live.answered, toplam: d.live.total, puan: pctText(d.live.pct) })}</Alert>
      ) : (
        <Stack spacing={2}>
          <InspectionAppeals d={d} />
          <InspectionSignatures d={d} />
          <Result d={d} onTask={setTask} />
        </Stack>
      )}

      {dialog === 'reopen' && (
        <ReasonDialog
          title={t('Denetim yeniden açılsın mı?')}
          text={t('Sonuç geri alınır ve denetçi yanıtları değiştirebilir. Açılmış düzeltici görevler olduğu gibi kalır. Gerekçe denetim kaydına yazılır.')}
          confirmLabel={t('Yeniden aç')}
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
          title={t('Denetim iptal edilsin mi?')}
          text={t('Denetim silinmez; iptal edildi olarak listede kalır ve puanlara katılmaz.')}
          confirmLabel={t('Denetimi iptal et')}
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
        title={t('Denetim arşivlensin mi?')}
        text={t('Arşivdeki denetim listelerde, raporlarda ve şube karşılaştırmasında sayılmaz. Arşiv sekmesinden geri alınabilir.')}
        confirmLabel={t('Arşivle')}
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

