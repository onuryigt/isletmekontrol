/**
 * Genel görev raporu (43. aşama): seçilen aralıkta kişi, görev, şube ve
 * değerlendiren kırılımı. Süzgeçler adreste tutulur; her tablo Excel ve CSV
 * olarak iner; görev satırı tek görev raporuna açılır.
 */
import SearchIcon from '@mui/icons-material/Search';
import { Alert, Box, Button, Chip, InputAdornment, Stack, Tab, Tabs, TableSortLabel, TextField, Typography } from '@mui/material';
import Grid from '@mui/material/Grid';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import type { TaskGeneralReport } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { filterRowSx, Meter, StatTile } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtSignedPct } from '../../lib/format';
import { useBranches, useBusinesses, useTaskGeneralReport } from '../../lib/queries';
import { useSharedBranch } from '../../lib/sharedBranch';
import { BranchSelect } from './BranchFilter';
import { presetRange, RANGE_PRESETS, type RangePreset, shownPreset } from './reportInsights';
import { Row, SimpleTable } from './SalesInsights';
import { ExportButtons, rateText, ratingText, TaskSubNav, useUrlFilters, validDay } from './taskPages';
import { t as translate, tx } from '../../i18n';

type TableKey = 'people' | 'tasks' | 'branches' | 'reviewers';
const TABLES: { key: TableKey; slug: string; label: string }[] = [
  { key: 'people', slug: 'kisiler', label: tx('Kişiler') },
  { key: 'tasks', slug: 'gorevler', label: tx('Görevler') },
  { key: 'branches', slug: 'subeler', label: tx('Şubeler') },
  { key: 'reviewers', slug: 'degerlendirenler', label: tx('Değerlendirenler') },
];

type Dir = 'asc' | 'desc';
interface Sort {
  by: string;
  dir: Dir;
}

/** Sıralanabilir başlık: tıklanınca yön değişir. */
function SortHead({ id, label, sort, onSort }: { id: string; label: string; sort: Sort; onSort(by: string): void }) {
  return (
    <TableSortLabel active={sort.by === id} direction={sort.by === id ? sort.dir : 'desc'} onClick={() => onSort(id)}>
      {label}
    </TableSortLabel>
  );
}

function sortRows<T>(rows: T[], sort: Sort, get: (row: T, by: string) => string | number | null): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a, sort.by);
    const y = get(b, sort.by);
    // Verisi olmayan satırlar yönden bağımsız sonda kalır.
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    if (typeof x === 'string' || typeof y === 'string') return sign * String(x).localeCompare(String(y), 'tr');
    return sign * (x - y);
  });
}

const matches = (text: string, query: string) => text.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr'));

function PeopleTable({ r, query, sort, onSort }: { r: TaskGeneralReport; query: string; sort: Sort; onSort(by: string): void }) {
  const rows = sortRows(
    r.people.filter((p) => matches(p.name, query)),
    sort,
    (p, by) => (by === 'name' ? p.name : ((p as unknown as Record<string, number | null>)[by] ?? null)),
  );
  const h = (id: string, label: string) => <SortHead key={id} id={id} label={label} sort={sort} onSort={onSort} />;
  const sum = (f: (p: TaskGeneralReport['people'][number]) => number) => rows.reduce((a, p) => a + f(p), 0);
  return (
    <SimpleTable
      label={translate('Kişi bazında görev raporu')}
      head={[
        h('name', translate('Kişi')),
        h('assigned', translate('Atanan')),
        h('completed', translate('Tamamladığı')),
        h('successRate', translate('Başarı oranı')),
        h('onTimeRate', translate('Zamanında')),
        h('late', translate('Geç')),
        h('share', translate('Payı')),
        h('averageRating', translate('Ortalama puan')),
        h('photos', translate('Fotoğraf')),
      ]}
      empty={rows.length === 0}
      emptyText={query ? translate('Aramaya uyan kişi yok.') : translate('Bu aralıkta görev tamamlayan ya da görev atanan kişi yok.')}
      footer={rows.length > 1 ? [translate('Toplam'), sum((p) => p.assigned), sum((p) => p.completed), '', '', sum((p) => p.late), '', '', sum((p) => p.photos)] : undefined}
    >
      {rows.map((p) => (
        <Row
          key={p.membershipId}
          cells={[
            p.name,
            p.assigned,
            p.completed,
            rateText(p.successRate),
            rateText(p.onTimeRate),
            p.late,
            rateText(p.share),
            p.reviewed ? `${ratingText(p.averageRating)} (${p.reviewed})` : '–',
            p.photos,
          ]}
        />
      ))}
    </SimpleTable>
  );
}

