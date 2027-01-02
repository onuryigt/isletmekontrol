/**
 * Eğitimler › Oturumlar (kapanış turu, k-egitim): yüz yüze eğitim oturumu.
 * Kursa bağlı ya da bağımsız oturum açılır, ekip davet edilir; katılım
 * yanıtları, bekleme listesi, panelden ya da telefondan kodla yoklama,
 * oturumu bitirince sertifika ve kısa değerlendirme özeti.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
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
import { FormEvent, useEffect, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { can } from '../../../lib/permissions';
import { saveBlob } from '../../../lib/download';
import { searchKey } from '../../../lib/searchKey';
import { useAccess, useSession } from '../../../lib/session';
import { useTrainingCourses, useTrainingOptions } from '../../../lib/training';
import {
  localInput,
  NEED_STATUS_LABEL,
  RSVP_LABEL,
  rsvpTone,
  SESSION_STATUS_LABEL,
  type SessionDetail,
  type SessionRow,
  sessionTone,
  sessionWhen,
  useSessionMutation,
  useTrainingSession,
  useTrainingSessions,
  useTrainingSessionSearch,
} from '../../../lib/trainingSessions';
import { useUrlParam } from '../stock/common';
import { AttendeeActions, attendanceText } from './Attendance';
import { t } from '../../../i18n';

/** Sunucu en yeni bu kadar oturumu verir. */
const SESSION_LIMIT = 300;
const MARK = '\u0000';

function withStrong(sentence: string, value: string) {
  const [before, after = ''] = sentence.split(MARK);
  return <>{before}<strong>{value}</strong>{after}</>;
}

