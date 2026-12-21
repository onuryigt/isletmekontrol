/**
 * Eğitimler (kapanış turu, k-egitim): kurs listesi, yüz yüze oturumlar,
 * eğitim ihtiyaçları, tamamlama raporu ve sertifika doğrulama. Kursun içeriği `/panel/egitim/:id` sayfasında
 * düzenlenir.
 */
import AddIcon from '@mui/icons-material/Add';
import DownloadIcon from '@mui/icons-material/DownloadOutlined';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useAccess, useSession } from '../../lib/session';
import {
  COURSE_STATUS_LABEL,
  minutesText,
  stateTone,
  TRAINING_PATH,
  type TrainingCertificateView,
  type TrainingCourseRow,
  trainingReportPath,
  useTrainingCourses,
  useTrainingMutation,
  useTrainingOptions,
  useTrainingReport,
} from '../../lib/training';
import { useUrlParam } from './stock/common';
import { NeedsTab } from './training/NeedsTab';
import { SessionsTab } from './training/SessionsTab';

const TABS = [
  { key: 'kurslar', label: 'Kurslar' },
  { key: 'oturumlar', label: 'Oturumlar' },
  { key: 'ihtiyaclar', label: 'İhtiyaçlar' },
  { key: 'rapor', label: 'Tamamlama raporu' },
  { key: 'dogrula', label: 'Sertifika doğrula' },
] as const;

