/**
 * Denetim raporu: şube karşılaştırması ve gidişat. Seçilen aralıkta
 * tamamlanan denetimlerin ortalaması, geçme oranı ve kritik uygunsuzluklar
 * bir önceki eşit uzunluktaki aralıkla karşılaştırılır. Şubeler sıralanır;
 * haftalık ya da aylık eğilim, bölüm bazında şube puanları ve en çok
 * uygunsuz bulunan sorular listelenir. Her tablo CSV ya da Excel olarak
 * indirilir.
 */
import { Box, Card, Chip, Grid, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { Meter, SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate } from '../../../lib/format';
import { deltaText, inspectionPath, inspectionQs, type InspectionReport, pctText, useForms, useInspectionMeta, useInspectionReport } from '../../../lib/inspections';
import { shiftDay } from '../../../lib/stock';
import { BranchPicker, ExportButtons, Filters, InspectionTabs, numCell, RangeFields, SortCell, sortRows, todayKey, useSort, useUrlParam } from './common';
import { t as translate, signMark } from '../../../i18n';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function useReportRange() {
  const today = todayKey();
  const def = { from: shiftDay(today, -89), to: today };
  const [fromRaw, setFrom] = useUrlParam('bas', def.from);
  const [toRaw, setTo] = useUrlParam('bit', def.to);
  const range = { from: DAY.test(fromRaw) ? fromRaw : def.from, to: DAY.test(toRaw) ? toRaw : def.to };
  const setRange = (r: { from: string; to: string }) => {
    setFrom(r.from);
    setTo(r.to);
  };
  return { range, setRange, today, def, error: range.from > range.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null };
}

const trendOf = (v: number | null | undefined, goodWhenUp = true) => (v === null || v === undefined || v === 0 ? 'neutral' : v > 0 === goodWhenUp ? 'good' : 'bad');

/** Puana göre rozet tonu: eşik bilinmediğinden 80 ve 60 sınırları kullanılır. */
function PctBadge({ v }: { v: number | null }) {
  if (v === null) return <>–</>;
  return <StatusBadge status={v >= 80 ? 'ahead' : v >= 60 ? 'ontrack' : 'behind'} label={pctText(v)} />;
}

const BRANCH_SORT = ['rank', 'branch', 'count', 'avg', 'min', 'pass', 'delta', 'critical', 'tasks', 'last'] as const;
type BranchSort = (typeof BRANCH_SORT)[number];

function BranchTable({ r, exportPath }: { r: InspectionReport; exportPath: string }) {
  const [sort, onSort] = useSort<BranchSort>(BRANCH_SORT, { key: 'rank', dir: 'asc' });
  const rows = sortRows(r.branches, sort, (b, k) => {
    switch (k) {
      case 'rank':
        return b.rank;
      case 'branch':
        return b.branchName;
      case 'count':
        return b.count;
      case 'avg':
        return b.avgPct;
      case 'min':
        return b.minPct;
      case 'pass':
        return b.passRate;
      case 'delta':
        return b.delta;
      case 'critical':
        return b.criticalFails;
      case 'tasks':
        return b.openTasks;
      case 'last':
        return b.lastDay;
    }
  });
  return (
    <SectionCard title={translate('Şube karşılaştırması')} action={<ExportButtons path={`${exportPath}&table=branches`} name="denetim-subeler" disabled={!rows.length} />}>
      <TableContainer>
        <Table size="small" aria-label={translate('Şube karşılaştırması')}>
          <TableHead>
            <TableRow>
              <SortCell id="rank" sort={sort} onSort={onSort} align="right">
                {translate('Sıra')}
              </SortCell>
              <SortCell id="branch" sort={sort} onSort={onSort}>
                {translate('Şube')}
              </SortCell>
              <SortCell id="count" sort={sort} onSort={onSort} align="right">
                {translate('Denetim')}
              </SortCell>
              <SortCell id="avg" sort={sort} onSort={onSort} align="right">
                {translate('Ortalama')}
              </SortCell>
              <SortCell id="min" sort={sort} onSort={onSort} align="right">
                {translate('En düşük / yüksek')}
              </SortCell>
              <SortCell id="pass" sort={sort} onSort={onSort} align="right">
                {translate('Geçme')}
              </SortCell>
              <SortCell id="delta" sort={sort} onSort={onSort} align="right">
                {translate('Önceki döneme göre')}
              </SortCell>
              <SortCell id="critical" sort={sort} onSort={onSort} align="right">
                {translate('Kritik')}
              </SortCell>
              <SortCell id="tasks" sort={sort} onSort={onSort} align="right">
                {translate('Açık görev')}
              </SortCell>
              <SortCell id="last" sort={sort} onSort={onSort}>
                {translate('Son denetim')}
              </SortCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((b) => (
              <TableRow key={b.branchId} hover>
                <TableCell align="right" sx={numCell}>
                  {b.count ? b.rank : '–'}
                </TableCell>
                <TableCell>
                  {b.branchName}
                  <Typography variant="caption" color="text.secondary" display="block">
                    {b.businessName}
                    {b.archived ? ` · ${translate('arşivde')}` : ''}
                  </Typography>
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {b.count}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, minWidth: 110 }}>
                  <PctBadge v={b.avgPct} />
                  {b.avgPct !== null && <Meter value={b.avgPct} max={100} label={translate('{branchName} ortalama {pctText}', { branchName: b.branchName, pctText: pctText(b.avgPct) })} height={4} />}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {b.count ? `${pctText(b.minPct)} / ${pctText(b.maxPct)}` : '–'}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {pctText(b.passRate)}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {b.delta === null ? '–' : <StatusBadge status={b.delta >= 0 ? 'ahead' : 'behind'} label={deltaText(b.delta) ?? ''} />}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {b.criticalFails ? <StatusBadge status="critical" label={String(b.criticalFails)} /> : 0}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {b.openTasks} / {b.tasks}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {b.lastInspectionId && b.lastDay ? (
                    <Box component={RouterLink} to={inspectionPath(b.lastInspectionId)} sx={{ color: 'primary.main' }}>
                      {fmtDate(b.lastDay)} · {pctText(b.lastPct)}
                    </Box>
                  ) : (
                    '–'
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </SectionCard>
  );
}

function TrendCard({ r, exportPath }: { r: InspectionReport; exportPath: string }) {
  const grain = r.range.grain === 'week' ? translate('Haftalık') : translate('Aylık');
  return (
    <SectionCard title={translate('{grain} eğilim', { grain })} action={<ExportButtons path={`${exportPath}&table=trend`} name="denetim-egilim" disabled={!r.trend.length} />}>
      <TableContainer>
        <Table size="small" aria-label={translate('Eğilim')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Dönem')}</TableCell>
              <TableCell align="right">{translate('Denetim')}</TableCell>
              <TableCell sx={{ width: '40%' }}>{translate('Ortalama')}</TableCell>
              <TableCell align="right">{translate('Geçme')}</TableCell>
              <TableCell align="right">{translate('Kritik')}</TableCell>
              {r.series.map((s) => (
                <TableCell key={s.branchId} align="right" sx={{ display: { xs: 'none', lg: 'table-cell' }, whiteSpace: 'nowrap' }}>
                  {s.branchName}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {r.trend.map((t, i) => (
              <TableRow key={t.bucket}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{t.label}</TableCell>
                <TableCell align="right" sx={numCell}>
                  {t.count}
                </TableCell>
                <TableCell>
                  {t.avgPct === null ? (
                    '–'
                  ) : (
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Box sx={{ flex: 1 }}>
                        <Meter value={t.avgPct} max={100} label={`${t.label}: ${pctText(t.avgPct)}`} height={8} />
                      </Box>
                      <Typography variant="body2" sx={{ ...numCell, width: 52, textAlign: 'right' }}>
                        {pctText(t.avgPct)}
                      </Typography>
                    </Stack>
                  )}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {pctText(t.passRate)}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {t.criticalFails}
                </TableCell>
                {r.series.map((s) => (
                  <TableCell key={s.branchId} align="right" sx={{ ...numCell, display: { xs: 'none', lg: 'table-cell' } }}>
                    {pctText(s.points[i])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </SectionCard>
  );
}

function SectionsCard({ r, exportPath }: { r: InspectionReport; exportPath: string }) {
  const branches = r.branches.filter((b) => b.count > 0);
  return (
    <SectionCard title={translate('Bölümler ve şubeler')} action={<ExportButtons path={`${exportPath}&table=sections`} name="denetim-bolumler" disabled={!r.sections.length} />}>
      <TableContainer>
        <Table size="small" aria-label={translate('Bölüm puanları')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Bölüm')}</TableCell>
              <TableCell align="right">{translate('Genel')}</TableCell>
              {branches.map((b) => (
                <TableCell key={b.branchId} align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {b.branchName}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {r.sections.map((s) => (
              <TableRow key={s.name}>
                <TableCell>{s.name}</TableCell>
                <TableCell align="right" sx={numCell}>
                  <PctBadge v={s.pct} />
                </TableCell>
                {branches.map((b) => (
                  <TableCell key={b.branchId} align="right" sx={numCell}>
                    {pctText(s.byBranch[b.branchId] ?? null)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </SectionCard>
  );
}

function QuestionsCard({ r, exportPath }: { r: InspectionReport; exportPath: string }) {
  return (
    <SectionCard
      title={translate('En çok uygunsuz bulunan sorular')}
      action={<ExportButtons path={`${exportPath}&table=questions`} name="denetim-sorular" disabled={!r.questions.length} />}
    >
      {r.questions.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {translate('Bu aralıkta uygunsuz bulunan soru yok.')}
        </Typography>
      ) : (
        <TableContainer>
          <Table size="small" aria-label={translate('Uygunsuz sorular')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Soru')}</TableCell>
                <TableCell align="right">{translate('Uygunsuz')}</TableCell>
                <TableCell align="right">{translate('Oran')}</TableCell>
                <TableCell align="right">{translate('Şube')}</TableCell>
                <TableCell>{translate('Son')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {r.questions.map((q) => (
                <TableRow key={`${q.questionId ?? q.text}`}>
                  <TableCell>
                    {q.text}
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      {q.critical && <StatusBadge status="critical" label={translate('Kritik')} />}
                      <Typography variant="caption" color="text.secondary">
                        {q.sectionName}
                      </Typography>
                    </Stack>
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {q.failed} / {q.answered}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {pctText(q.failRate)}
                  </TableCell>
                  <TableCell align="right" sx={numCell}>
                    {q.failBranchCount} / {q.branchCount}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{q.lastFailedDay ? fmtDate(q.lastFailedDay) : '–'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {r.questionTotal > r.questions.length && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
          {translate('İlk {n} soru gösteriliyor; {toplam} sorunun tamamı dışa aktarılan dosyadadır.', { n: r.questions.length, toplam: r.questionTotal })}
        </Typography>
      )}
    </SectionCard>
  );
}

export function ReportPage() {
  const meta = useInspectionMeta();
  const forms = useForms(true);
  const [branchId, setBranchId] = useUrlParam('sube');
  const [businessId, setBusinessId] = useUrlParam('isletme');
  const [formId, setFormId] = useUrlParam('form');
  const { range, setRange, today, def, error } = useReportRange();
  const filters = { branchId: branchId || undefined, businessId: businessId || undefined, formId: formId || undefined, from: range.from, to: range.to };
  const report = useInspectionReport(filters, !error);
  const exportPath = `/inspections/report/export${inspectionQs(filters)}`;
  const branches = useMemo(() => (meta.data?.branches ?? []).filter((b) => !businessId || b.businessId === businessId), [meta.data, businessId]);

  if (meta.isPending) return <Loading />;
  if (!meta.data) return <ErrorAlert error={meta.error} />;
  const m = meta.data;
  const r = report.data;
  const s = r?.summary;
  const is90 = range.from === def.from && range.to === def.to;

  return (
    <>
      <PageHeader title={translate('Denetim raporu')} subtitle={translate('Şubelerin denetim puanları, geçme oranları ve kritik uygunsuzlukları; önceki eşit uzunluktaki dönemle karşılaştırmalı.')} />
      <InspectionTabs meta={m} />
      <Filters>
        {m.businesses.length > 1 && (
          <TextField select size="small" label={translate('İşletme')} value={businessId} onChange={(e) => (setBusinessId(e.target.value), setBranchId(''))} sx={{ minWidth: 160 }}>
            <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
            {m.businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <BranchPicker branches={branches} value={branchId} onChange={setBranchId} allLabel={translate('Bütün şubeler')} />
        <TextField select size="small" label={translate('Form')} value={formId} onChange={(e) => setFormId(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Bütün formlar')}</MenuItem>
          {(forms.data?.items ?? []).map((f) => (
            <MenuItem key={f.id} value={f.id}>
              {f.name}
              {f.archived ? ` ${translate('(arşiv)')}` : ''}
            </MenuItem>
          ))}
        </TextField>
        <RangeFields range={range} onRange={setRange} today={today} />
        <Chip size="small" label={translate('Son 90 gün')} variant={is90 ? 'filled' : 'outlined'} color={is90 ? 'primary' : 'default'} onClick={() => setRange(def)} />
      </Filters>
      {error && <ErrorAlert error={new Error(error)} />}
      <ErrorAlert error={report.error} />
      {report.isPending && !error ? (
        <Loading />
      ) : !r || !s ? null : s.count === 0 && s.openNow === 0 && s.missed === 0 ? (
        <EmptyState title={translate('Bu aralıkta tamamlanmış denetim yok')} text={translate('Tarih aralığını genişletin ya da süzgeçleri temizleyin.')} />
      ) : (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(r.range.from)} – {fmtDate(r.range.to)} · {translate('karşılaştırma: {aralik}', { aralik: `${fmtDate(r.range.previous.from)} – ${fmtDate(r.range.previous.to)}` })}
          </Typography>
          <Grid data-tour="i-denetim-rapor-ozet" container spacing={2}>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Ortalama puan')} value={pctText(s.avgPct)} change={deltaText(s.deltaPct)} trend={trendOf(s.deltaPct)} note={translate('önceki {puan}', { puan: pctText(s.prevAvgPct) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Geçme oranı')} value={pctText(s.passRate)} change={deltaText(s.deltaPassRate)} trend={trendOf(s.deltaPassRate)} note={translate('{failed} denetim kaldı', { failed: s.failed })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Tamamlanan')} value={s.count} note={translate('önceki {n} · {sube} şube', { n: s.prevCount, sube: s.branchCount })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile
                label={translate('Kritik uygunsuzluk')}
                value={s.criticalFails}
                change={s.criticalFails - s.prevCriticalFails ? `${s.criticalFails - s.prevCriticalFails > 0 ? signMark('+') : signMark('−')}${Math.abs(s.criticalFails - s.prevCriticalFails)}` : undefined}
                trend={trendOf(s.criticalFails - s.prevCriticalFails, false)}
                note={translate('{n} uygunsuz madde', { n: s.failedItems })}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Plana uyum')} value={pctText(s.completionRate)} trend={s.missed ? 'bad' : 'neutral'} note={translate('{missed} kaçan · {openNow} açık · {cancelled} iptal', { missed: s.missed, openNow: s.openNow, cancelled: s.cancelled })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, xl: 2 }}>
              <StatTile label={translate('Düzeltici görev')} value={translate('{openTasks} açık', { openTasks: s.openTasks })} trend={s.overdueTasks ? 'bad' : 'neutral'} note={translate('{tasks} görev · {overdueTasks} gecikmiş', { tasks: s.tasks, overdueTasks: s.overdueTasks })} />
            </Grid>
          </Grid>
          {(s.best || s.worst) && r.branches.filter((b) => b.count).length > 1 && (
            <Card variant="outlined" sx={{ p: 1.5 }}>
              <Typography variant="body2">
                {s.best && translate('En iyi şube: {branchName} ({pctText}).', { branchName: s.best.branchName, pctText: pctText(s.best.avgPct) })} {s.worst && translate('En düşük şube: {branchName} ({pctText}).', { branchName: s.worst.branchName, pctText: pctText(s.worst.avgPct) })}
              </Typography>
            </Card>
          )}
          <BranchTable r={r} exportPath={exportPath} />
          <TrendCard r={r} exportPath={exportPath} />
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, lg: 6 }}>
              <SectionsCard r={r} exportPath={exportPath} />
            </Grid>
            <Grid size={{ xs: 12, lg: 6 }}>
              <QuestionsCard r={r} exportPath={exportPath} />
            </Grid>
          </Grid>
        </Stack>
      )}
    </>
  );
}