export function SessionsTab() {
  const { data: access } = useAccess();
  const canManage = can(access, 'PERSONNEL_MANAGE');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useUrlParam('oturum', '');
  const [creating, setCreating] = useState(false);
  const q = useTrainingSessions({ status: status || undefined });
  const all = q.data?.items ?? [];
  const words = searchKey(search).split(' ').filter(Boolean);
  const [term, setTerm] = useState('');
  const wanted = search.trim().replace(/\s+/g, ' ');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(wanted), 300);
    return () => clearTimeout(timer);
  }, [wanted]);
  // Katılımcı adını yalnız sunucu arar. Yanıt gelene kadar, eski sunucuda da hep, eldeki liste süzülür.
  const found = useTrainingSessionSearch({ status: status || undefined, q: term });
  const settled = term === wanted;
  const oldServer = found.error instanceof ApiError && found.error.status === 400;
  const served = settled && words.length ? found.data?.items : undefined;
  const waiting = !!words.length && !served && !(settled && found.error);
  const rows = served ?? (words.length ? all.filter((s) => { const key = searchKey([s.title, s.courseTitle, s.trainerName, s.location, s.branchName].filter(Boolean).join(' ')); return words.every((w) => key.includes(w)); }) : all);
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ flex: 1, minWidth: 0 }}>
        <TextField type="search" size="small" label={t('Oturum ara')} placeholder={t('Eğitim, kişi, eğitmen ya da yer')} value={search} onChange={(e) => setSearch(e.target.value)} helperText={oldServer && words.length && all.length >= SESSION_LIMIT ? t('En yeni {n} oturumda aranıyor.', { n: SESSION_LIMIT }) : undefined} sx={{ flex: 1, minWidth: { sm: 200 }, maxWidth: { sm: 360 } }} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ width: { sm: 180 }, flexShrink: 0 }} data-tour="egitim-oturum-suzgec">
          <MenuItem value="">{t('Tümü')}</MenuItem>
          {(Object.keys(SESSION_STATUS_LABEL) as (keyof typeof SESSION_STATUS_LABEL)[]).map((k) => (
            <MenuItem key={k} value={k}>
              {t(SESSION_STATUS_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        </Stack>
        {canManage && (
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setCreating(true)} data-tour="egitim-oturum-ekle">
            {t('Yeni oturum')}
          </Button>
        )}
      </Stack>
      {!!found.error && !oldServer && settled && <ErrorAlert error={found.error} onRetry={() => void found.refetch()} />}
      {q.isPending || (waiting && !rows.length) ? (
        <Loading label={t('Oturumlar yükleniyor')} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length && words.length ? (
        <EmptyState title={t('Aramaya uyan oturum yok')} text={status ? t('Aramayı değiştirin ya da durum süzgecini kaldırın.') : t('Aramayı değiştirin.')} />
      ) : !rows.length ? (
        <EmptyState
          title={t('Henüz oturum yok')}
          text={t('Yüz yüze eğitim için oturum açın: tarih, yer, eğitmen ve kontenjanı girip ekibi davet edin. Kişiler telefonlarından katılıp katılmayacaklarını bildirir, oturumda kodla yoklamaya yazılır.')}
        />
      ) : (
        <SessionList rows={rows} onOpen={(s) => setOpenId(s.id)} />
      )}
      {creating && <SessionFormDialog onClose={() => setCreating(false)} onCreated={(id) => setOpenId(id)} />}
      {openId && <SessionDialog id={openId} onClose={() => setOpenId('')} />}
    </Stack>
  );
}

function seatText(s: SessionRow) {
  return s.capacity ? `${s.counts.accepted}/${s.capacity}` : String(s.counts.accepted);
}

function SessionList({ rows, onOpen }: { rows: SessionRow[]; onOpen(s: SessionRow): void }) {
  return (
    <ResponsiveTable
      label={t('Oturumlar')}
      rows={rows}
      rowKey={(s) => s.id}
      card={(s) => ({
        title: s.title,
        subtitle: `${sessionWhen(s)} · ${s.location}`,
        badge: <StatusBadge status={sessionTone(s)} label={t(SESSION_STATUS_LABEL[s.status])} />,
        amount: seatText(s),
        amountLabel: t('Katılacak'),
        fields: [
          { label: t('Eğitmen'), value: s.trainerName },
          !!s.courseTitle && { label: t('Kurs'), value: s.courseTitle },
          s.counts.waitlist > 0 && { label: t('Bekleme listesi'), value: s.counts.waitlist },
          s.status === 'DONE' && { label: t('Katılan'), value: s.counts.attended },
          !!s.counts.absent && { label: t('Katılmayan'), value: s.counts.absent },
        ],
        onOpen: () => onOpen(s),
      })}
    >
      <TableContainer>
        <Table size="small" aria-label={t('Oturumlar')}>
          <TableHead>
            <TableRow>
              <TableCell>{t('Oturum')}</TableCell>
              <TableCell>{t('Zaman')}</TableCell>
              <TableCell>{t('Yer')}</TableCell>
              <TableCell>{t('Eğitmen')}</TableCell>
              <TableCell>{t('Durum')}</TableCell>
              <TableCell align="right">{t('Katılacak')}</TableCell>
              <TableCell align="right">{t('Bekleyen')}</TableCell>
              <TableCell align="right">{t('Katılan')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((s) => (
              <TableRow key={s.id} hover onClick={() => onOpen(s)} sx={{ cursor: 'pointer' }}>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>
                    {s.title}
                  </Typography>
                  {(s.courseTitle || s.branchName) && (
                    <Typography variant="caption" color="text.secondary">
                      {[s.courseTitle && t('Kurs: {kurs}', { kurs: s.courseTitle }), s.branchName].filter(Boolean).join(' · ')}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>{sessionWhen(s)}</TableCell>
                <TableCell>{s.location}</TableCell>
                <TableCell>{s.trainerName}</TableCell>
                <TableCell>
                  <StatusBadge status={sessionTone(s)} label={t(SESSION_STATUS_LABEL[s.status])} />
                </TableCell>
                <TableCell align="right">{seatText(s)}</TableCell>
                <TableCell align="right">{s.counts.waitlist || '–'}</TableCell>
                <TableCell align="right">{s.status === 'PLANNED' ? '–' : s.counts.attended}{!!s.counts.absent && <Typography variant="caption" color="text.secondary" display="block">{t('{n} kişi katılmadı', { n: s.counts.absent })}</Typography>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </ResponsiveTable>
  );
}

interface FormState {
  title: string;
  courseId: string;
  branchId: string;
  location: string;
  trainerName: string;
  startsAt: string;
  endsAt: string;
  capacity: string;
  waitlist: boolean;
  certificate: boolean;
  description: string;
}

function initialForm(s?: SessionDetail): FormState {
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(10, 0, 0, 0);
  const end = new Date(start.getTime() + 2 * 3_600_000);
  return {
    title: s?.title ?? '',
    courseId: s?.courseId ?? '',
    branchId: s?.branchId ?? '',
    location: s?.location ?? '',
    trainerName: s?.trainerName ?? '',
    startsAt: localInput(s ? new Date(s.startsAt) : start),
    endsAt: localInput(s ? new Date(s.endsAt) : end),
    capacity: s?.capacity ? String(s.capacity) : '',
    waitlist: s?.waitlist ?? true,
    certificate: s?.certificate ?? true,
    description: s?.description ?? '',
  };
}

/** Oturum ekleme/düzenleme. `need` verilirse (ihtiyaç ekranındaki kısayol) konu ve şube ihtiyaçtan gelir; ihtiyaç oturuma bağlanır, kişisi davet edilir. */
export function SessionFormDialog({ session, need, onClose, onCreated }: { session?: SessionDetail; need?: { id: string; subject: string; branchId: string | null; personName: string | null }; onClose(): void; onCreated?(id: string): void }) {
  const [f, setF] = useState<FormState>(() => (need ? { ...initialForm(), title: need.subject.slice(0, 120), branchId: need.branchId ?? '' } : initialForm(session)));
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const set = (p: Partial<FormState>) => setF((x) => ({ ...x, ...p }));
  const options = useTrainingOptions();
  const courses = useTrainingCourses();
  const save = useSessionMutation<void, { id?: string }>((api) => {
    const body = {
      title: f.title.trim() || undefined,
      courseId: f.courseId || null,
      branchId: f.branchId || null,
      location: f.location.trim(),
      trainerName: f.trainerName.trim(),
      startsAt: new Date(f.startsAt).toISOString(),
      endsAt: new Date(f.endsAt).toISOString(),
      capacity: f.capacity ? Number(f.capacity) : null,
      waitlist: f.waitlist,
      certificate: f.certificate,
      description: f.description.trim() || null,
    };
    return session ? api.put(`/training-sessions/${session.id}`, body) : api.post('/training-sessions', { ...body, membershipIds: people.map((p) => p.id), ...(need ? { needId: need.id } : {}) });
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, {
      onSuccess: (r) => {
        onClose();
        if (r?.id) onCreated?.(r.id);
      },
    });
  }
  const courseList = (courses.data ?? []).filter((c) => c.status !== 'ARCHIVED');
  const valid = (f.title.trim().length >= 3 || !!f.courseId) && f.location.trim().length >= 2 && f.trainerName.trim().length >= 2 && !!f.startsAt && !!f.endsAt;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>{session ? t('Oturumu düzenle') : t('Yeni oturum')}</DialogTitle>
      <DialogContent>
        {need && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {need.personName ? t('"{konu}" ihtiyacı için. Kaydedince ihtiyaç bu oturuma bağlanır ve "Planlandı" olur; {kisi} davet edilir.', { konu: need.subject, kisi: need.personName }) : t('"{konu}" ihtiyacı için. Kaydedince ihtiyaç bu oturuma bağlanır ve "Planlandı" olur.', { konu: need.subject })}
          </Alert>
        )}
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label={t('Kurs (isteğe bağlı)')} value={f.courseId} onChange={(e) => set({ courseId: e.target.value })} helperText={t('Kursa bağlı oturumda katılan kişi kursu da tamamlamış sayılır.')}>
            <MenuItem value="">{t('Bağımsız oturum')}</MenuItem>
            {courseList.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.title}
              </MenuItem>
            ))}
          </TextField>
          <TextField label={f.courseId ? t('Oturum adı (boşsa kurs adı)') : t('Oturum adı')} value={f.title} onChange={(e) => set({ title: e.target.value })} inputProps={{ maxLength: 160 }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={t('Başlangıç')} type="datetime-local" value={f.startsAt} onChange={(e) => set({ startsAt: e.target.value })} required fullWidth slotProps={{ inputLabel: { shrink: true } }} />
            <TextField label={t('Bitiş')} type="datetime-local" value={f.endsAt} onChange={(e) => set({ endsAt: e.target.value })} required fullWidth slotProps={{ inputLabel: { shrink: true } }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={t('Yer')} value={f.location} onChange={(e) => set({ location: e.target.value })} required fullWidth inputProps={{ maxLength: 200 }} placeholder={t('Mutfak, toplantı odası…')} />
            <TextField label={t('Eğitmen')} value={f.trainerName} onChange={(e) => set({ trainerName: e.target.value })} required fullWidth inputProps={{ maxLength: 120 }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label={t('Şube')} value={f.branchId} onChange={(e) => set({ branchId: e.target.value })} fullWidth>
              <MenuItem value="">{t('Şubesiz')}</MenuItem>
              {(options.data?.branches ?? []).map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} › {b.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={t('Kontenjan')} type="number" value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} fullWidth helperText={t('Boşsa sınırsız')} inputProps={{ min: 1, max: 1000 }} />
          </Stack>
          <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
            <FormControlLabel control={<Switch checked={f.waitlist} onChange={(e) => set({ waitlist: e.target.checked })} />} label={t('Kontenjan dolunca bekleme listesi')} />
            <FormControlLabel control={<Switch checked={f.certificate} onChange={(e) => set({ certificate: e.target.checked })} />} label={t('Katılana sertifika')} />
          </Stack>
          <TextField label={t('Açıklama (isteğe bağlı)')} value={f.description} onChange={(e) => set({ description: e.target.value })} multiline minRows={2} inputProps={{ maxLength: 2000 }} />
          {!session && (
            <Autocomplete
              multiple
              disableCloseOnSelect
              options={(options.data?.people ?? []).map((p) => ({ id: p.id, name: p.name }))}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              value={people}
              onChange={(_, v) => setPeople(v)}
              renderOption={(props, o, { selected }) => (
                <li {...props} key={o.id}>
                  <Checkbox size="small" checked={selected} sx={{ mr: 1 }} />
                  {o.name}
                </li>
              )}
              renderInput={(p) => <TextField {...p} label={t('Davet edilecekler')} helperText={t('Sonradan da davet edebilirsiniz.')} />}
            />
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button type="submit" variant="contained" disabled={save.isPending || !valid}>
          {session ? t('Kaydet') : t('Oturumu aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function SessionDialog({ id, onClose }: { id: string; onClose(): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const cards = useMediaQuery(theme.breakpoints.down('md'));
  const q = useTrainingSession(id);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'close' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const [invitees, setInvitees] = useState<{ id: string; name: string }[]>([]);
  const options = useTrainingOptions(!!q.data?.canManage);
  const invite = useSessionMutation<string[]>((api, ids) => api.post(`/training-sessions/${id}/invite`, { membershipIds: ids }));
  const [rowError, setRowError] = useState<unknown>(null);
  const code = useSessionMutation<void>((api) => api.post(`/training-sessions/${id}/code`));
  const close = useSessionMutation<void, { attended: number; certificates: number }>((api) => api.post(`/training-sessions/${id}/close`));
  const cancel = useSessionMutation<void>((api) => api.post(`/training-sessions/${id}/cancel`, { reason: reason.trim() }));
  const s = q.data;
  const planned = s?.status === 'PLANNED';
  const manage = !!s?.canManage && planned;
  const modern = s?.counts.absent !== undefined;
  // Biten oturumda da puan verilir.
  const actions = manage || (modern && !!s?.canManage && s.status === 'DONE' && s.attendees.some((a) => a.checkedInAt));
  const invited = new Set(s?.attendees.map((a) => a.membershipId) ?? []);
  return (
    <Dialog open onClose={invite.isPending || code.isPending || close.isPending || cancel.isPending ? undefined : onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="oturum-baslik">
      <DialogTitle id="oturum-baslik">{s ? s.title : t('Oturum')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading />
        ) : !s ? (
          <ErrorAlert error={q.error} />
        ) : (
          <Stack spacing={2}>
            <Typography color="text.secondary">
              {sessionWhen(s)} · {s.location} · {t('Eğitmen: {kisi}', { kisi: s.trainerName })}
              {s.courseTitle ? ` · ${t('Kurs: {kurs}', { kurs: s.courseTitle })}` : ''}
              {s.branchName ? ` · ${s.branchName}` : ''}
            </Typography>
            {s.description && <Typography variant="body2">{s.description}</Typography>}
            {s.status === 'CANCELLED' && <Alert severity="warning">{t('İptal edildi:')}{' '}{s.cancelReason}</Alert>}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' }, gap: 1.5 }}>
              <StatTile label={t('Katılacak')} value={s.capacity ? `${s.counts.accepted}/${s.capacity}` : s.counts.accepted} />
              <StatTile label={t('Yanıt bekleyen')} value={s.counts.pending} />
              <StatTile label={t('Bekleme listesi')} value={s.counts.waitlist} trend={s.counts.waitlist ? 'neutral' : undefined} />
              <StatTile label={t('Yoklamada')} value={s.counts.attended} trend={s.counts.attended ? 'good' : undefined} note={s.counts.absent ? t('{n} kişi katılmadı', { n: s.counts.absent }) : undefined} />
            </Box>
            {s.checkInCode && (
              <SectionCard title={t('Yoklama kodu')}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} data-tour="egitim-oturum-kod">
                  <Typography component="p" variant="h4" sx={{ fontFamily: 'monospace', letterSpacing: '0.2em' }} aria-label={t('Yoklama kodu')}>
                    {s.checkInCode}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                    {t('Kodu ekrana yansıtın ya da söyleyin. Davetliler Eğitimlerim ekranına yazarak yoklamaya girer; kod oturumdan bir saat önce açılır, bittikten bir saat sonra kapanır.')}
                    {!s.checkInOpen && ' ' + t('Şu an kapalı.')}
                  </Typography>
                  <Button size="small" onClick={() => code.mutate()} disabled={code.isPending}>
                    {t('Yeni kod')}
                  </Button>
                </Stack>
              </SectionCard>
            )}
            <SectionCard title={t('Davetliler ve yoklama')}>
              {s.attendees.length === 0 ? (
                <Typography color="text.secondary">{t('Henüz davetli yok.')}</Typography>
              ) : (
                <ResponsiveTable
                  label={t('Davetliler')}
                  narrow={cards}
                  rows={s.attendees}
                  rowKey={(a) => a.membershipId}
                  card={(a) => ({
                    title: a.personName,
                    badge: <StatusBadge status={rsvpTone(a.rsvp)} label={t(RSVP_LABEL[a.rsvp])} />,
                    fields: [
                      (!!a.checkedInAt || a.attendance === 'ABSENT') && { label: t('Yoklama'), value: attendanceText(a) },
                      a.score != null && { label: t('Puan|eğitim'), value: a.score },
                      !!a.declineReason && { label: t('Neden'), value: a.declineReason },
                      !!a.certificateId && { label: t('Sertifika'), value: t('Verildi') },
                    ],
                    actions: actions ? <AttendeeActions s={s} a={a} onError={setRowError} /> : undefined,
                  })}
                >
                  <TableContainer data-tour="egitim-oturum-yoklama">
                    <Table size="small" aria-label={t('Davetliler')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{t('Kişi')}</TableCell>
                          <TableCell>{t('Yanıt')}</TableCell>
                          <TableCell>{t('Yoklama')}</TableCell>
                          <TableCell>{t('Sertifika')}</TableCell>
                          {modern && <TableCell align="right">{t('Puan|eğitim')}</TableCell>}
                          {actions && <TableCell align="right">{t('İşlem|eylem')}</TableCell>}
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {s.attendees.map((a) => (
                          <TableRow key={a.membershipId}>
                            <TableCell>{a.personName}</TableCell>
                            <TableCell>
                              <StatusBadge status={rsvpTone(a.rsvp)} label={t(RSVP_LABEL[a.rsvp])} />
                              {a.declineReason && (
                                <Typography variant="caption" color="text.secondary" display="block">
                                  {a.declineReason}
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell>{attendanceText(a)}</TableCell>
                            <TableCell>{a.certificateId ? t('Verildi') : a.completedAt ? t('Tamamladı') : '–'}</TableCell>
                            {modern && <TableCell align="right">{a.score ?? '–'}</TableCell>}
                            {actions && (
                              <TableCell align="right">
                                <AttendeeActions s={s} a={a} onError={setRowError} />
                              </TableCell>
                            )}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </ResponsiveTable>
              )}
              <ErrorAlert error={rowError} />
              {manage && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }} alignItems={{ sm: 'flex-start' }}>
                  <Autocomplete
                    multiple
                    size="small"
                    sx={{ flex: 1 }}
                    options={(options.data?.people ?? []).filter((p) => !invited.has(p.id)).map((p) => ({ id: p.id, name: p.name }))}
                    getOptionLabel={(o) => o.name}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    value={invitees}
                    onChange={(_, v) => setInvitees(v)}
                    renderInput={(p) => <TextField {...p} label={t('Davet et')} />}
                  />
                  <Button variant="outlined" disabled={!invitees.length || invite.isPending} onClick={() => invite.mutate(invitees.map((p) => p.id), { onSuccess: () => setInvitees([]) })}>
                    {t('Davet gönder')}
                  </Button>
                </Stack>
              )}
              <ErrorAlert error={invite.error} />
            </SectionCard>
            {s.status === 'DONE' && (
              <SectionCard title={t('Değerlendirme')}>
                {s.feedback.count === 0 ? (
                  <Typography color="text.secondary">{t('Henüz değerlendirme yok. Katılanlara bildirim gitti.')}</Typography>
                ) : (
                  <Stack spacing={1}>
                    <Typography>
                      {withStrong(t('Ortalama {puan} / 5', { puan: MARK }), String(s.feedback.average))} · {t('{n} kişi · dağılım (1–5): {dagilim}', { n: s.feedback.count, dagilim: s.feedback.counts.join(' · ') })}
                    </Typography>
                    {s.feedback.comments.map((c, i) => (
                      <Typography key={i} variant="body2" color="text.secondary">
                        “{c}”
                      </Typography>
                    ))}
                  </Stack>
                )}
              </SectionCard>
            )}
            {s.needs.length > 0 && (
              <Typography variant="body2" color="text.secondary">
                {t('Bağlı ihtiyaçlar:')}{' '}{s.needs.map((n) => `${n.subject} (${t(NEED_STATUS_LABEL[n.status])})`).join(', ')}
              </Typography>
            )}
            <ErrorAlert error={close.error ?? code.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {manage && (
          <>
            <Button color="error" onClick={() => setConfirm('cancel')}>
              {t('İptal et')}
            </Button>
            <Button onClick={() => setEditing(true)}>{t('Düzenle')}</Button>
            <Button variant="contained" onClick={() => setConfirm('close')} data-tour="egitim-oturum-bitir">
              {t('Oturumu bitir')}
            </Button>
          </>
        )}
        <SessionIcsButton id={id} />
        <Button onClick={onClose} disabled={invite.isPending || code.isPending || close.isPending || cancel.isPending}>{t('Kapat')}</Button>
      </DialogActions>
      {editing && s && <SessionFormDialog session={s} onClose={() => setEditing(false)} />}
      <ConfirmDialog
        open={confirm === 'close'}
        title={t('Oturum bitirilsin mi?')}
        text={s ? [s.certificate ? t('Yoklamadaki {n} kişi eğitimi tamamlamış sayılır ve sertifika alır', { n: s.counts.attended }) : t('Yoklamadaki {n} kişi eğitimi tamamlamış sayılır', { n: s.counts.attended }), s.courseTitle ? t('"{kurs}" kursu da tamamlanır', { kurs: s.courseTitle }) : ''].filter(Boolean).join('; ') + '. ' + (modern ? t('Yoklamada olmayanlar katılmadı yazılır ve yoklama artık değişmez; puan sonradan da verilebilir.') : t('Bitirilen oturum değiştirilemez.')) : ''}
        confirmLabel={t('Bitir')}
        busy={close.isPending}
        error={close.error}
        onConfirm={() => close.mutate(undefined, { onSuccess: () => setConfirm(null) })}
        onClose={() => setConfirm(null)}
      />
      <Dialog open={confirm === 'cancel'} onClose={cancel.isPending ? undefined : () => setConfirm(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('Oturum iptal edilsin mi?')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2">{t('Davetlilere iptal bildirimi gider. Bu oturuma bağlı ihtiyaçlar yeniden açılır.')}</Typography>
            <TextField label={t('Neden')} value={reason} onChange={(e) => setReason(e.target.value)} required inputProps={{ maxLength: 300 }} />
            <ErrorAlert error={cancel.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(null)} disabled={cancel.isPending}>{t('Vazgeç')}</Button>
          <Button color="error" variant="contained" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate(undefined, { onSuccess: () => setConfirm(null) })}>
            {t('İptal et')}
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}

/** Oturumun takvim dosyası (.ics): eğitmen ya da yönetici kendi takvimine ekler, davetlilere iletir. */
function SessionIcsButton({ id }: { id: string }) {
  const { api } = useSession();
  const [error, setError] = useState<unknown>(null);
  async function download() {
    setError(null);
    try {
      const out = await api.download(`/training-sessions/${id}/ics`, 'egitim.ics');
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      {error != null && <ErrorAlert error={error} />}
      <Button onClick={download}>{t('Takvim dosyası (.ics)')}</Button>
    </>
  );
}