export function TrainingPage() {
  const [tab, setTab] = useUrlParam('sekme', 'kurslar');
  const { data: access } = useAccess();
  const canManage = can(access, 'PERSONNEL_MANAGE');
  const [creating, setCreating] = useState(false);
  const current = TABS.some((t) => t.key === tab) ? tab : 'kurslar';
  return (
    <>
      <PageHeader
        title="Eğitimler"
        subtitle="Kurs hazırlayın, ekibe atayın; kim tamamladı, kimin süresi geçti, kimin sertifikası dolmak üzere görün."
        action={
          canManage ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              Yeni kurs
            </Button>
          ) : undefined
        }
      />
      <Tabs value={current} onChange={(_, v) => setTab(v)} aria-label="Eğitim bölümleri" sx={{ mb: 2 }} variant="scrollable" allowScrollButtonsMobile>
        {TABS.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      <Box role="tabpanel">
        {current === 'kurslar' && <CoursesTab />}
        {current === 'oturumlar' && <SessionsTab />}
        {current === 'ihtiyaclar' && <NeedsTab />}
        {current === 'rapor' && <ReportTab />}
        {current === 'dogrula' && <VerifyTab />}
      </Box>
      {creating && <CreateCourseDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function CoursesTab() {
  const q = useTrainingCourses();
  const navigate = useNavigate();
  const open = (c: TrainingCourseRow) => navigate(`${TRAINING_PATH}/${c.id}`);
  if (q.isPending) return <Loading label="Kurslar yükleniyor" />;
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data ?? [];
  if (!rows.length) return <EmptyState title="Henüz kurs yok" text="Yeni kurs düğmesiyle ilk eğitimi hazırlayın: ders ekleyin, isterseniz kısa bir sınav yazın, kime atanacağını seçip yayınlayın." />;
  return (
    <ResponsiveTable
      label="Kurslar"
      rows={rows}
      rowKey={(c) => c.id}
      card={(c) => ({
        title: c.title,
        subtitle: c.audienceSummary,
        badge: <StatusBadge status={c.status === 'PUBLISHED' ? 'ontrack' : c.status === 'DRAFT' ? 'info' : 'locked'} label={COURSE_STATUS_LABEL[c.status]} />,
        amount: `${c.counts.completed}/${c.counts.assigned}`,
        amountLabel: 'Tamamlayan',
        fields: [
          { label: 'Ders', value: `${c.lessonCount} ders · ${minutesText(c.minutes)}` },
          { label: 'Sınav', value: c.questionCount ? `${c.questionCount} soru` : 'Yok' },
          c.counts.overdue > 0 && { label: 'Süresi geçen', value: c.counts.overdue },
        ],
        onOpen: () => open(c),
        tone: c.counts.overdue > 0 ? 'warning' : undefined,
      })}
    >
      <TableContainer>
        <Table size="small" aria-label="Kurslar">
          <TableHead>
            <TableRow>
              <TableCell>Kurs</TableCell>
              <TableCell>Durum</TableCell>
              <TableCell>Hedef kitle</TableCell>
              <TableCell align="right">Ders</TableCell>
              <TableCell align="right">Sınav</TableCell>
              <TableCell align="right">Tamamlayan</TableCell>
              <TableCell align="right">Süren</TableCell>
              <TableCell align="right">Süresi geçen</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((c) => (
              <TableRow key={c.id} hover onClick={() => open(c)} sx={{ cursor: 'pointer' }}>
                <TableCell>
                  <Typography variant="body2" fontWeight={600}>
                    {c.title}
                  </Typography>
                  {c.category && (
                    <Typography variant="caption" color="text.secondary">
                      {c.category}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  <StatusBadge status={c.status === 'PUBLISHED' ? 'ontrack' : c.status === 'DRAFT' ? 'info' : 'locked'} label={COURSE_STATUS_LABEL[c.status]} />
                </TableCell>
                <TableCell>{c.audienceSummary}</TableCell>
                <TableCell align="right">
                  {c.lessonCount} · {minutesText(c.minutes)}
                </TableCell>
                <TableCell align="right">{c.questionCount ? `${c.questionCount} soru` : '–'}</TableCell>
                <TableCell align="right">
                  {c.counts.completed}/{c.counts.assigned}
                </TableCell>
                <TableCell align="right">{c.counts.inProgress}</TableCell>
                <TableCell align="right">{c.counts.overdue || '–'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </ResponsiveTable>
  );
}

function CreateCourseDialog({ onClose }: { onClose(): void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const create = useTrainingMutation<{ title: string; category: string }, { id: string }>((api, v) =>
    api.post<{ id: string }>('/training/courses', { title: v.title, category: v.category || null, audience: { all: true } }),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate({ title: title.trim(), category: category.trim() }, { onSuccess: (r) => navigate(`${TRAINING_PATH}/${r.id}`) });
  }
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>Yeni kurs</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label="Kurs adı" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus inputProps={{ maxLength: 160, minLength: 3 }} />
          <TextField label="Kategori (isteğe bağlı)" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Hijyen, servis, kasa…" inputProps={{ maxLength: 60 }} />
          <Typography variant="body2" color="text.secondary">
            Kurs taslak olarak açılır. Dersleri, sınavı ve hedef kitleyi sonraki ekranda belirleyip yayınlarsınız.
          </Typography>
          <ErrorAlert error={create.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button type="submit" variant="contained" disabled={create.isPending || title.trim().length < 3}>
          Oluştur
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ReportTab() {
  const { api } = useSession();
  const courses = useTrainingCourses();
  const options = useTrainingOptions();
  const [courseId, setCourseId] = useUrlParam('kurs');
  const [branchId, setBranchId] = useUrlParam('sube');
  const q = useTrainingReport({ courseId: courseId || undefined, branchId: branchId || undefined });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function download(format: 'csv' | 'pdf') {
    setBusy(true);
    setError(null);
    try {
      const out = await api.download(trainingReportPath({ courseId: courseId || undefined, branchId: branchId || undefined, format }), `egitim-tamamlama.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const published = (courses.data ?? []).filter((c) => c.status === 'PUBLISHED');
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} role="group" aria-label="Süzgeçler" data-tour="egitim-rapor-suzgec">
        <TextField select size="small" label="Kurs" value={courseId} onChange={(e) => setCourseId(e.target.value)} sx={{ minWidth: 220 }}>
          <MenuItem value="">Bütün kurslar</MenuItem>
          {published.map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.title}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 200 }}>
          <MenuItem value="">Bütün şubeler</MenuItem>
          {(options.data?.branches ?? []).map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.businessName} › {b.name}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Button startIcon={<DownloadIcon />} disabled={busy || !q.data?.people.length} onClick={() => download('csv')}>
          CSV
        </Button>
        <Button startIcon={<DownloadIcon />} disabled={busy || !q.data?.people.length} onClick={() => download('pdf')}>
          PDF
        </Button>
      </Stack>
      <ErrorAlert error={error} />
      {q.isPending ? (
        <Loading label="Rapor hazırlanıyor" />
      ) : q.isError || !q.data ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data.people.length ? (
        <EmptyState title="Raporda kimse yok" text="Yayında bir kurs ve ona atanmış kişi olunca tamamlama durumu burada görünür." />
      ) : (
        <>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
            <StatTile label="Tamamlama oranı" value={`%${q.data.totals.rate}`} note={`${q.data.totals.completed} / ${q.data.totals.assigned} atama`} />
            <StatTile label="Süren" value={q.data.totals.inProgress} />
            <StatTile label="Süresi geçen" value={q.data.totals.overdue} trend={q.data.totals.overdue ? 'bad' : 'neutral'} />
            <StatTile label="30 günde dolacak sertifika" value={q.data.expiringSoon.length} />
          </Box>
          {q.data.branches.length > 1 && (
            <ResponsiveTable
              label="Şube kırılımı"
              rows={q.data.branches}
              rowKey={(b) => b.id || 'all'}
              card={(b) => ({ title: b.name, subtitle: b.businessName, amount: `%${b.rate}`, amountLabel: 'Tamamlama', fields: [{ label: 'Atama', value: b.assigned }, { label: 'Süresi geçen', value: b.overdue }] })}
            >
              <TableContainer>
                <Table size="small" aria-label="Şube kırılımı">
                  <TableHead>
                    <TableRow>
                      <TableCell>Şube</TableCell>
                      <TableCell align="right">Atama</TableCell>
                      <TableCell align="right">Tamamlayan</TableCell>
                      <TableCell align="right">Başlamayan</TableCell>
                      <TableCell align="right">Süresi geçen</TableCell>
                      <TableCell align="right">Oran</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {q.data.branches.map((b) => (
                      <TableRow key={b.id || 'all'}>
                        <TableCell>{b.businessName ? `${b.businessName} › ${b.name}` : b.name}</TableCell>
                        <TableCell align="right">{b.assigned}</TableCell>
                        <TableCell align="right">{b.completed}</TableCell>
                        <TableCell align="right">{b.notStarted}</TableCell>
                        <TableCell align="right">{b.overdue}</TableCell>
                        <TableCell align="right">%{b.rate}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
          <ResponsiveTable
            label="Kişiler"
            rows={q.data.people}
            rowKey={(p) => `${p.courseId}:${p.membershipId}`}
            card={(p) => ({
              title: p.name,
              subtitle: p.courseTitle,
              badge: <StatusBadge status={stateTone(p)} label={p.stateLabel} />,
              amount: `%${p.percent}`,
              fields: [{ label: 'Son gün', value: p.dueDay ? fmtDate(p.dueDay) : '–' }, p.certificate && { label: 'Sertifika', value: p.certificate.number }],
            })}
          >
            <TableContainer>
              <Table size="small" aria-label="Kişiler">
                <TableHead>
                  <TableRow>
                    <TableCell>Kişi</TableCell>
                    <TableCell>Kurs</TableCell>
                    <TableCell>Durum</TableCell>
                    <TableCell align="right">İlerleme</TableCell>
                    <TableCell align="right">Puan</TableCell>
                    <TableCell>Son gün</TableCell>
                    <TableCell>Sertifika</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {q.data.people.map((p) => (
                    <TableRow key={`${p.courseId}:${p.membershipId}`}>
                      <TableCell>
                        {p.name}
                        <Typography variant="caption" color="text.secondary" display="block">
                          {p.roleName}
                          {p.branchNames.length ? ` · ${p.branchNames.join(', ')}` : ''}
                        </Typography>
                      </TableCell>
                      <TableCell>{p.courseTitle}</TableCell>
                      <TableCell>
                        <StatusBadge status={stateTone(p)} label={p.stateLabel} />
                      </TableCell>
                      <TableCell align="right">%{p.percent}</TableCell>
                      <TableCell align="right">{p.bestScore ?? '–'}</TableCell>
                      <TableCell>{p.dueDay ? fmtDate(p.dueDay) : '–'}</TableCell>
                      <TableCell>
                        {p.certificate ? (
                          <>
                            {p.certificate.number}
                            {p.certificate.expiresAt && (
                              <Typography variant="caption" color="text.secondary" display="block">
                                {fmtDate(p.certificate.expiresAt.slice(0, 10))} tarihine kadar
                              </Typography>
                            )}
                          </>
                        ) : (
                          '–'
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </ResponsiveTable>
        </>
      )}
    </Stack>
  );
}

function VerifyTab() {
  const { api } = useSession();
  const [number, setNumber] = useState('');
  const [result, setResult] = useState<TrainingCertificateView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.get<TrainingCertificateView>(`/training/certificates/verify?number=${encodeURIComponent(number.trim().toUpperCase())}`));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack spacing={2} sx={{ maxWidth: 560 }}>
      <Typography variant="body2" color="text.secondary">
        Sertifikanın üstündeki numarayı yazın. Doğrulama kodu belgedekiyle aynı değilse belge üzerinde oynanmıştır.
      </Typography>
      <Stack direction="row" spacing={1} component="form" onSubmit={submit} data-tour="egitim-dogrula">
        <TextField size="small" label="Sertifika numarası" placeholder="EGT-2027-XXXXXXXX" value={number} onChange={(e) => setNumber(e.target.value)} sx={{ flex: 1 }} inputProps={{ maxLength: 24 }} />
        <Button type="submit" variant="outlined" disabled={busy || number.trim().length < 10}>
          Doğrula
        </Button>
      </Stack>
      <ErrorAlert error={error} />
      {result && (
        <Alert severity={result.valid ? 'success' : 'warning'}>
          <Typography fontWeight={600}>
            {result.personName} · {result.courseTitle}
          </Typography>
          <Typography variant="body2">
            {result.validity}. Veriliş: {fmtDate(result.issuedAt.slice(0, 10))}
            {result.expiresAt ? ` · Geçerlilik: ${fmtDate(result.expiresAt.slice(0, 10))}` : ' · Süresiz'}
            {result.score !== null ? ` · Puan: ${result.score}` : ''}
          </Typography>
          <Typography variant="body2">Doğrulama kodu: {result.verification}</Typography>
        </Alert>
      )}
    </Stack>
  );
}
