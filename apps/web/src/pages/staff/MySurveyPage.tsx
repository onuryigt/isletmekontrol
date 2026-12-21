/**
 * Günlük anket (üstünlük turu, u-personel): personel vardiya başında
 * yöneticinin "günlük anket" olarak işaretlediği formu doldurur. Her soru
 * tek dokunuşla Evet / Hayır; günde bir kez. Ana ekrandaki kart yalnız
 * bekleyen anket varken görünür.
 */
import ChecklistIcon from '@mui/icons-material/ChecklistOutlined';
import { Alert, Box, Button, Card, CardActionArea, CardContent, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { useAccountQuery } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { StaffShell } from './StaffShell';
import { currentLocale, t } from '../../i18n';

export const MY_SURVEY_PATH = '/m/anket';

export interface MySurveyItem {
  formId: string;
  formName: string;
  description: string | null;
  branchId: string;
  branchName: string;
  businessName: string;
  day: string;
  questions: { id: string; text: string; guidance: string | null }[];
  answered: boolean;
  answeredBranchId: string | null;
  answeredAt: string | null;
  yesCount: number | null;
  total: number | null;
}

export const useMySurveys = () => useAccountQuery<{ items: MySurveyItem[] }>('my-surveys', '/inspection-surveys/my');

/** Aynı form iki şubede görünüyorsa tek satır: yanıtlanmışsa yanıtlanan şube, yoksa ilki. */
export function surveyItems(items: MySurveyItem[]): MySurveyItem[] {
  const out = new Map<string, MySurveyItem>();
  for (const it of items) {
    const prev = out.get(it.formId);
    if (!prev || (it.answered && it.answeredBranchId === it.branchId)) out.set(it.formId, it);
  }
  return [...out.values()];
}

export function MySurveyCard() {
  const navigate = useNavigate();
  const q = useMySurveys();
  const items = surveyItems(q.data?.items ?? []);
  if (!items.length) return null;
  const pending = items.filter((i) => !i.answered).length;
  return (
    <Card component="section" aria-label={t('Günlük anket')}>
      <CardActionArea onClick={() => navigate(MY_SURVEY_PATH)} sx={{ p: 2 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <ChecklistIcon color={pending ? 'warning' : 'success'} />
          <Box sx={{ flex: 1 }}>
            <Typography variant="subtitle1" fontWeight={700}>
              {t('Günlük anket')}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {pending ? t('Vardiya başında doldurmanız gereken {pending} anket var.', { pending }) : t('Bugünkü anketleri doldurdunuz.')}
            </Typography>
          </Box>
          {pending > 0 && <StatusBadge status="behind" label={t('Bekliyor')} />}
        </Stack>
      </CardActionArea>
    </Card>
  );
}

function SurveyForm({ item }: { item: MySurveyItem }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const submit = useMutation({
    mutationFn: () => api.post<{ yesCount: number; total: number; no: string[] }>('/inspection-surveys/my', { formId: item.formId, branchId: item.branchId, answers: item.questions.map((q) => ({ questionId: q.id, yes: answers[q.id] })) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['my-surveys'] }),
  });
  const left = item.questions.filter((q) => answers[q.id] === undefined).length;
  if (item.answered || submit.data) {
    const r = submit.data ?? { yesCount: item.yesCount ?? 0, total: item.total ?? 0, no: [] };
    return (
      <Alert severity={r.yesCount === r.total ? 'success' : 'warning'}>
        {t('Bugün doldurdunuz: {toplam} sorunun {evet} tanesine "Evet".', { toplam: r.total, evet: r.yesCount })}
        {r.no.length > 0 && <div>{t('"Hayır" dediğiniz maddeler yöneticinize iletildi: {maddeler}.', { maddeler: r.no.join(', ') })}</div>}
      </Alert>
    );
  }
  return (
    <Stack spacing={2}>
      {item.questions.map((q, i) => (
        <Box key={q.id} component="fieldset" sx={{ border: 0, p: 0, m: 0 }}>
          <Typography component="legend" variant="body1" fontWeight={600} sx={{ mb: 0.5 }}>
            {i + 1}. {q.text}
          </Typography>
          {q.guidance && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              {q.guidance}
            </Typography>
          )}
          <ToggleButtonGroup
            exclusive
            fullWidth
            value={answers[q.id] === undefined ? null : answers[q.id] ? 'yes' : 'no'}
            onChange={(_, v: 'yes' | 'no' | null) => v && setAnswers((a) => ({ ...a, [q.id]: v === 'yes' }))}
            aria-label={q.text}
          >
            <ToggleButton value="yes" color="success">
              {t('Evet')}
            </ToggleButton>
            <ToggleButton value="no" color="error">
              {t('Hayır')}
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      ))}
      <ErrorAlert error={submit.error} />
      <Button variant="contained" size="large" onClick={() => submit.mutate()} disabled={left > 0 || submit.isPending}>
        {left > 0 ? t('{left} soru kaldı', { left }) : submit.isPending ? t('Gönderiliyor…') : t('Gönder')}
      </Button>
    </Stack>
  );
}

export function MySurveyPage() {
  const q = useMySurveys();
  const items = surveyItems(q.data?.items ?? []);
  return (
    <StaffShell title={t('Günlük anket')}>
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        <EmptyState title={t('Bugün için anket yok')} text={t('Yöneticiniz bir günlük anket tanımlayınca burada görünür.')} />
      ) : (
        <Stack spacing={2}>
          {items.map((it) => (
            <Card key={it.formId} component="section" aria-label={it.formName}>
              <CardContent>
                <Typography variant="h6">{it.formName}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  {it.businessName} {it.branchName} · {new Date(`${it.day}T12:00:00Z`).toLocaleDateString(currentLocale(), { day: 'numeric', month: 'long', weekday: 'long' })}
                  {it.description ? ` · ${it.description}` : ''}
                </Typography>
                <SurveyForm item={it} />
              </CardContent>
            </Card>
          ))}
        </Stack>
      )}
    </StaffShell>
  );
}
