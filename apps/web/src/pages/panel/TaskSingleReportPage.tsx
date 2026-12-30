/**
 * Tek görev raporu (43. aşama): bir görevin (tekrarlı kural, kişi grubu ya
 * da tek görev) gün gün geçmişi. Kim, ne zaman tamamladı; fotoğraf, açıklama,
 * madde notları ve yönetici puanı tek tabloda. Aralık adreste tutulur.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CloseIcon from '@mui/icons-material/Close';
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Card,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import Grid from '@mui/material/Grid';
import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { TaskSingleReport } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime, timeOf } from '../../lib/format';
import { useTaskSingleReport } from '../../lib/queries';
import { Stars } from '../staff/MyTasksPage';
import { usePhotoUrl } from '../staff/TaskPhotos';
import { presetRange, RANGE_PRESETS, type RangePreset, shownPreset } from './reportInsights';
import { Row, SimpleTable } from './SalesInsights';
import { ExportButtons, rateText, ratingText, TaskSubNav, useUrlFilters, validDay } from './taskPages';
import { t as translate } from '../../i18n';

type Occurrence = TaskSingleReport['occurrences'][number];
type StatusFilter = 'ALL' | 'DONE' | 'OPEN' | 'LATE';

const KEY = /^(recurrence|group|task):[0-9a-f-]{36}$/i;

function Photo({ taskId, photoId, label }: { taskId: string; photoId: string; label: string }) {
  const { url, loading, error, retry } = usePhotoUrl(taskId, photoId);
  const [open, setOpen] = useState(false);
  return (
    <>
      <ButtonBase
        onClick={() => setOpen(true)}
        aria-label={label}
        sx={{ width: 44, height: 44, borderRadius: 1, overflow: 'hidden', bgcolor: 'action.hover', border: 1, borderColor: 'divider' }}
      >
        {url ? <Box component="img" src={url} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : loading ? <CircularProgress size={16} /> : <Typography variant="caption">{translate('Foto')}</Typography>}
      </ButtonBase>
      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="md" fullWidth slotProps={{ paper: { 'aria-label': translate('Fotoğraf') } }}>
        <DialogContent sx={{ p: 1, position: 'relative' }}>
          <IconButton aria-label={translate('Kapat')} onClick={() => setOpen(false)} sx={{ position: 'absolute', right: 8, top: 8, bgcolor: 'background.paper' }}>
            <CloseIcon />
          </IconButton>
          {loading && <Box sx={{ p: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>}
          {error && <Box sx={{ pt: 6 }}><ErrorAlert error={error} onRetry={retry} /></Box>}
          {url && <Box component="img" src={url} alt={label} sx={{ width: '100%', display: 'block', borderRadius: 1 }} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function occurrenceStatus(o: Occurrence): { status: 'ahead' | 'behind' | 'critical' | 'info'; label: string } {
  if (o.status === 'DONE') return o.onTime === false ? { status: 'behind', label: translate('Geç yapıldı') } : { status: 'ahead', label: translate('Yapıldı') };
  return o.overdue ? { status: 'critical', label: translate('Yapılmadı') } : { status: 'info', label: translate('Açık') };
}

function History({ rows }: { rows: Occurrence[] }) {
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={translate('Görev geçmişi')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Gün')}</TableCell>
            <TableCell>{translate('Durum')}</TableCell>
            <TableCell>{translate('Kim')}</TableCell>
            <TableCell>{translate('Ne zaman')}</TableCell>
            <TableCell>{translate('Açıklama ve notlar')}</TableCell>
            <TableCell>{translate('Fotoğraf')}</TableCell>
            <TableCell>{translate('Puan|skor')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((o) => {
            const st = occurrenceStatus(o);
            return (
              <TableRow key={o.id} data-testid={`gecmis-${o.id}`}>
                <TableCell>
                  {fmtDate(o.day)}
                  {o.dueAt && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {translate('son zaman {saat}', { saat: timeOf(o.dueAt) })}
                    </Typography>
                  )}
                </TableCell>
                <TableCell>
                  <StatusBadge status={st.status} label={st.label} />
                </TableCell>
                <TableCell>
                  {o.completedByName ?? '–'}
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    {translate('hedef:')} {o.targetLabel}
                  </Typography>
                </TableCell>
                <TableCell>{o.completedAt ? fmtDateTime(o.completedAt) : '–'}</TableCell>
                <TableCell sx={{ maxWidth: 320 }}>
                  {o.note && <Typography variant="body2">{o.note}</Typography>}
                  {o.itemsTotal > 0 && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      {translate('{isaretli}/{toplam} madde işaretli', { isaretli: o.itemsDone, toplam: o.itemsTotal })}
                    </Typography>
                  )}
                  {o.itemNotes.map((n, i) => (
                    <Typography key={i} variant="caption" sx={{ display: 'block' }}>
                      {n.text}: {n.note}
                    </Typography>
                  ))}
                  {!o.note && o.itemsTotal === 0 && o.itemNotes.length === 0 && '–'}
                </TableCell>
                <TableCell>
                  {o.photos.length === 0 ? (
                    '–'
                  ) : (
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      {o.photos.map((p, i) => (
                        <Photo key={p.id} taskId={o.id} photoId={p.id} label={translate('{tarih} fotoğraf {sira}', { tarih: fmtDate(o.day), sira: i + 1 })} />
                      ))}
                    </Stack>
                  )}
                </TableCell>
                <TableCell>
                  {o.rating ? (
                    <>
                      <Stars rating={o.rating} />
                      {o.reviewComment && (
                        <Typography variant="caption" sx={{ display: 'block' }}>
                          {o.reviewComment}
                        </Typography>
                      )}
                      {o.reviewedByName && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                          {o.reviewedByName}
                        </Typography>
                      )}
                    </>
                  ) : o.status === 'DONE' ? (
                    <Typography variant="caption" color="text.secondary">
                      {translate('puanlanmadı')}
                    </Typography>
                  ) : (
                    '–'
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export function TaskSingleReportPage() {
  const [params, patch] = useUrlFilters();
  const [tapped, setTapped] = useState<RangePreset | null>(null);
  const key = params.get('key') ?? '';
  const validKey = KEY.test(key);
  const from = validDay(params.get('from'));
  const to = validDay(params.get('to'));
  const [filter, setFilter] = useState<StatusFilter>('ALL');
  const invalid = !!from && !!to && from > to;
  const q = useTaskSingleReport({ key, from: from || undefined, to: to || undefined }, validKey && !invalid);
  // Başka bir göreve geçilirken önceki görevin verisi gösterilmez.
  const r = invalid || (q.data && q.data.key.toLowerCase() !== key.toLowerCase()) ? undefined : q.data;
  const t = r?.totals;
  const active = shownPreset({ from, to }, tapped);
  const exportPath = `/task-reports/single/export?key=${encodeURIComponent(key)}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`;

  const rows = useMemo(() => {
    const all = r?.occurrences ?? [];
    if (filter === 'DONE') return all.filter((o) => o.status === 'DONE');
    if (filter === 'OPEN') return all.filter((o) => o.status === 'OPEN');
    if (filter === 'LATE') return all.filter((o) => o.onTime === false || o.overdue);
    return all;
  }, [r, filter]);

  if (!validKey) {
    return (
      <>
        <PageHeader title={translate('Görev geçmişi')} />
        <TaskSubNav current="report" />
        <EmptyState
          title={translate('Görev seçilmedi')}
          text={translate('Geçmişini görmek istediğiniz görevi görev raporundaki Görevler tablosundan seçin.')}
          action={
            <Button component={RouterLink} to="/panel/gorevler/rapor?tablo=gorevler" variant="outlined">
              {translate('Görev raporuna git')}
            </Button>
          }
        />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={r ? r.title : translate('Görev geçmişi')}
        subtitle={r ? [r.typeLabel, `${r.targetKindLabel}: ${r.targetLabel}`, r.branchName].join(' · ') : undefined}
        action={<ExportButtons path={exportPath} name="gorev-gecmisi" disabled={!r} />}
      />
      <TaskSubNav current="report" />
      <Button component={RouterLink} to="/panel/gorevler/rapor?tablo=gorevler" size="small" startIcon={<ArrowBackIcon />} sx={{ mb: 1.5 }}>
        {translate('Görev raporuna dön')}
      </Button>

      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Hazır aralıklar')}>
        <Chip label={translate('Tüm geçmiş')} clickable color={!from && !to ? 'primary' : 'default'} variant={!from && !to ? 'filled' : 'outlined'} onClick={() => patch({ from: null, to: null })} />
        {RANGE_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={p.label}
            clickable
            color={active === p.value ? 'primary' : 'default'}
            variant={active === p.value ? 'filled' : 'outlined'}
            onClick={() => { setTapped(p.value); patch(presetRange(p.value)); }}
          />
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
        <TextField label={translate('Başlangıç')} type="date" size="small" value={from} onChange={(e) => patch({ from: validDay(e.target.value) || null })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField label={translate('Bitiş')} type="date" size="small" value={to} onChange={(e) => patch({ to: validDay(e.target.value) || null })} slotProps={{ inputLabel: { shrink: true } }} />
      </Stack>

      {invalid && <Alert severity="warning">{translate('Başlangıç tarihi bitiş tarihinden sonra olamaz.')}</Alert>}
      <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      {!invalid && !r && (q.isPending || q.isFetching) && <Loading />}

      {r && t && (
        <>
          <Stack direction="row" spacing={0.75} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            {r.archived && <Chip size="small" color="warning" variant="outlined" label={translate('Arşivde')} />}
            {r.paused && <Chip size="small" variant="outlined" label={translate('Durduruldu')} />}
            {r.urgent && <Chip size="small" color="error" label={translate('Acil')} />}
            {r.photoRequired && <Chip size="small" variant="outlined" label={translate('Fotoğraf ister')} />}
            {r.noteRequired && <Chip size="small" variant="outlined" label={translate('Açıklama ister')} />}
            {r.from && r.to && <Chip size="small" variant="outlined" label={`${fmtDate(r.from)} – ${fmtDate(r.to)}`} />}
          </Stack>
          {r.description && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2, whiteSpace: 'pre-line' }}>
              {r.description}
            </Typography>
          )}

          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Toplam')} value={String(t.total)} note={translate('bu aralıktaki görev sayısı')} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Yapıldı')} value={String(t.done)} note={translate('{oran} tamamlanma', { oran: rateText(t.completionRate) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Yapılmadı')} value={String(t.notDone)} change={t.overdue ? translate('{n} gecikti', { n: t.overdue }) : undefined} trend="bad" note={t.overdue ? undefined : translate('geciken yok')} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Zamanında')} value={rateText(t.onTimeRate)} note={translate('{late} geç yapıldı', { late: t.late })} />
            </Grid>
            <Grid size={{ xs: 12, md: 2.4 }}>
              <StatTile label={translate('Ortalama puan')} value={ratingText(t.averageRating)} note={translate('{reviewed} değerlendirildi · {reviewPending} bekliyor', { reviewed: t.reviewed, reviewPending: t.reviewPending })} />
            </Grid>
          </Grid>

          {t.total === 0 ? (
            <EmptyState title={translate('Bu aralıkta kayıt yok')} text={translate('Tarihleri değiştirerek ya da \'Tüm geçmiş\' ile tekrar bakabilirsiniz.')} />
          ) : (
            <Stack spacing={2}>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, md: 7 }}>
                  <SectionCard title={translate('Kim yaptı')} subtitle={translate('Tamamlayan kişilere göre dağılım')}>
                    <SimpleTable
                      label={translate('Kişi bazında tamamlama')}
                      head={[translate('Kişi'), translate('Tamamladığı'), translate('Zamanında'), translate('Geç'), translate('Payı'), translate('Ortalama puan')]}
                      empty={r.people.length === 0}
                      emptyText={translate('Bu aralıkta görevi tamamlayan olmadı.')}
                    >
                      {r.people.map((p) => (
                        <Row key={p.membershipId} cells={[p.name, p.completed, p.onTime, p.late, rateText(p.share), ratingText(p.averageRating)]} />
                      ))}
                    </SimpleTable>
                  </SectionCard>
                </Grid>
                <Grid size={{ xs: 12, md: 5 }}>
                  <SectionCard title={translate('Gün gün')} subtitle={translate('Her gün kaç görevden kaçı yapıldı')}>
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap aria-label={translate('Günlük durum')}>
                      {r.days.slice(-42).map((d) => (
                        <Chip
                          key={d.day}
                          size="small"
                          color={d.done === d.total ? 'success' : d.done === 0 ? 'error' : 'warning'}
                          variant={d.done === d.total ? 'filled' : 'outlined'}
                          label={`${d.day.slice(8, 10)}.${d.day.slice(5, 7)} · ${d.done}/${d.total}`}
                        />
                      ))}
                    </Stack>
                    {r.days.length > 42 && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                        {translate('Son 42 gün gösteriliyor. Tamamı için dışa aktarın.')}
                      </Typography>
                    )}
                  </SectionCard>
                </Grid>
              </Grid>

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
                <Typography variant="h6" component="h2">
                  {translate('Geçmiş ({n})', { n: rows.length })}
                </Typography>
                <ToggleButtonGroup exclusive size="small" value={filter} onChange={(_e, v: StatusFilter | null) => v && setFilter(v)} aria-label={translate('Durum süzgeci')}>
                  <ToggleButton value="ALL">{translate('Hepsi')}</ToggleButton>
                  <ToggleButton value="DONE">{translate('Yapılan')}</ToggleButton>
                  <ToggleButton value="OPEN">{translate('Yapılmayan')}</ToggleButton>
                  <ToggleButton value="LATE">{translate('Geciken')}</ToggleButton>
                </ToggleButtonGroup>
              </Stack>
              {rows.length === 0 ? <EmptyState title={translate('Bu süzgece uyan kayıt yok')} text={translate('Durum süzgecini değiştirerek tekrar bakabilirsiniz.')} /> : <History rows={rows} />}
              {r.occurrencesTruncated && <Alert severity="info">{translate('En yeni 500 kayıt gösteriliyor. Daha eskiler için tarih aralığını daraltın ya da dışa aktarın.')}</Alert>}
            </Stack>
          )}
        </>
      )}
    </>
  );
}
