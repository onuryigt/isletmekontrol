/**
 * Eğitimler › İhtiyaçlar (kapanış turu, k-egitim): personelin ya da
 * yöneticinin açtığı eğitim ihtiyaçları, kursa ya da oturuma bağlama ve şube
 * bazında özet. Denetim ve şikâyet kaydından açılan ihtiyaçlar kaynağıyla
 * görünür.
 */
import AddIcon from '@mui/icons-material/Add';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { FormEvent, type MouseEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { FilterRow, SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDate } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { useTrainingCourses, useTrainingOptions } from '../../../lib/training';
import {
  NEED_PRIORITY_LABEL,
  NEED_STATUS_LABEL,
  type NeedPriority,
  type NeedSource,
  type NeedStatus,
  needTone,
  sessionWhen,
  type TrainingNeed,
  useSessionMutation,
  useTrainingNeeds,
  useTrainingSessions,
} from '../../../lib/trainingSessions';
import { useUrlParam } from '../stock/common';
import { SessionFormDialog } from './SessionsTab';
import { t as translate } from '../../../i18n';

export function NeedsTab() {
  const { data: access } = useAccess();
  const canManage = can(access, 'PERSONNEL_MANAGE');
  const [status, setStatus] = useState('');
  const [branchId, setBranchId] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<TrainingNeed | null>(null);
  // u-personel: ihtiyaçtan doğrudan oturum açma kısayolu.
  const [planning, setPlanning] = useState<TrainingNeed | null>(null);
  const navigate = useNavigate();
  const canPlan = (n: TrainingNeed) => canManage && n.canManage && n.status === 'OPEN' && !n.sessionId;
  const planButton = (n: TrainingNeed) =>
    canPlan(n) && (
      <Button
        size="small"
        variant="outlined"
        aria-label={translate('{subject} için oturum aç', { subject: n.subject })}
        onClick={(e: MouseEvent) => {
          e.stopPropagation();
          setPlanning(n);
        }}
      >
        {translate('Oturum aç')}
      </Button>
    );
  // Denetim ya da şikâyet ekranındaki bağlantı: ?kaynak=COMPLAINT:<kimlik>&etiket=…
  const [kaynak, setKaynak] = useUrlParam('kaynak', '');
  const [etiket] = useUrlParam('etiket', '');
  const [srcType, srcId] = kaynak.split(':');
  const source = canManage && (srcType === 'COMPLAINT' || srcType === 'INSPECTION') && srcId ? { type: srcType as NeedSource, id: srcId, label: etiket || undefined } : null;
  const q = useTrainingNeeds({ status: status || undefined, branchId: branchId || undefined });
  const options = useTrainingOptions();
  const rows = q.data?.items ?? [];
  const summary = q.data?.summary ?? [];
  return (
    <Stack spacing={2}>
      <FilterRow direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} role="group" aria-label={translate('Süzgeçler')} data-tour="egitim-ihtiyac-suzgec">
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Tümü')}</MenuItem>
          {(Object.keys(NEED_STATUS_LABEL) as NeedStatus[]).map((k) => (
            <MenuItem key={k} value={k}>
              {translate(NEED_STATUS_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">{translate('Tüm şubeler')}</MenuItem>
          {(options.data?.branches ?? []).map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        {canManage && (
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
            {translate('İhtiyaç ekle')}
          </Button>
        )}
      </FilterRow>
      {summary.length > 0 && (
        <SectionCard title={translate('Şubelere göre')}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' }, gap: 1.5 }} data-tour="egitim-ihtiyac-ozet">
            {summary.map((x) => (
              <Box key={x.branchId ?? 'yok'} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography fontWeight={600}>{x.branchName}</Typography>
                  {x.highOpen > 0 && <StatusBadge status="critical" label={translate('{highOpen} yüksek', { highOpen: x.highOpen })} />}
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {translate('Açık {acik} · Planlandı {planli} · Karşılandı {karsilanan}', { acik: x.open, planli: x.planned, karsilanan: x.done })}
                </Typography>
                {x.topSubjects.length > 0 && (
                  <Typography variant="caption" color="text.secondary">
                    {translate('En çok:')}{' '}{x.topSubjects.map((t) => `${t.subject} (${t.count})`).join(', ')}
                  </Typography>
                )}
              </Box>
            ))}
          </Box>
        </SectionCard>
      )}
      {q.isPending ? (
        <Loading label={translate('İhtiyaçlar yükleniyor')} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <EmptyState
          title={translate('Kayıtlı ihtiyaç yok')}
          text={translate('Personel Eğitimlerim ekranından ihtiyaç bildirir; siz de buradan ya da bir denetim veya şikâyet kaydından açabilirsiniz. İhtiyacı kursa ya da oturuma bağlayın, oturum bitince karşılanmış sayılır.')}
        />
      ) : (
        <ResponsiveTable
          label={translate('Eğitim ihtiyaçları')}
          rows={rows}
          rowKey={(n) => n.id}
          card={(n) => ({
            title: n.subject,
            subtitle: [n.personName, n.branchName].filter(Boolean).join(' · ') || undefined,
            badge: <StatusBadge status={needTone(n)} label={n.statusLabel} />,
            fields: [
              { label: translate('Öncelik'), value: n.priorityLabel },
              { label: translate('Gerekçe'), value: n.reason },
              !!n.sourceLabel && { label: translate('Kaynak'), value: n.sourceLabel },
              !!(n.courseTitle || n.sessionTitle) && { label: translate('Bağlı'), value: n.sessionTitle ?? n.courseTitle },
              { label: translate('Açan'), value: `${n.requestedByName} · ${fmtDate(n.createdAt.slice(0, 10))}` },
            ],
            onOpen: n.canManage ? () => setEditing(n) : undefined,
            actions: planButton(n) || undefined,
          })}
        >
          <TableContainer>
            <Table size="small" aria-label={translate('Eğitim ihtiyaçları')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Konu')}</TableCell>
                  <TableCell>{translate('Kişi / şube')}</TableCell>
                  <TableCell>{translate('Öncelik')}</TableCell>
                  <TableCell>{translate('Durum')}</TableCell>
                  <TableCell>{translate('Bağlı')}</TableCell>
                  <TableCell>{translate('Açan')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((n) => (
                  <TableRow key={n.id} hover={n.canManage} onClick={n.canManage ? () => setEditing(n) : undefined} sx={{ cursor: n.canManage ? 'pointer' : undefined }}>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {n.subject}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {n.reason}
                      </Typography>
                      {n.sourceLabel && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {n.sourceLabel}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{[n.personName, n.branchName].filter(Boolean).join(' · ') || '–'}</TableCell>
                    <TableCell>{n.priorityLabel}</TableCell>
                    <TableCell>
                      <StatusBadge status={needTone(n)} label={n.statusLabel} />
                    </TableCell>
                    <TableCell>{n.sessionTitle ?? n.courseTitle ?? (planButton(n) || '–')}</TableCell>
                    <TableCell>
                      {n.requestedByName} · {fmtDate(n.createdAt.slice(0, 10))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
      )}
      {creating && <NeedDialog onClose={() => setCreating(false)} />}
      {source && <NeedDialog source={source} onClose={() => setKaynak('')} />}
      {editing && <NeedDialog need={editing} onClose={() => setEditing(null)} />}
      {planning && <SessionFormDialog need={planning} onClose={() => setPlanning(null)} onCreated={(id) => navigate(`?sekme=oturumlar&oturum=${id}`)} />}
    </Stack>
  );
}

/** İhtiyaç ekleme ya da düzenleme. Kaynak verilirse (denetim, şikâyet) şube kaynaktan gelir. */
export function NeedDialog({ need, source, onClose }: { need?: TrainingNeed; source?: { type: NeedSource; id: string; label?: string }; onClose(): void }) {
  const [subject, setSubject] = useState(need?.subject ?? '');
  const [reason, setReason] = useState(need?.reason ?? (source?.label ? `${source.label}` : ''));
  const [priority, setPriority] = useState<NeedPriority>(need?.priority ?? 'MEDIUM');
  const [status, setStatus] = useState<NeedStatus>(need?.status ?? 'OPEN');
  const [membershipId, setMembershipId] = useState(need?.membershipId ?? '');
  const [branchId, setBranchId] = useState(need?.branchId ?? '');
  const [courseId, setCourseId] = useState(need?.courseId ?? '');
  const [sessionId, setSessionId] = useState(need?.sessionId ?? '');
  const [note, setNote] = useState(need?.note ?? '');
  const options = useTrainingOptions();
  const courses = useTrainingCourses();
  const sessions = useTrainingSessions({ status: 'PLANNED' }, !!need);
  const save = useSessionMutation<void>((api) =>
    need
      ? api.put(`/training-needs/${need.id}`, {
          subject: subject.trim(),
          reason: reason.trim(),
          priority,
          ...(status !== need.status ? { status } : {}),
          courseId: courseId || null,
          sessionId: sessionId || null,
          note: note.trim() || null,
        })
      : api.post('/training-needs', {
          subject: subject.trim(),
          reason: reason.trim(),
          priority,
          membershipId: membershipId || null,
          branchId: source ? undefined : branchId || null,
          ...(source ? { sourceType: source.type, sourceId: source.id } : {}),
        }),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: onClose });
  }
  const valid = subject.trim().length >= 3 && reason.trim().length >= 3;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>{need ? translate('Eğitim ihtiyacı') : translate('Eğitim ihtiyacı aç')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {(need?.sourceLabel || source?.label) && (
            <Typography variant="body2" color="text.secondary">
              {translate('Kaynak:')}{' '}{need?.sourceLabel ?? source?.label}
            </Typography>
          )}
          <TextField label={translate('Konu')} value={subject} onChange={(e) => setSubject(e.target.value)} required autoFocus inputProps={{ maxLength: 160 }} placeholder={translate('Hijyen, yeni kahve makinesi, kasa kapanışı…')} />
          <TextField label={translate('Gerekçe')} value={reason} onChange={(e) => setReason(e.target.value)} required multiline minRows={2} inputProps={{ maxLength: 1000 }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label={translate('Öncelik')} value={priority} onChange={(e) => setPriority(e.target.value as NeedPriority)} fullWidth>
              {(Object.keys(NEED_PRIORITY_LABEL) as NeedPriority[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {translate(NEED_PRIORITY_LABEL[k])}
                </MenuItem>
              ))}
            </TextField>
            {need ? (
              <TextField select label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value as NeedStatus)} fullWidth>
                {(Object.keys(NEED_STATUS_LABEL) as NeedStatus[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {translate(NEED_STATUS_LABEL[k])}
                  </MenuItem>
                ))}
              </TextField>
            ) : (
              <TextField select label={translate('Kişi (isteğe bağlı)')} value={membershipId} onChange={(e) => setMembershipId(e.target.value)} fullWidth>
                <MenuItem value="">{translate('Ekip geneli')}</MenuItem>
                {(options.data?.people ?? []).map((p) => (
                  <MenuItem key={p.id} value={p.id}>
                    {p.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Stack>
          {!need && !source && (
            <TextField select label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <MenuItem value="">{translate('Şubesiz')}</MenuItem>
              {(options.data?.branches ?? []).map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} › {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {need && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField select label={translate('Kurs')} value={courseId} onChange={(e) => setCourseId(e.target.value)} fullWidth>
                  <MenuItem value="">{translate('Bağlı değil')}</MenuItem>
                  {(courses.data ?? [])
                    .filter((c) => c.status !== 'ARCHIVED')
                    .map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {c.title}
                      </MenuItem>
                    ))}
                </TextField>
                <TextField select label={translate('Oturum')} value={sessionId} onChange={(e) => setSessionId(e.target.value)} fullWidth>
                  <MenuItem value="">{translate('Bağlı değil')}</MenuItem>
                  {need.sessionId && !(sessions.data?.items ?? []).some((s) => s.id === need.sessionId) && <MenuItem value={need.sessionId}>{need.sessionTitle ?? translate('Oturum')}</MenuItem>}
                  {(sessions.data?.items ?? []).map((s) => (
                    <MenuItem key={s.id} value={s.id}>
                      {s.title} · {sessionWhen(s)}
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {translate('Kursa ya da oturuma bağlanan açık ihtiyaç planlanmış sayılır; bağlı oturum bitince karşılanır.')}
              </Typography>
              <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 1000 }} />
            </>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button type="submit" variant="contained" disabled={!valid || save.isPending}>
          {need ? translate('Kaydet') : translate('Aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
