/**
 * Eğitimlerim (kapanış turu, k-egitim): personel kendisine atanan kursları
 * görür, dersleri bitirir, sınava girer, sertifikasını indirir; yüz yüze
 * oturumlara yanıt verir, kodla yoklamaya girer ve eğitim ihtiyacını bildirir.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  FormControlLabel,
  LinearProgress,
  Link,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate } from '../../lib/format';
import { useSession } from '../../lib/session';
import {
  LESSON_KIND_LABEL,
  minutesText,
  MY_TRAINING_PATH,
  type MyTrainingDetail,
  type QuizResult,
  stateTone,
  type TrainingCertificateView,
  useMyTraining,
  useMyTrainingCourse,
  useTrainingMutation,
} from '../../lib/training';
import { CheckInCard, MyNeedsSection, MySessionsSection } from './MyTrainingSessions';
import { StaffShell } from './StaffShell';
import { t } from '../../i18n';

function useCertificatePdf() {
  const { api } = useSession();
  const [error, setError] = useState<unknown>(null);
  async function open(c: { id: string; number: string }) {
    setError(null);
    try {
      const out = await api.download(`/training/my/certificates/${c.id}/pdf`, `sertifika-${c.number}.pdf`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(e);
    }
  }
  return { open, error };
}

export function MyTrainingPage() {
  const q = useMyTraining();
  const navigate = useNavigate();
  const cert = useCertificatePdf();
  return (
    <StaffShell title={t('Eğitimlerim')}>
      <ErrorAlert error={q.error ?? cert.error} />
      <Stack spacing={2} sx={{ mb: 2 }}>
        <CheckInCard />
        <MySessionsSection />
      </Stack>
      {q.isPending ? (
        <Loading />
      ) : !q.data || (!q.data.courses.length && !q.data.certificates.length) ? (
        <EmptyState title={t('Size atanmış kurs yok')} text={t('Yöneticiniz bir kurs atayınca burada görünür ve size bildirim gelir.')} />
      ) : (
        <Stack spacing={2}>
          {q.data.courses.map((c) => (
            <Card key={c.id} component="section" aria-label={c.title}>
              <CardActionArea onClick={() => navigate(`${MY_TRAINING_PATH}/${c.id}`)} sx={{ p: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                  <Typography fontWeight={600} sx={{ flex: 1 }}>
                    {c.title}
                  </Typography>
                  <StatusBadge status={stateTone(c)} label={c.stateLabel} />
                </Stack>
                <LinearProgress variant="determinate" value={c.percent} aria-label={t('{title} ilerlemesi', { title: c.title })} sx={{ mb: 1 }} />
                <Typography variant="body2" color="text.secondary">
                  {t('{n} ders · {sure}', { n: c.lessonCount, sure: minutesText(c.minutes) })}
                  {c.questionCount ? ` · ${t('{n} soruluk sınav', { n: c.questionCount })}` : ''}
                  {c.dueDay && c.state !== 'COMPLETED' ? t(' · son gün {tarih}', { tarih: fmtDate(c.dueDay) }) : ''}
                </Typography>
              </CardActionArea>
            </Card>
          ))}
          {q.data.certificates.length > 0 && (
            <Box component="section" aria-label={t('Sertifikalarım')}>
              <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
                {t('Sertifikalarım')}
              </Typography>
              <Stack spacing={1}>
                {q.data.certificates.map((x) => (
                  <CertificateRow key={x.id} cert={x} onOpen={() => cert.open(x)} />
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      )}
      <Box sx={{ mt: 2 }}>
        <MyNeedsSection />
      </Box>
    </StaffShell>
  );
}

function CertificateRow({ cert, onOpen }: { cert: TrainingCertificateView; onOpen(): void }) {
  return (
    <Card variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={600}>{cert.courseTitle}</Typography>
          <Typography variant="body2" color="text.secondary">
            {cert.number} · {cert.validity}
            {cert.expiresAt && cert.valid ? ` · ${t('{tarih} tarihine kadar', { tarih: fmtDate(cert.expiresAt.slice(0, 10)) })}` : ''}
          </Typography>
        </Box>
        <Button size="small" onClick={onOpen} aria-label={t('{courseTitle} sertifikasını indir', { courseTitle: cert.courseTitle })}>
          {t('PDF')}
        </Button>
      </Stack>
    </Card>
  );
}

export function MyTrainingCoursePage() {
  const { id } = useParams();
  const q = useMyTrainingCourse(id);
  return (
    <StaffShell title={q.data?.title ?? t('Eğitim')} back={MY_TRAINING_PATH}>
      <ErrorAlert error={q.error} />
      {q.isPending ? <Loading /> : q.data ? <CourseView course={q.data} /> : null}
    </StaffShell>
  );
}

function CourseView({ course: c }: { course: MyTrainingDetail }) {
  const { api } = useSession();
  const done = useTrainingMutation<string>((api, lessonId) => api.post(`/training/my/${c.id}/lessons/${lessonId}/done`));
  const restart = useTrainingMutation<void>((api) => api.post(`/training/my/${c.id}/restart`));
  const cert = useCertificatePdf();
  const [fileError, setFileError] = useState<unknown>(null);
  // Sınav geçilince kurs yenilenir ve sınav kapanır; sonucu burada tutarız.
  const [lastResult, setLastResult] = useState<QuizResult | null>(null);
  async function openFile(lessonId: string, name: string) {
    setFileError(null);
    try {
      const out = await api.download(`/training/my/${c.id}/lessons/${lessonId}/file`, name);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setFileError(e);
    }
  }
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <StatusBadge status={stateTone(c)} label={c.stateLabel} />
        <Typography variant="body2" color="text.secondary">
          {t('%{oran} tamamlandı', { oran: c.percent })}
          {c.dueDay && c.state !== 'COMPLETED' ? ` · ${t('son gün {tarih}', { tarih: fmtDate(c.dueDay) })}` : ''}
        </Typography>
      </Stack>
      <LinearProgress variant="determinate" value={c.percent} aria-label={t('İlerleme')} />
      {c.description && (
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
          {c.description}
        </Typography>
      )}
      <ErrorAlert error={done.error ?? fileError ?? cert.error ?? restart.error} />
      {c.state === 'EXPIRED' && (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={() => restart.mutate()} disabled={restart.isPending}>
              {t('Yeniden başla')}
            </Button>
          }
        >
          {t('Sertifikanızın süresi doldu. Eğitimi yeniden tamamlayıp yeni sertifika alın.')}
        </Alert>
      )}
      <Stack spacing={1.5} role="list" aria-label={t('Dersler')}>
        {c.lessons.map((l, i) => (
          <Card key={l.id} variant="outlined" role="listitem" sx={{ p: 2 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography fontWeight={600} sx={{ flex: 1 }}>
                {i + 1}. {l.title}
              </Typography>
              <Chip size="small" variant="outlined" label={t(LESSON_KIND_LABEL[l.kind])} />
              {l.done && <StatusBadge status="ahead" label={t('Bitti')} />}
            </Stack>
            {l.body && (
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', mb: 1 }}>
                {l.body}
              </Typography>
            )}
            {l.kind === 'LINK' && l.url && (
              <Link href={l.url} target="_blank" rel="noopener noreferrer" sx={{ display: 'block', mb: 1, overflowWrap: 'anywhere' }}>
                {t('Bağlantıyı aç')}
              </Link>
            )}
            {l.kind === 'FILE' && l.file && (
              <Button size="small" onClick={() => openFile(l.id, l.file?.name ?? 'ders')} sx={{ mb: 1 }}>
                {l.file.name ?? t('Dosyayı aç')}
              </Button>
            )}
            {!l.done && c.state !== 'COMPLETED' && c.state !== 'EXPIRED' && (
              <Button variant="contained" size="small" onClick={() => done.mutate(l.id)} disabled={done.isPending}>
                {t('Okudum, bitti')}
              </Button>
            )}
          </Card>
        ))}
      </Stack>
      {c.quiz && <Quiz course={c} onResult={setLastResult} />}
      {lastResult?.passed && <Alert severity="success">{t('Puanınız %{puan}. Tebrikler, eğitimi tamamladınız; sertifikanız aşağıda.', { puan: lastResult.score })}</Alert>}
      {c.state === 'FAILED' && <Alert severity="error">{t('Deneme hakkınız bitti. Yöneticiniz yeni hak tanıyınca sınava yeniden girebilirsiniz.')}</Alert>}
      {c.certificates.length > 0 && (
        <Box component="section" aria-label={t('Sertifikalar')}>
          <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 1 }}>
            {t('Sertifika')}
          </Typography>
          <Stack spacing={1}>
            {c.certificates.map((x) => (
              <CertificateRow key={x.id} cert={x} onOpen={() => cert.open(x)} />
            ))}
          </Stack>
        </Box>
      )}
    </Stack>
  );
}

function Quiz({ course: c, onResult }: { course: MyTrainingDetail; onResult(r: QuizResult): void }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => c.quiz!.map(() => null));
  const [result, setResult] = useState<QuizResult | null>(null);
  const send = useTrainingMutation<void, QuizResult>((api) => api.post<QuizResult>(`/training/my/${c.id}/quiz`, { answers }));
  const quiz = c.quiz!;
  return (
    <Card component="section" aria-label={t('Sınav')} sx={{ p: 2 }}>
      <Typography variant="h6" sx={{ mb: 0.5 }}>
        {t('Sınav')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('Geçme notu %{puan}', { puan: c.passScore })}
        {c.attemptsLeft !== null ? ` · ${t('kalan hak {n}', { n: c.attemptsLeft })}` : ''}
      </Typography>
      <Stack spacing={2}>
        {quiz.map((q, i) => {
          const r = result?.results[i];
          return (
            <Box key={q.id}>
              <Typography fontWeight={600} sx={{ mb: 0.5 }}>
                {i + 1}. {q.text}
              </Typography>
              <RadioGroup
                value={answers[i] ?? ''}
                onChange={(e) => {
                  setResult(null);
                  setAnswers(answers.map((a, j) => (j === i ? Number(e.target.value) : a)));
                }}
                aria-label={t('{deger}. soru', { deger: i + 1 })}
              >
                {q.options.map((o, k) => (
                  <FormControlLabel key={k} value={k} control={<Radio />} label={o} />
                ))}
              </RadioGroup>
              {r && (
                <Typography variant="body2" color={r.correct ? 'success.main' : 'error.main'}>
                  {r.correct ? t('Doğru') : r.correctIndex !== null ? t('Yanlış. Doğru cevap: {deger}', { deger: q.options[r.correctIndex] }) : t('Yanlış')}
                  {r.explanation ? ` · ${r.explanation}` : ''}
                </Typography>
              )}
            </Box>
          );
        })}
        <ErrorAlert error={send.error} />
        {result && (
          <Alert severity={result.passed ? 'success' : 'warning'}>
            {t('Puanınız %{puan} ({dogru}/{toplam}).', { puan: result.score, dogru: result.correct, toplam: result.total })}{' '}
            {result.passed ? t('Tebrikler, eğitimi tamamladınız; sertifikanız hazır.') : result.attemptsLeft === 0 ? t('Deneme hakkınız bitti.') : t('Dersleri gözden geçirip yeniden deneyin.')}
          </Alert>
        )}
        <Box>
          <Button variant="contained" disabled={send.isPending || answers.some((a) => a === null)} onClick={() => send.mutate(undefined, { onSuccess: (r) => { setResult(r); onResult(r); } })}>
            {t('Cevapları gönder')}
          </Button>
        </Box>
      </Stack>
    </Card>
  );
}
