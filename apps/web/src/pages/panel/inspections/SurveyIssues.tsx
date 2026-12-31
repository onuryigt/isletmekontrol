/**
 * Günlük ankette tekrar eden sorunlar: hangi soru, hangi şube, ne zamandır.
 * Görev buradan verilir; bitince sonraki yanıtlardan işe yarayıp yaramadığı
 * aynı satırda okunur.
 */
import { Box, Button, Collapse, Link, Stack, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { QuickTaskButton, QuickTaskDialog, type QuickTaskProps } from '../../../components/QuickTask';
import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtDate } from '../../../lib/format';
import { useAccountQuery } from '../../../lib/queries';

export interface SurveyIssue {
  state: 'RETURNED' | 'REPEATING' | 'TASKED' | 'CLEARED' | 'CHECKING' | 'FIXED';
  streak: number;
  noDays: number;
  answeredDays: number;
  since: string | null;
  lastDay: string;
  lastNo: number;
  lastYes: number;
  onlyPerson: string | null;
  reasons: { day: string; personName: string; reason: string }[];
  after: { days: number; noDays: number } | null;
  formId: string;
  formName: string;
  questionId: string;
  text: string;
  branchId: string;
  branchName: string;
  task: { id: string; title: string; done: boolean; assigneeName: string | null; overdue: boolean; completedAt: string | null } | null;
  canTask: boolean;
}
interface IssueList { days: number; items: SurveyIssue[] }

/** Eski sunucuda adres yoktur: bölüm hiç çizilmez, sonuçlar eskisi gibi açılır. */
export const useSurveyIssues = (enabled = true) => useAccountQuery<IssueList>('survey-issues', '/inspection-surveys/issues', enabled);

/** Karar bekleyenler: görevi yok ya da görev bitmiş ama sorun geri gelmiş. */
export const waitingIssues = (list: IssueList | undefined, formId: string) => (list?.items ?? []).filter((i) => i.formId === formId && (i.state === 'REPEATING' || i.state === 'RETURNED'));

const since = (i: SurveyIssue) =>
  i.streak >= 2
    ? t('Son {n} anket gününün hepsinde "Hayır" · {tarih} gününden beri', { n: i.streak, tarih: fmtDate(i.since!) })
    : t('Yanıtlanan {toplam} günün {n} gününde "Hayır"', { n: i.noDays, toplam: i.answeredDays });

function outcome(i: SurveyIssue): { status: 'critical' | 'behind' | 'ontrack' | 'info'; label: string } {
  const who = i.task?.assigneeName;
  const done = i.task?.completedAt ? fmtDate(i.task.completedAt) : '';
  switch (i.state) {
    case 'RETURNED': return { status: 'critical', label: t('Görev {tarih} günü bitti, sorun geri geldi', { tarih: done }) };
    case 'REPEATING': return { status: 'behind', label: t('Görevi yok') };
    case 'TASKED': return i.task?.overdue
      ? { status: 'behind', label: who ? t('Görev gecikti: {ad}', { ad: who }) : t('Görev gecikti') }
      : { status: 'info', label: who ? t('Görev sürüyor: {ad}', { ad: who }) : t('Görev sürüyor') };
    case 'CLEARED': return { status: 'ontrack', label: t('Son yanıt "Evet"; görev hâlâ açık') };
    case 'CHECKING': return { status: 'info', label: t('Görev bitti, sonraki anket bekleniyor') };
    case 'FIXED': return { status: 'ontrack', label: t('Görev {tarih} günü bitti, sorun düzeldi', { tarih: done }) };
  }
}

const reasonLines = (i: SurveyIssue) => i.reasons.map((r) => `${fmtDate(r.day)} · ${r.personName}: ${r.reason}`);

