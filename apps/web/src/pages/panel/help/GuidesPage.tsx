/**
 * Rehberler (51. aşama): kurulum sihirbazı ilk bölüm; ardından kişinin
 * görebildiği sayfaların turları, tamamlanma durumuyla. Turlar bu sayfadan
 * yeniden başlatılır; sayfalarda tur önerisi kapatılıp açılabilir.
 */
import LockIcon from '@mui/icons-material/LockOutlined';
import SearchIcon from '@mui/icons-material/Search';
import { Box, Button, FormControlLabel, InputAdornment, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { startTour } from '../../../components/shell/events';
import { Meter, SectionCard, type Status, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { GUIDE_STATUS_TEXT, type GuideStatus, lockOf, sectionProgress, type TourDef, TOURS, toursFor, useGuideMutations, useGuideProgress, useTeamGuides } from '../../../lib/guides';
import { isOwner } from '../../../lib/permissions';
import { useOnboarding } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { searchPages } from '../../../lib/shellIndex';
import { SetupWizard } from '../SetupWizard';
import { t as translate } from '../../../i18n';

const STATUS_TONE: Record<GuideStatus, Status> = { DONE: 'ahead', STARTED: 'behind', SKIPPED: 'ontrack', SNOOZED: 'info', DISMISSED: 'locked' };

function SetupSection() {
  const onboarding = useOnboarding(true);
  const [open, setOpen] = useState(false);
  const s = onboarding.data;
  if (!s) return null;
  return (
    <SectionCard
      title={translate('Kurulum sihirbazı')}
      subtitle={s.complete ? translate('Kurulum tamamlandı. Bilgileri değiştirmek için sihirbazı yeniden açabilirsiniz.') : translate('{doneCount} / {total} adım tamam. Kaldığınız yerden devam edin.', { doneCount: s.doneCount, total: s.total })}
      action={
        <Button variant={s.complete ? 'outlined' : 'contained'} onClick={() => setOpen(true)}>
          {s.complete ? translate('Sihirbazı aç') : translate('Devam et')}
        </Button>
      }
    >
      <Meter value={s.doneCount} max={s.total} label={translate('Kurulum ilerlemesi')} />
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1.5 }}>
        {s.steps.map((st) => (
          <StatusBadge key={st.key} status={st.status === 'DONE' ? 'ahead' : st.status === 'SKIPPED' ? 'locked' : 'ontrack'} label={translate(st.title)} />
        ))}
      </Stack>
      <SetupWizard open={open} onClose={() => setOpen(false)} start={s.complete ? null : s.nextStep} />
    </SectionCard>
  );
}

/** Yarıda kalan turlar: kaldığı adımdan devam. */
function UnfinishedSection({ tours, rowOf }: { tours: TourDef[]; rowOf(t: TourDef): { status: GuideStatus; step: number; updatedAt: string } | undefined }) {
  const list = tours.filter((t) => rowOf(t)?.status === 'STARTED').sort((a, b) => (rowOf(b)!.updatedAt > rowOf(a)!.updatedAt ? 1 : -1));
  if (!list.length) return null;
  return (
    <SectionCard title={translate('Yarıda kalan rehberler')} subtitle={translate('{length} tur bitirilmedi. Kaldığınız adımdan sürdürün.', { length: list.length })}>
      <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Yarıda kalan rehberler')}>
        {list.map((t) => {
          const row = rowOf(t)!;
          return (
            <Stack key={t.key} component="li" direction="row" spacing={1} alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap">
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 500, fontSize: 14 }}>{translate(t.title)}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {translate(t.section)} · {translate('{adim}. adımda kaldı ({toplam} adım)', { adim: row.step + 1, toplam: t.steps.length })}
                </Typography>
              </Box>
              <Button size="small" variant="contained" onClick={() => startTour(t.key, row.step)} aria-label={translate('{title} turuna devam et', { title: translate(t.title) })}>
                {translate('Devam et')}
              </Button>
            </Stack>
          );
        })}
      </Stack>
    </SectionCard>
  );
}