function TasksTable({ r, query, sort, onSort }: { r: TaskGeneralReport; query: string; sort: Sort; onSort(by: string): void }) {
  const navigate = useNavigate();
  const rows = sortRows(
    r.tasks.filter((t) => matches(`${t.title} ${t.targetLabel} ${t.branchName}`, query)),
    sort,
    (t, by) => (by === 'title' ? t.title : ((t as unknown as Record<string, number | null>)[by] ?? null)),
  );
  const h = (id: string, label: string) => <SortHead key={id} id={id} label={label} sort={sort} onSort={onSort} />;
  const sum = (f: (t: TaskGeneralReport['tasks'][number]) => number) => rows.reduce((a, t) => a + f(t), 0);
  return (
    <SimpleTable
      label={translate('Görev bazında rapor')}
      head={[
        h('title', translate('Görev')),
        translate('Hedef'),
        h('total', translate('Toplam')),
        h('done', translate('Yapıldı')),
        h('open', translate('Yapılmadı')),
        h('completionRate', translate('Tamamlanma')),
        h('onTimeRate', translate('Zamanında')),
        h('averageRating', translate('Ortalama puan')),
        translate('Son tamamlanma'),
      ]}
      empty={rows.length === 0}
      emptyText={query ? translate('Aramaya uyan görev yok.') : translate('Bu aralıkta görev yok.')}
      footer={rows.length > 1 ? [translate('Toplam'), '', sum((t) => t.total), sum((t) => t.done), sum((t) => t.open), '', '', '', ''] : undefined}
    >
      {rows.map((t) => (
        <Row
          key={t.key}
          onClick={() => navigate(`/panel/gorevler/rapor/gorev?key=${encodeURIComponent(t.key)}&from=${r.from}&to=${r.to}`)}
          cells={[
            <Box key="t">
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {t.title}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {[t.typeLabel, t.branchName, t.archived ? translate('arşivde') : ''].filter(Boolean).join(' · ')}
              </Typography>
            </Box>,
            `${t.targetKindLabel}: ${t.targetLabel}`,
            t.total,
            t.done,
            t.open,
            <Stack key="c" direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
              <Box sx={{ width: 72 }}>
                <Meter value={t.done} max={t.total} label={translate('{title} tamamlanma oranı', { title: t.title })} height={6} />
              </Box>
              <span>{rateText(t.completionRate)}</span>
            </Stack>,
            rateText(t.onTimeRate),
            t.reviewed ? ratingText(t.averageRating) : '–',
            t.lastCompletedAt ? fmtDateTime(t.lastCompletedAt) : '–',
          ]}
        />
      ))}
    </SimpleTable>
  );
}

function BranchesTable({ r, sort, onSort }: { r: TaskGeneralReport; sort: Sort; onSort(by: string): void }) {
  const rows = sortRows(r.branches, sort, (b, by) => (by === 'name' ? b.name : ((b as unknown as Record<string, number | null>)[by] ?? null)));
  const h = (id: string, label: string) => <SortHead key={id} id={id} label={label} sort={sort} onSort={onSort} />;
  return (
    <SimpleTable
      label={translate('Şube bazında görev raporu')}
      head={[h('name', translate('Şube')), h('total', translate('Toplam')), h('done', translate('Yapıldı')), h('overdue', translate('Geciken')), h('completionRate', translate('Tamamlanma')), h('onTimeRate', translate('Zamanında')), h('reviewRate', translate('Değerlendirilen')), h('averageRating', translate('Ortalama puan'))]}
      empty={rows.length === 0}
      emptyText={translate('Bu aralıkta görev yok.')}
    >
      {rows.map((b) => (
        <Row
          key={b.branchId}
          cells={[b.name, b.total, b.done, b.overdue, rateText(b.completionRate), rateText(b.onTimeRate), rateText(b.reviewRate), b.reviewed ? ratingText(b.averageRating) : '–']}
        />
      ))}
    </SimpleTable>
  );
}