const taskOf = (i: SurveyIssue): QuickTaskProps => ({
  branchId: i.branchId,
  title: i.text,
  about: `${i.text} (${i.branchName})`,
  // Görevi bütün şube görebilir: şikâyeti kimin yazdığı görevde yer almaz.
  description: [`${i.formName}: ${since(i)}`, ...i.reasons.map((r) => `${fmtDate(r.day)}: ${r.reason}`)].join('\n'),
  send: { path: '/inspection-surveys/tasks', wrap: (task) => ({ formId: i.formId, questionId: i.questionId, task }), refresh: ['survey-issues'] },
});

function IssueRow({ i, onTask }: { i: SurveyIssue; onTask(): void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const o = outcome(i);
  const active = i.state === 'REPEATING' || i.state === 'RETURNED';
  const why = reasonLines(i);
  return (
    <Box component="li" sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
      <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{i.text}</Typography>
      <Typography variant="body2" color="text.secondary">{i.branchName} · {since(i)}</Typography>
      <StatusBadge status={o.status} label={o.label} />
      <Stack direction="row" alignItems="center" flexWrap="wrap" columnGap={1.5}>
        {active && i.canTask && <QuickTaskButton {...taskOf(i)} onOpen={onTask} />}
        {i.task && !i.task.done && <Link component={RouterLink} to="/panel/gorevler" variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{t('Görevlere git')}</Link>}
        <Button size="small" color="inherit" aria-expanded={open} aria-controls={id} aria-label={t('Ayrıntı: {is}', { is: `${i.text} (${i.branchName})` })} onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>{open ? t('Ayrıntıyı gizle') : t('Ayrıntı')}</Button>
      </Stack>
      <Collapse in={open} id={id} unmountOnExit>
        <Stack spacing={0.5} sx={{ typography: 'body2', color: 'text.secondary', overflowWrap: 'anywhere', pb: 0.5 }}>
          <span>{t('Son yanıtlar {tarih}: {evet} "Evet", {hayir} "Hayır"', { tarih: fmtDate(i.lastDay), evet: i.lastYes, hayir: i.lastNo })}</span>
          {i.onlyPerson && <span>{t('Yalnız {ad} "Hayır" diyor, başkası "Evet". Önce yerinde bakın.', { ad: i.onlyPerson })}</span>}
          {i.after && i.after.days > 0 && <span>{t('Görevden sonra yanıtlanan gün: {n}. "Hayır" denen: {hayir}.', { n: i.after.days, hayir: i.after.noDays })}</span>}
          {why.length ? why.map((w) => <span key={w}>{w}</span>) : <span>{t('Gerekçe yazılmamış.')}</span>}
        </Stack>
      </Collapse>
    </Box>
  );
}

export function SurveyIssues({ formId, branchId }: { formId: string; branchId: string }) {
  const id = useId();
  const [all, setAll] = useState(false);
  // Görev açılınca satırın yeri değişir: pencere satırda değil burada durur.
  const [task, setTask] = useState<QuickTaskProps | null>(null);
  const q = useSurveyIssues();
  const items = (q.data?.items ?? []).filter((i) => i.formId === formId && (!branchId || i.branchId === branchId));
  if (!q.data || !items.length) return null;
  const shown = all ? items : items.slice(0, 3);
  return (
    <Box component="section" aria-labelledby={id} sx={{ mb: 2 }}>
      <Typography id={id} variant="subtitle2" component="h3">{t('Tekrar eden sorunlar')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>{t('Bugüne kadarki {n} gün; yukarıdaki tarihlerden bağımsız.', { n: q.data.days })}</Typography>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>{shown.map((i) => <IssueRow key={`${i.questionId}-${i.branchId}`} i={i} onTask={() => setTask(taskOf(i))} />)}</Box>
      {items.length > 3 && <Button size="small" onClick={() => setAll(!all)} sx={{ minHeight: 44 }}>{all ? t('Daha az göster') : t('Hepsini göster ({n})', { n: items.length })}</Button>}
      {task && <QuickTaskDialog {...task} onClose={() => setTask(null)} />}
    </Box>
  );
}