/** Hesap sahibi için ekibin rehber durumu (salt okunur). */
function TeamSection({ total }: { total: number }) {
  const team = useTeamGuides(true);
  return (
    <SectionCard title={translate('Ekibin rehber durumu')} subtitle={translate('Kim hangi ekranı öğrendi. Herkes yalnız yetkisinin yettiği turları görür; bu yüzden tamamlanabilecek tur sayısı kişiden kişiye değişir.')}>
      <ErrorAlert error={team.error} />
      {team.isPending ? (
        <Loading />
      ) : !team.data?.length ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Ekipte etkin üye yok.')}
        </Typography>
      ) : (
        <TableContainer>
          <Table size="small" aria-label={translate('Ekibin rehber durumu')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell align="right">{translate('Tamamlanan')}</TableCell>
                <TableCell align="right">{translate('Yarıda')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Atlanan')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Son etkinlik')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {team.data.map((m) => (
                <TableRow key={m.membershipId}>
                  <TableCell>
                    <Typography sx={{ fontWeight: 500, fontSize: 14 }}>{m.name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {m.role}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{`${m.done.length} / ${total}`}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>{m.started.length}</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>{m.skipped}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{m.lastActivityAt ? fmtDateTime(m.lastActivityAt) : translate('Başlamadı')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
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
  const [q, setQ] = useState('');
  const hits = useMemo(() => {
    if (!q.trim()) return undefined;
    const rows = toursFor(access).map((t) => ({ key: t.key, label: translate(t.title), group: translate(t.section), keywords: translate(t.summary) }));
    return new Set(searchPages(rows, q, rows.length).map((r) => r.key));
  }, [access, q]);
  const shown = hits ? tours.filter((t) => hits.has(t.key)) : tours;
  const perSection = sectionProgress(shown, progress.data);
  const suggestionsOn = !progress.data?.suggestionsOff;

  return (
    <>
      <PageHeader title={translate('Rehberler')} subtitle={translate('Ekranları kısa turlarla tanıyın. Turlar yalnızca açabildiğiniz sayfalar için listelenir.')} />
      {isOwner(access) && (
        <Box sx={{ mb: 3 }}>
          <SetupSection />
        </Box>
      )}
      <ErrorAlert error={progress.error ?? set.error ?? reset.error} />
      {!progress.isPending && (
        <Box sx={{ mb: 3 }}>
          <UnfinishedSection tours={tours} rowOf={rowOf} />
        </Box>
      )}
      {progress.isPending ? (
        <Loading />
      ) : (
        <SectionCard
          title={translate('Ekran turları')}
          subtitle={translate('{done} / {length} tur tamamlandı', { done, length: tours.length })}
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
                label={translate('Sayfalarda tur öner')}
              />
              <Button size="small" color="inherit" onClick={() => setConfirm(true)} disabled={!progress.data?.items.length}>
                {translate('İlerlemeyi sıfırla')}
              </Button>
            </Stack>
          }
        >
          <Meter value={done} max={Math.max(1, tours.length)} label={translate('Tamamlanan turlar')} />
          <TextField
            size="small"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={translate('Rehberlerde ara')}
            slotProps={{ htmlInput: { 'aria-label': translate('Rehberlerde ara') }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            sx={{ mt: 2, width: '100%', maxWidth: 360 }}
          />
          {!shown.length && (
            <Typography role="status" variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {translate('Bu aramaya uyan rehber yok.')}
            </Typography>
          )}
          {perSection.map(({ section: sec, done: secDone, total: secTotal }) => (
            <Box key={sec} sx={{ mt: 2.5 }}>
              <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mb: 0.5 }}>
                <Typography component="h3" sx={{ fontSize: 13, fontWeight: 600, color: 'text.secondary' }}>
                  {translate(sec)}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {translate('{secDone} / {secTotal} tamamlandı', { secDone, secTotal })}
                </Typography>
              </Stack>
              <TableContainer>
                <Table size="small" aria-label={translate('{sec} turları', { sec: translate(sec) })}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Tur|rehber')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Adım')}</TableCell>
                      <TableCell>{translate('Durum')}</TableCell>
                      <TableCell align="right" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {shown
                      .filter((t) => t.section === sec)
                      .map((t) => {
                        const row = rowOf(t);
                        const lock = lockOf(t, progress.data);
                        return (
                          <TableRow key={t.key} hover>
                            <TableCell>
                              <Typography sx={{ fontWeight: 500, fontSize: 14 }}>{translate(t.title)}</Typography>
                              <Typography variant="body2" color="text.secondary">
                                {translate(t.summary)}
                              </Typography>
                            </TableCell>
                            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>{t.steps.length}</TableCell>
                            <TableCell>
                              {lock ? (
                                <StatusBadge status="locked" label={translate(lock.text)} />
                              ) : row ? (
                                <Box>
                                  <StatusBadge status={STATUS_TONE[row.status]} label={row.status === 'STARTED' ? `${translate(GUIDE_STATUS_TEXT.STARTED)} (${row.step + 1}/${t.steps.length})` : translate(GUIDE_STATUS_TEXT[row.status])} />
                                  {row.status === 'DONE' && row.completedAt && (
                                    <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.25 }}>
                                      {fmtDateTime(row.completedAt)}
                                    </Typography>
                                  )}
                                </Box>
                              ) : (
                                <StatusBadge status="ontrack" label={translate('Başlanmadı')} />
                              )}
                            </TableCell>
                            <TableCell align="right">
                              {lock ? (
                                <Button size="small" startIcon={<LockIcon />} component={RouterLink} to={lock.to}>
                                  {translate(lock.action)}
                                </Button>
                              ) : (
                              <Button size="small" variant="outlined" onClick={() => startTour(t.key, row?.status === 'STARTED' ? row.step : 0)} aria-label={translate('{title} turunu başlat', { title: translate(t.title) })}>
                                {row?.status === 'DONE' ? translate('Yeniden izle') : row?.status === 'STARTED' ? translate('Devam et') : translate('Başlat')}
                              </Button>
                              )}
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
      {isOwner(access) && (
        <Box sx={{ mt: 3 }}>
          <TeamSection total={TOURS.length} />
        </Box>
      )}
      <ConfirmDialog
        open={confirm}
        title={translate('İlerleme sıfırlansın mı?')}
        text={translate('Bütün turlar başlanmamış görünür ve sayfalarda yeniden önerilir. Bu yalnızca sizin ilerlemenizi etkiler.')}
        confirmLabel={translate('Sıfırla')}
        busy={reset.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() => reset.mutate(undefined, { onSuccess: () => setConfirm(false) })}
      />
    </>
  );
}