function ReviewersTable({ r }: { r: TaskGeneralReport }) {
  return (
    <>
      <SimpleTable
        label={translate('Değerlendirenler')}
        head={[translate('Değerlendiren'), translate('Değerlendirme'), translate('Ortalama puan'), '1', '2', '3', '4', '5']}
        empty={r.reviewers.length === 0}
        emptyText={translate('Bu aralıkta değerlendirilen görev yok. Tamamlanan görevleri Görevler sayfasındaki \'Değerlendirme bekleyen\' sekmesinden puanlayabilirsiniz.')}
      >
        {r.reviewers.map((v) => (
          <Row
            key={v.membershipId}
            cells={[
              <Stack key="n" direction="row" spacing={1} alignItems="center">
                <span>{v.name}</span>
                {v.sameScore && <Chip size="small" color="warning" variant="outlined" label={translate('hep aynı puan')} />}
              </Stack>,
              v.count,
              ratingText(v.averageRating),
              ...v.distribution.map((n) => n),
            ]}
          />
        ))}
      </SimpleTable>
      {r.reviewers.some((v) => v.sameScore) && (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          {translate('"Hep aynı puan" işareti, en az beş değerlendirmenin tamamına aynı puanı veren kişileri gösterir. Puanların ayırt edici olması için değerlendirmeleri gözden geçirmek isteyebilirsiniz.')}
        </Alert>
      )}
    </>
  );
}

function changeOf(now: number | null, before: number | null | undefined): { text?: string; trend: 'good' | 'bad' | 'neutral' } {
  if (now === null || before === null || before === undefined) return { trend: 'neutral' };
  const diff = Math.round((now - before) * 10) / 10;
  if (diff === 0) return { text: translate('değişmedi'), trend: 'neutral' };
  return { text: translate('{fark} puan', { fark: fmtSignedPct(diff, 1).replace('%', '') }), trend: diff > 0 ? 'good' : 'bad' };
}

