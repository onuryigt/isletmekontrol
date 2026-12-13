/**
 * Rehberler (51. aşama): kurulum sihirbazı ilk bölüm; ardından kişinin
 * görebildiği sayfaların turları, tamamlanma durumuyla. Turlar bu sayfadan
 * yeniden başlatılır; sayfalarda tur önerisi kapatılıp açılabilir.
 */
import { Box, Button, FormControlLabel, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { startTour } from '../../../components/shell/events';
import { Meter, SectionCard, type Status, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { GUIDE_STATUS_TEXT, type GuideStatus, type TourDef, toursFor, useGuideMutations, useGuideProgress } from '../../../lib/guides';
import { isOwner } from '../../../lib/permissions';
import { useOnboarding } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { SetupWizard } from '../SetupWizard';

const STATUS_TONE: Record<GuideStatus, Status> = { DONE: 'ahead', STARTED: 'behind', SKIPPED: 'ontrack', SNOOZED: 'info', DISMISSED: 'locked' };

function SetupSection() {
  const onboarding = useOnboarding(true);
  const [open, setOpen] = useState(false);
  const s = onboarding.data;
  if (!s) return null;
  return (
    <SectionCard
      title="Kurulum sihirbazı"
      subtitle={s.complete ? 'Kurulum tamamlandı. Bilgileri değiştirmek için sihirbazı yeniden açabilirsiniz.' : `${s.doneCount} / ${s.total} adım tamam. Kaldığınız yerden devam edin.`}
      action={
        <Button variant={s.complete ? 'outlined' : 'contained'} onClick={() => setOpen(true)}>
          {s.complete ? 'Sihirbazı aç' : 'Devam et'}
        </Button>
      }
    >
      <Meter value={s.doneCount} max={s.total} label="Kurulum ilerlemesi" />
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1.5 }}>
        {s.steps.map((st) => (
          <StatusBadge key={st.key} status={st.status === 'DONE' ? 'ahead' : st.status === 'SKIPPED' ? 'locked' : 'ontrack'} label={st.title} />
        ))}
      </Stack>
      <SetupWizard open={open} onClose={() => setOpen(false)} start={s.complete ? null : s.nextStep} />
    </SectionCard>
  );
}

export function GuidesPage() {
  const { data: access } = useAccess();
  const progress = useGuideProgress(true);
  const { set, reset } = useGuideMutations();
  const [confirm, setConfirm] = useState(false);
  const tours = toursFor(access);
  const rowOf = (t: TourDef) => progress.data?.items.find((i) => i.guideKey === t.key);
  const done = tours.filter((t) => rowOf(t)?.status === 'DONE').length;
  const sections = [...new Set(tours.map((t) => t.section))];
  const suggestionsOn = !progress.data?.suggestionsOff;

  return (
    <>
      <PageHeader title="Rehberler" subtitle="Ekranları kısa turlarla tanıyın. Turlar yalnızca açabildiğiniz sayfalar için listelenir." />
      {isOwner(access) && (
        <Box sx={{ mb: 3 }}>
          <SetupSection />
        </Box>
      )}
      <ErrorAlert error={progress.error ?? set.error ?? reset.error} />
      {progress.isPending ? (
        <Loading />
      ) : (
        <SectionCard
          title="Ekran turları"
          subtitle={`${done} / ${tours.length} tur tamamlandı`}
          action={
            <Stack direction="row" spacing={1} alignItems="center">
              <FormControlLabel
                control={
                  <Switch
                    checked={suggestionsOn}
                    onChange={(_, on) => (on ? reset.mutate('*') : set.mutate({ key: '*', status: 'DISMISSED' }))}
                    disabled={set.isPending || reset.isPending}
                  />
                }
                label="Sayfalarda tur öner"
              />
              <Button size="small" color="inherit" onClick={() => setConfirm(true)} disabled={!progress.data?.items.length}>
                İlerlemeyi sıfırla
              </Button>
            </Stack>
          }
        >
          <Meter value={done} max={Math.max(1, tours.length)} label="Tamamlanan turlar" />
          {sections.map((sec) => (
            <Box key={sec} sx={{ mt: 2.5 }}>
              <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary', mb: 0.5 }}>
                {sec}
              </Typography>
              <TableContainer>
                <Table size="small" aria-label={`${sec} turları`}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Tur</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Adım</TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {tours
                      .filter((t) => t.section === sec)
                      .map((t) => {
                        const row = rowOf(t);
                        return (
                          <TableRow key={t.key} hover>
                            <TableCell>
                              <Typography sx={{ fontWeight: 500, fontSize: 14 }}>{t.title}</Typography>
                              <Typography variant="body2" color="text.secondary">
                                {t.summary}
                              </Typography>
                            </TableCell>
                            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>{t.steps.length}</TableCell>
                            <TableCell>
                              {row ? (
                                <Box>
                                  <StatusBadge status={STATUS_TONE[row.status]} label={row.status === 'STARTED' ? `${GUIDE_STATUS_TEXT.STARTED} (${row.step + 1}/${t.steps.length})` : GUIDE_STATUS_TEXT[row.status]} />
                                  {row.status === 'DONE' && row.completedAt && (
                                    <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>
                                      {fmtDateTime(row.completedAt)}
                                    </Typography>
                                  )}
                                </Box>
                              ) : (
                                <StatusBadge status="ontrack" label="Başlanmadı" />
                              )}
                            </TableCell>
                            <TableCell align="right">
                              <Button size="small" variant="outlined" onClick={() => startTour(t.key, row?.status === 'STARTED' ? row.step : 0)} aria-label={`${t.title} turunu başlat`}>
                                {row?.status === 'DONE' ? 'Yeniden izle' : row?.status === 'STARTED' ? 'Devam et' : 'Başlat'}
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          ))}
        </SectionCard>
      )}
      <ConfirmDialog
        open={confirm}
        title="İlerleme sıfırlansın mı?"
        text="Bütün turlar başlanmamış görünür ve sayfalarda yeniden önerilir. Bu yalnızca sizin ilerlemenizi etkiler."
        confirmLabel="Sıfırla"
        busy={reset.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() => reset.mutate(undefined, { onSuccess: () => setConfirm(false) })}
      />
    </>
  );
}
