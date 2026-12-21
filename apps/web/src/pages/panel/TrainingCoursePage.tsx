/**
 * Kurs düzenleme (kapanış turu, k-egitim): ayarlar, hedef kitle, dersler
 * (metin, bağlantı, dosya), kısa sınav, yayın ve kişi bazında ilerleme
 * (deneme hakkını yenileme, sertifika iptali, sertifika PDF'i).
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowDownIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpIcon from '@mui/icons-material/ArrowUpward';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Radio,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate } from '../../lib/format';
import { useSession } from '../../lib/session';
import {
  COURSE_STATUS_LABEL,
  emptyAudience,
  LESSON_KIND_LABEL,
  type LessonKind,
  minutesText,
  stateTone,
  TRAINING_PATH,
  type TrainingAudience,
  type TrainingCourseDetail,
  type TrainingPersonStatus,
  type TrainingQuestion,
  useTrainingCourse,
  useTrainingMutation,
  useTrainingOptions,
} from '../../lib/training';

export function TrainingCoursePage() {
  const { id } = useParams();
  const q = useTrainingCourse(id);
  if (q.isPending) return <Loading label="Kurs yükleniyor" />;
  if (q.isError || !q.data) return <ErrorAlert error={q.error} onRetry={() => q.refetch()} />;
  return <CourseEditor course={q.data} />;
}

function CourseEditor({ course: c }: { course: TrainingCourseDetail }) {
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<'publish' | 'archive' | 'delete' | null>(null);
  const act = useTrainingMutation<'publish' | 'archive' | 'delete'>((api, a) => (a === 'delete' ? api.delete(`/training/courses/${c.id}`) : api.post(`/training/courses/${c.id}/${a}`)));
  const editable = c.canManage && c.status !== 'ARCHIVED';
  const confirmText = {
    publish: 'Kurs hedef kitleye atanır ve kişilere bildirim gider. Sonradan katılanlara da kendiliğinden atanır.',
    archive: 'Kurs personelin listesinden kalkar; verilen sertifikalar ve rapor geçmişi kalır.',
    delete: 'Taslak kurs ve dersleri silinir.',
  } as const;
  return (
    <>
      <Button component={RouterLink} to={TRAINING_PATH} startIcon={<ArrowBackIcon />} size="small" sx={{ mb: 1 }}>
        Eğitimler
      </Button>
      <PageHeader
        title={c.title}
        subtitle={`${COURSE_STATUS_LABEL[c.status]} · ${c.audienceSummary} · ${c.lessons.length} ders · ${minutesText(c.lessons.reduce((s, l) => s + l.minutes, 0))}`}
        action={
          c.canManage ? (
            <Stack direction="row" spacing={1}>
              {c.status === 'DRAFT' && (
                <Button variant="text" color="error" onClick={() => setConfirm('delete')}>
                  Sil
                </Button>
              )}
              {c.status === 'PUBLISHED' && <Button onClick={() => setConfirm('archive')}>Arşivle</Button>}
              {c.status !== 'PUBLISHED' && (
                <Button variant="contained" onClick={() => setConfirm('publish')}>
                  {c.status === 'ARCHIVED' ? 'Yeniden yayınla' : 'Yayınla'}
                </Button>
              )}
            </Stack>
          ) : undefined
        }
      />
      <Stack spacing={2.5}>
        <SettingsCard course={c} editable={editable} />
        <LessonsCard course={c} editable={editable} />
        <QuestionsCard course={c} editable={editable} />
        {c.status !== 'DRAFT' && <PeopleCard course={c} />}
      </Stack>
      {confirm && (
        <ConfirmDialog
          open
          title={confirm === 'publish' ? 'Kurs yayınlansın mı?' : confirm === 'archive' ? 'Kurs arşivlensin mi?' : 'Kurs silinsin mi?'}
          text={confirmText[confirm]}
          confirmLabel={confirm === 'publish' ? 'Yayınla' : confirm === 'archive' ? 'Arşivle' : 'Sil'}
          danger={confirm === 'delete'}
          busy={act.isPending}
          error={act.error}
          onClose={() => setConfirm(null)}
          onConfirm={() =>
            act.mutate(confirm, {
              onSuccess: () => {
                setConfirm(null);
                if (confirm === 'delete') navigate(TRAINING_PATH);
              },
            })
          }
        />
      )}
    </>
  );
}

const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

function SettingsCard({ course: c, editable }: { course: TrainingCourseDetail; editable: boolean }) {
  const options = useTrainingOptions(editable);
  const [f, setF] = useState(() => ({
    title: c.title,
    description: c.description,
    category: c.category ?? '',
    passScore: String(c.passScore),
    maxAttempts: String(c.maxAttempts),
    dueDays: c.dueDays === null ? '' : String(c.dueDays),
    certificateValidDays: c.certificateValidDays === null ? '' : String(c.certificateValidDays),
  }));
  const [aud, setAud] = useState<TrainingAudience>(c.audience ?? emptyAudience());
  const [saved, setSaved] = useState(false);
  const save = useTrainingMutation<void>((api) =>
    api.put(`/training/courses/${c.id}`, {
      title: f.title.trim(),
      description: f.description,
      category: f.category.trim() || null,
      passScore: Number(f.passScore),
      maxAttempts: Number(f.maxAttempts),
      dueDays: numOrNull(f.dueDays),
      certificateValidDays: numOrNull(f.certificateValidDays),
      audience: aud,
    }),
  );
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setSaved(false);
    setF({ ...f, [k]: e.target.value });
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, { onSuccess: () => setSaved(true) });
  }
  const o = options.data;
  const pick = <T extends { id: string }>(list: T[] | undefined, ids: string[]) => (list ?? []).filter((x) => ids.includes(x.id));
  return (
    <SectionCard title="Ayarlar ve hedef kitle">
      <Box component="form" onSubmit={submit} data-tour="egitim-ayarlar">
        <Stack spacing={2}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Kurs adı" value={f.title} onChange={set('title')} disabled={!editable} required sx={{ flex: 2 }} inputProps={{ maxLength: 160 }} />
            <TextField label="Kategori" value={f.category} onChange={set('category')} disabled={!editable} sx={{ flex: 1 }} inputProps={{ maxLength: 60 }} />
          </Stack>
          <TextField label="Açıklama" value={f.description} onChange={set('description')} disabled={!editable} multiline minRows={2} inputProps={{ maxLength: 5000 }} />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' } }}>
            <TextField label="Geçme notu (%)" type="number" value={f.passScore} onChange={set('passScore')} disabled={!editable} inputProps={{ min: 0, max: 100 }} />
            <TextField label="Deneme hakkı" type="number" value={f.maxAttempts} onChange={set('maxAttempts')} disabled={!editable} helperText="0: sınırsız" inputProps={{ min: 0, max: 20 }} />
            <TextField label="Tamamlama süresi (gün)" type="number" value={f.dueDays} onChange={set('dueDays')} disabled={!editable} helperText="Sonradan katılana katıldığı günden" inputProps={{ min: 1, max: 365 }} />
            <TextField label="Sertifika geçerliliği (gün)" type="number" value={f.certificateValidDays} onChange={set('certificateValidDays')} disabled={!editable} helperText="Boş: süresiz" inputProps={{ min: 1, max: 3650 }} />
          </Box>
          <Typography variant="subtitle2">Kimler alacak?</Typography>
          <FormControlLabel
            control={<Checkbox checked={aud.all} disabled={!editable || (o ? !o.accountScope : false)} onChange={(e) => setAud({ ...aud, all: e.target.checked })} />}
            label="Bütün çalışanlar (sonradan katılanlar dahil)"
          />
          {!aud.all && (
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
              <Autocomplete
                multiple
                options={o?.branches ?? []}
                value={pick(o?.branches, aud.branchIds)}
                getOptionLabel={(b) => `${b.businessName} › ${b.name}`}
                onChange={(_, v) => setAud({ ...aud, branchIds: v.map((x) => x.id) })}
                disabled={!editable}
                renderInput={(p) => <TextField {...p} label="Şubeler" />}
              />
              <Autocomplete
                multiple
                options={o?.roles ?? []}
                value={pick(o?.roles, aud.roleIds)}
                getOptionLabel={(r) => r.name}
                onChange={(_, v) => setAud({ ...aud, roleIds: v.map((x) => x.id) })}
                disabled={!editable}
                renderInput={(p) => <TextField {...p} label="Roller" />}
              />
              <Autocomplete
                multiple
                options={o?.businesses ?? []}
                value={pick(o?.businesses, aud.businessIds)}
                getOptionLabel={(b) => b.name}
                onChange={(_, v) => setAud({ ...aud, businessIds: v.map((x) => x.id) })}
                disabled={!editable}
                renderInput={(p) => <TextField {...p} label="İşletmeler" />}
              />
              <Autocomplete
                multiple
                options={o?.people ?? []}
                value={pick(o?.people, aud.membershipIds)}
                getOptionLabel={(p) => `${p.name} (${p.roleName})`}
                onChange={(_, v) => setAud({ ...aud, membershipIds: v.map((x) => x.id) })}
                disabled={!editable}
                renderInput={(p) => <TextField {...p} label="Kişiler" />}
              />
            </Box>
          )}
          <ErrorAlert error={save.error} />
          {saved && <Alert severity="success">Kaydedildi.</Alert>}
          {editable && (
            <Box>
              <Button type="submit" variant="outlined" disabled={save.isPending}>
                Ayarları kaydet
              </Button>
            </Box>
          )}
        </Stack>
      </Box>
    </SectionCard>
  );
}

function LessonsCard({ course: c, editable }: { course: TrainingCourseDetail; editable: boolean }) {
  const { api } = useSession();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const order = useTrainingMutation<string[]>((api, ids) => api.put(`/training/courses/${c.id}/lesson-order`, { ids }));
  const remove = useTrainingMutation<string>((api, lessonId) => api.delete(`/training/courses/${c.id}/lessons/${lessonId}`));
  const move = (i: number, d: -1 | 1) => {
    const ids = c.lessons.map((l) => l.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    order.mutate(ids);
  };
  async function openFile(lessonId: string, name: string) {
    const out = await api.download(`/training/courses/${c.id}/lessons/${lessonId}/file`, name);
    saveBlob(out.blob, out.filename);
  }
  return (
    <SectionCard
      title="Dersler"
      subtitle="Metin, bağlantı (video ya da sayfa) ya da dosya (PDF, görsel, belge)."
      action={
        editable ? (
          <Button size="small" onClick={() => setAdding(true)} data-tour="egitim-ders-ekle">
            Ders ekle
          </Button>
        ) : undefined
      }
    >
      <ErrorAlert error={order.error ?? remove.error} />
      {!c.lessons.length ? (
        <EmptyState title="Ders yok" text="Kursu yayınlamak için en az bir ders ya da bir sınav sorusu gerekir." />
      ) : (
        <Stack spacing={1} role="list" aria-label="Dersler">
          {c.lessons.map((l, i) => (
            <Stack key={l.id} role="listitem" direction="row" spacing={1} alignItems="flex-start" sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                  <Typography fontWeight={600}>
                    {i + 1}. {l.title}
                  </Typography>
                  <Chip size="small" variant="outlined" label={LESSON_KIND_LABEL[l.kind]} />
                  {l.minutes > 0 && (
                    <Typography variant="caption" color="text.secondary">
                      {minutesText(l.minutes)}
                    </Typography>
                  )}
                </Stack>
                {l.kind === 'LINK' && l.url && (
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    {l.url}
                  </Typography>
                )}
                {l.kind === 'FILE' &&
                  (l.file ? (
                    <Button size="small" onClick={() => openFile(l.id, l.file?.name ?? 'ders')}>
                      {l.file.name}
                    </Button>
                  ) : (
                    editable && <FileUpload courseId={c.id} lessonId={l.id} />
                  ))}
                {l.body && (
                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', mt: 0.5 }}>
                    {l.body.length > 280 ? `${l.body.slice(0, 280)}…` : l.body}
                  </Typography>
                )}
              </Box>
              {editable && (
                <Stack direction="row">
                  <IconButton size="small" aria-label={`${l.title} dersini yukarı al`} disabled={i === 0 || order.isPending} onClick={() => move(i, -1)}>
                    <ArrowUpIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" aria-label={`${l.title} dersini aşağı al`} disabled={i === c.lessons.length - 1 || order.isPending} onClick={() => move(i, 1)}>
                    <ArrowDownIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" aria-label={`${l.title} dersini sil`} onClick={() => setRemoving(l.id)}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Stack>
              )}
            </Stack>
          ))}
        </Stack>
      )}
      {adding && <LessonDialog courseId={c.id} onClose={() => setAdding(false)} />}
      <ConfirmDialog
        open={!!removing}
        title="Ders silinsin mi?"
        text="Bu dersi bitirmiş kişilerin ilerlemesinden düşer; kursu tamamlamış olanların sertifikası değişmez."
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing, { onSuccess: () => setRemoving(null) })}
      />
    </SectionCard>
  );
}

function FileUpload({ courseId, lessonId }: { courseId: string; lessonId: string }) {
  const upload = useTrainingMutation<File>((api, file) => {
    const form = new FormData();
    form.append('file', file);
    return api.upload(`/training/courses/${courseId}/lessons/${lessonId}/file`, form);
  });
  return (
    <Box sx={{ mt: 0.5 }}>
      <Button size="small" variant="outlined" component="label" disabled={upload.isPending}>
        Dosya yükle
        <input hidden type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
      </Button>
      <ErrorAlert error={upload.error} />
    </Box>
  );
}

function LessonDialog({ courseId, onClose }: { courseId: string; onClose(): void }) {
  const [kind, setKind] = useState<LessonKind>('TEXT');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [minutes, setMinutes] = useState('5');
  const add = useTrainingMutation<void>((api) => api.post(`/training/courses/${courseId}/lessons`, { title: title.trim(), kind, body, url: kind === 'LINK' ? url.trim() : null, minutes: Number(minutes) || 0 }));
  function submit(e: FormEvent) {
    e.preventDefault();
    add.mutate(undefined, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth component="form" onSubmit={submit}>
      <DialogTitle>Ders ekle</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select label="Ders türü" value={kind} onChange={(e) => setKind(e.target.value as LessonKind)}>
            {(['TEXT', 'LINK', 'FILE'] as const).map((k) => (
              <MenuItem key={k} value={k}>
                {LESSON_KIND_LABEL[k]}
              </MenuItem>
            ))}
          </TextField>
          <TextField label="Başlık" value={title} onChange={(e) => setTitle(e.target.value)} required autoFocus inputProps={{ maxLength: 160 }} />
          {kind === 'LINK' && <TextField label="Bağlantı" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="https://" type="url" />}
          <TextField label={kind === 'TEXT' ? 'Ders metni' : 'Not (isteğe bağlı)'} value={body} onChange={(e) => setBody(e.target.value)} multiline minRows={kind === 'TEXT' ? 6 : 2} required={kind === 'TEXT'} inputProps={{ maxLength: 20000 }} />
          <TextField label="Tahmini süre (dakika)" type="number" value={minutes} onChange={(e) => setMinutes(e.target.value)} inputProps={{ min: 0, max: 600 }} />
          {kind === 'FILE' && <Alert severity="info">Dersi kaydettikten sonra listede “Dosya yükle” ile dosyayı ekleyin.</Alert>}
          <ErrorAlert error={add.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button type="submit" variant="contained" disabled={add.isPending}>
          Ekle
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const blankQuestion = (): TrainingQuestion => ({ text: '', options: ['', ''], correctIndex: 0, explanation: null });

function QuestionsCard({ course: c, editable }: { course: TrainingCourseDetail; editable: boolean }) {
  const [qs, setQs] = useState<TrainingQuestion[]>(c.questions);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setQs(c.questions);
  }, [c.questions, dirty]);
  const save = useTrainingMutation<void>((api) =>
    api.put(`/training/courses/${c.id}/questions`, { questions: qs.map((q) => ({ text: q.text.trim(), options: q.options.map((o) => o.trim()), correctIndex: q.correctIndex, explanation: q.explanation?.trim() || null })) }),
  );
  const update = (i: number, next: TrainingQuestion) => {
    setDirty(true);
    setQs(qs.map((q, j) => (j === i ? next : q)));
  };
  return (
    <SectionCard title="Kısa sınav" subtitle={`Geçme notu %${c.passScore}${c.maxAttempts ? ` · ${c.maxAttempts} deneme hakkı` : ' · sınırsız deneme'}. Doğru şık, kişi geçince ya da hakkı bitince gösterilir.`}>
      <Stack spacing={2} data-tour="egitim-sinav">
        {!qs.length && <Typography color="text.secondary">Sınav yok: kişi dersleri bitirince kursu tamamlar.</Typography>}
        {qs.map((q, i) => (
          <Box key={q.id ?? `yeni-${i}`} sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <Stack direction="row" spacing={1} alignItems="flex-start">
              <TextField label={`${i + 1}. soru`} value={q.text} onChange={(e) => update(i, { ...q, text: e.target.value })} disabled={!editable} fullWidth multiline inputProps={{ maxLength: 500 }} />
              {editable && (
                <IconButton
                  aria-label={`${i + 1}. soruyu sil`}
                  onClick={() => {
                    setDirty(true);
                    setQs(qs.filter((_, j) => j !== i));
                  }}
                >
                  <DeleteIcon fontSize="small" />
                </IconButton>
              )}
            </Stack>
            <Stack spacing={1} sx={{ mt: 1, pl: { sm: 2 } }} role="radiogroup" aria-label={`${i + 1}. sorunun şıkları`}>
              {q.options.map((o, k) => (
                <Stack key={k} direction="row" spacing={1} alignItems="center">
                  <Radio checked={q.correctIndex === k} onChange={() => update(i, { ...q, correctIndex: k })} disabled={!editable} inputProps={{ 'aria-label': `${k + 1}. şık doğru` }} />
                  <TextField size="small" value={o} placeholder={`${k + 1}. şık`} onChange={(e) => update(i, { ...q, options: q.options.map((x, m) => (m === k ? e.target.value : x)) })} disabled={!editable} fullWidth inputProps={{ maxLength: 200 }} />
                  {editable && q.options.length > 2 && (
                    <IconButton
                      size="small"
                      aria-label={`${k + 1}. şıkkı sil`}
                      onClick={() => update(i, { ...q, options: q.options.filter((_, m) => m !== k), correctIndex: q.correctIndex === k ? 0 : q.correctIndex > k ? q.correctIndex - 1 : q.correctIndex })}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              ))}
              {editable && q.options.length < 6 && (
                <Box>
                  <Button size="small" onClick={() => update(i, { ...q, options: [...q.options, ''] })}>
                    Şık ekle
                  </Button>
                </Box>
              )}
              <TextField size="small" label="Açıklama (doğru cevapla gösterilir)" value={q.explanation ?? ''} onChange={(e) => update(i, { ...q, explanation: e.target.value })} disabled={!editable} inputProps={{ maxLength: 500 }} />
            </Stack>
          </Box>
        ))}
        <ErrorAlert error={save.error} />
        {editable && (
          <Stack direction="row" spacing={1}>
            <Button
              onClick={() => {
                setDirty(true);
                setQs([...qs, blankQuestion()]);
              }}
              disabled={qs.length >= 40}
            >
              Soru ekle
            </Button>
            <Button variant="outlined" disabled={!dirty || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => setDirty(false) })}>
              Sınavı kaydet
            </Button>
          </Stack>
        )}
      </Stack>
    </SectionCard>
  );
}

function PeopleCard({ course: c }: { course: TrainingCourseDetail }) {
  const { api } = useSession();
  const reset = useTrainingMutation<string>((api, membershipId) => api.post(`/training/courses/${c.id}/people/${membershipId}/reset-attempts`));
  const revoke = useTrainingMutation<string>((api, certId) => api.post(`/training/certificates/${certId}/revoke`));
  const [revoking, setRevoking] = useState<TrainingPersonStatus | null>(null);
  async function pdf(p: TrainingPersonStatus) {
    if (!p.certificate) return;
    const out = await api.download(`/training/certificates/${p.certificate.id}/pdf`, `sertifika-${p.certificate.number}.pdf`);
    saveBlob(out.blob, out.filename);
  }
  const actions = (p: TrainingPersonStatus) =>
    c.canManage ? (
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
        {p.state === 'FAILED' && (
          <Button size="small" onClick={() => reset.mutate(p.membershipId)} aria-label={`${p.name} için deneme hakkını yenile`}>
            Hakkı yenile
          </Button>
        )}
        {p.certificate && (
          <>
            <Button size="small" onClick={() => pdf(p)} aria-label={`${p.name} sertifikasını indir`}>
              Sertifika
            </Button>
            <Button size="small" color="error" onClick={() => setRevoking(p)} aria-label={`${p.name} sertifikasını iptal et`}>
              İptal
            </Button>
          </>
        )}
      </Stack>
    ) : null;
  return (
    <SectionCard title="Kişiler" subtitle="Süresi geçenler üstte.">
      <ErrorAlert error={reset.error} />
      {!c.people.length ? (
        <EmptyState title="Atanmış kimse yok" text="Hedef kitleyi genişletin ya da ekibe kişi ekleyin." />
      ) : (
        <ResponsiveTable
          label="Kişiler"
          rows={c.people}
          rowKey={(p) => p.membershipId}
          card={(p) => ({
            title: p.name,
            subtitle: p.roleName,
            badge: <StatusBadge status={stateTone(p)} label={p.stateLabel} />,
            amount: `%${p.percent}`,
            fields: [{ label: 'Son gün', value: p.dueDay ? fmtDate(p.dueDay) : '–' }, { label: 'Deneme', value: p.attempts }, p.certificate && { label: 'Sertifika', value: p.certificate.number }],
            actions: actions(p),
          })}
        >
          <TableContainer>
            <Table size="small" aria-label="Kişiler">
              <TableHead>
                <TableRow>
                  <TableCell>Kişi</TableCell>
                  <TableCell>Durum</TableCell>
                  <TableCell align="right">İlerleme</TableCell>
                  <TableCell align="right">Deneme</TableCell>
                  <TableCell align="right">En iyi puan</TableCell>
                  <TableCell>Son gün</TableCell>
                  <TableCell>Sertifika</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {c.people.map((p) => (
                  <TableRow key={p.membershipId}>
                    <TableCell>
                      {p.name}
                      <Typography variant="caption" color="text.secondary" display="block">
                        {p.roleName}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={stateTone(p)} label={p.stateLabel} />
                    </TableCell>
                    <TableCell align="right">%{p.percent}</TableCell>
                    <TableCell align="right">{p.attempts}</TableCell>
                    <TableCell align="right">{p.bestScore ?? '–'}</TableCell>
                    <TableCell>{p.dueDay ? fmtDate(p.dueDay) : '–'}</TableCell>
                    <TableCell>{p.certificate?.number ?? '–'}</TableCell>
                    <TableCell align="right">{actions(p)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>
      )}
      <ConfirmDialog
        open={!!revoking}
        title="Sertifika iptal edilsin mi?"
        text={`${revoking?.name ?? ''} kişisinin sertifikası geçersiz sayılır ve eğitimi yeniden tamamlaması gerekir. Numarayla sorgulayan "İptal edildi" görür.`}
        confirmLabel="İptal et"
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onClose={() => setRevoking(null)}
        onConfirm={() => revoking?.certificate && revoke.mutate(revoking.certificate.id, { onSuccess: () => setRevoking(null) })}
      />
    </SectionCard>
  );
}