export function TaskReportPage() {
  const branches = useBranches();
  const businesses = useBusinesses();
  const [params, patch] = useUrlFilters();
  const [tapped, setTapped] = useState<RangePreset | null>(params.get('from') ? null : 'last-30');
  const [branchId, setBranchId] = useSharedBranch(branches.data);
  const fallback = useMemo(() => presetRange('last-30'), []);
  const from = validDay(params.get('from')) || fallback.from;
  const to = validDay(params.get('to')) || fallback.to;
  const tab = TABLES.find((t) => t.slug === params.get('tablo'))?.key ?? 'people';
  const [query, setQuery] = useState('');
  const [sorts, setSorts] = useState<Record<TableKey, Sort>>({
    people: { by: 'completed', dir: 'desc' },
    tasks: { by: 'completionRate', dir: 'asc' },
    branches: { by: 'total', dir: 'desc' },
    reviewers: { by: 'count', dir: 'desc' },
  });
  const onSort = (by: string) =>
    setSorts((s) => ({ ...s, [tab]: { by, dir: s[tab].by === by ? (s[tab].dir === 'asc' ? 'desc' : 'asc') : by === 'name' || by === 'title' ? 'asc' : 'desc' } }));

  const invalid = from > to;
  const q = useTaskGeneralReport({ from, to, branchId: branchId || undefined }, !invalid);
  const r = invalid ? undefined : q.data;
  const active = shownPreset({ from, to }, tapped);
  const exportPath = `/task-reports/general/export?table=${tab}&from=${from}&to=${to}${branchId ? `&branchId=${branchId}` : ''}`;
  const t = r?.totals;
  const prev = r?.previous;
  const prevNote = prev ? translate('önceki {days} güne göre', { days: r!.days }) : undefined;
  const completion = changeOf(t?.completionRate ?? null, prev?.completionRate);
  const onTime = changeOf(t?.onTimeRate ?? null, prev?.onTimeRate);

  let table: ReactNode = null;
  if (r) {
    if (tab === 'people') table = <PeopleTable r={r} query={query} sort={sorts.people} onSort={onSort} />;
    else if (tab === 'tasks') table = <TasksTable r={r} query={query} sort={sorts.tasks} onSort={onSort} />;
    else if (tab === 'branches') table = <BranchesTable r={r} sort={sorts.branches} onSort={onSort} />;
    else table = <ReviewersTable r={r} />;
  }

  return (
    <>
      <PageHeader
        title={translate('Görev raporu')}
        subtitle={r ? translate('{baslangic} – {bitis} · {days} gün', { baslangic: fmtDate(r.from), bitis: fmtDate(r.to), days: r.days }) : translate('Kim, hangi görevi, ne kadar zamanında tamamladı.')}
        action={<ExportButtons path={exportPath} name={`gorev-raporu_${from}_${to}`} disabled={!r || invalid} />}
      />
      <TaskSubNav current="report" />

      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Hazır aralıklar')}>
        {RANGE_PRESETS.map((p) => (
          <Chip
            key={p.value}
            label={translate(p.label)}
            clickable
            color={active === p.value ? 'primary' : 'default'}
            variant={active === p.value ? 'filled' : 'outlined'}
            onClick={() => { setTapped(p.value); patch(presetRange(p.value)); }}
          />
        ))}
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2, ...filterRowSx }} flexWrap="wrap" useFlexGap>
        <TextField label={translate('Başlangıç')} type="date" size="small" value={from} onChange={(e) => patch({ from: validDay(e.target.value) || null })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField label={translate('Bitiş')} type="date" size="small" value={to} onChange={(e) => patch({ to: validDay(e.target.value) || null })} slotProps={{ inputLabel: { shrink: true } }} />
        <BranchSelect
          branches={branches.data ?? []}
          businesses={businesses.data ?? []}
          value={branchId}
          onChange={(id) => {
            setBranchId(id);
            patch({ sube: id || null });
          }}
          allLabel={translate('Bütün şubeler')}
        />
      </Stack>

      {invalid && <Alert severity="warning">{translate('Başlangıç tarihi bitiş tarihinden sonra olamaz.')}</Alert>}
      <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      {!invalid && q.isPending && <Loading />}

      {r && t && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Görev')} value={String(t.total)} note={(prev ? translate('{definitions} farklı görev · önceki dönem {onceki}', { definitions: t.definitions, onceki: prev.total }) : translate('{definitions} farklı görev', { definitions: t.definitions }))} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Tamamlanma')} value={rateText(t.completionRate)} change={completion.text} trend={completion.trend} note={completion.text ? prevNote : translate('{done} yapıldı · {open} açık', { done: t.done, open: t.open })} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Zamanında')} value={rateText(t.onTimeRate)} change={onTime.text} trend={onTime.trend} note={onTime.text ? prevNote : translate('{late} geç tamamlandı', { late: t.late })} />
            </Grid>
            <Grid size={{ xs: 6, md: 2.4 }}>
              <StatTile label={translate('Geciken açık görev')} value={String(t.overdue)} note={t.overdue ? translate('son zamanı geçti, hâlâ açık') : translate('geciken yok')} />
            </Grid>
            <Grid size={{ xs: 12, md: 2.4 }}>
              <StatTile
                label={translate('Ortalama puan')}
                value={ratingText(t.averageRating)}
                note={(prev?.averageRating != null ? translate('{reviewed} değerlendirildi · {reviewPending} bekliyor · önceki {puan}', { reviewed: t.reviewed, reviewPending: t.reviewPending, puan: ratingText(prev.averageRating) }) : translate('{reviewed} değerlendirildi · {reviewPending} bekliyor', { reviewed: t.reviewed, reviewPending: t.reviewPending }))}
              />
            </Grid>
          </Grid>

          {t.total === 0 ? (
            <EmptyState
              title={translate('Bu aralıkta görev yok')}
              text={translate('Tarihleri ya da şube seçimini değiştirerek tekrar bakabilirsiniz.')}
              action={
                <Button component={RouterLink} to="/panel/gorevler" variant="outlined">
                  {translate('Görevlere git')}
                </Button>
              }
            />
          ) : (
            <>
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }} justifyContent="space-between" sx={{ mb: 1.5 }}>
                <Tabs value={tab} onChange={(_e, v: TableKey) => patch({ tablo: v === 'people' ? null : TABLES.find((x) => x.key === v)!.slug })} variant="scrollable" allowScrollButtonsMobile>
                  {TABLES.map((x) => (
                    <Tab key={x.key} value={x.key} label={`${translate(x.label)} (${r[x.key].length})`} />
                  ))}
                </Tabs>
                {(tab === 'people' || tab === 'tasks') && (
                  <TextField
                    size="small"
                    placeholder={tab === 'people' ? translate('Kişi ara') : translate('Görev ara')}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    slotProps={{
                      htmlInput: { 'aria-label': tab === 'people' ? translate('Kişi ara') : translate('Görev ara') },
                      input: {
                        startAdornment: (
                          <InputAdornment position="start">
                            <SearchIcon fontSize="small" />
                          </InputAdornment>
                        ),
                      },
                    }}
                  />
                )}
              </Stack>
              {table}
              {tab === 'tasks' && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                  {translate('Bir görevin satırına tıklayınca o görevin gün gün geçmişi açılır.')}
                </Typography>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
