/**
 * Haftalık ve aylık personel maliyeti: şube ve kişi kırılımı, ciroya oran,
 * CSV. Ne görüneceğini sunucu yetkiye göre süzer: ciroyu göremeyen oranı,
 * kapsamadığı kişinin satırını hiç almaz.
 */
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../components/table/StackedTable';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import type { LaborCell, LaborCostReport } from '../../api/types';
import { BarChart } from '../../components/charts/BarChart';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, Meter, SectionCard, StatTile, StatusBadge } from '../../components/ui';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDuration, fmtMoney, fmtMoneyWhole, fmtNumber, fmtPct } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { fmtRatio } from './DailyOverview';
import { arrangePeople, gapText, hourlyCost, LABOR_PEOPLE_SORTS, type LaborPeopleSort, periodCompare, planDeviants, planGap, sharePct, signedPct } from './laborInsights';
import { LaborWhyDialog } from './LaborWhyDialog';
import { WeakHours } from './WeakHours';
import { Row, SimpleTable } from './SalesInsights';
import { dateFormat, t as translate, signMark } from '../../i18n';

export interface LaborFilters {
  groupBy: 'week' | 'month';
  /** Boşsa sunucu varsayılanı: son 8 hafta ya da son 3 ay. */
  from: string;
  to: string;
  businessId: string;
  branchId: string;
}

export const defaultLaborFilters = (): LaborFilters => ({ groupBy: 'week', from: '', to: '', businessId: '', branchId: '' });

export function laborQuery(f: LaborFilters, csv?: 'branch' | 'person'): string {
  const p = new URLSearchParams();
  p.set('groupBy', f.groupBy);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.branchId) p.set('branchId', f.branchId);
  else if (f.businessId) p.set('businessId', f.businessId);
  if (csv) {
    p.set('format', 'csv');
    p.set('by', csv);
  }
  return `/reports/labor-cost?${p.toString()}`;
}

export function laborRangeError(f: LaborFilters): string | null {
  if (f.from && f.to && f.from > f.to) return translate('Başlangıç günü bitişten sonra olamaz.');
  return null;
}

type Costed = Pick<LaborCell, 'cost' | 'minutes' | 'plannedCost' | 'plannedMinutes'>;

function Money({ v }: { v: number | null }) {
  return <>{v === null ? '–' : fmtMoney(v)}</>;
}

function GapCell({ c }: { c: Costed }) {
  const g = planGap(c);
  if (!g) return <>–</>;
  const text = gapText(g, fmtDuration);
  if (g.unplanned || Math.abs(g.minutes) < 15) return <Typography variant="body2" color="text.secondary" component="span">{text}</Typography>;
  return <StatusBadge status={g.minutes > 0 ? 'behind' : 'ahead'} label={text} />;
}

function CellRow({ name, c, sales, share, total }: { name: ReactNode; c: LaborCell; sales: boolean; share?: number; total?: boolean }) {
  const hourly = hourlyCost(c);
  return (
    <TableRow data-satir={total ? 'toplam' : undefined}>
      <TableCell>{name}</TableCell>
      <TableCell align="right">{fmtDuration(c.minutes)}</TableCell>
      <TableCell align="right">{fmtMoney(c.cost)}</TableCell>
      {share !== undefined && (
        <TableCell align="right" sx={{ minWidth: 110 }}>
          <Stack direction="row" spacing={1} alignItems="center" justifyContent="flex-end">
            <Box sx={{ width: 56 }}>
              <Meter value={share} max={100} label={translate('Toplamdaki payı %{pay}', { pay: fmtNumber(share, 3) })} height={6} />
            </Box>
            <span>{fmtPct(share, 3)}</span>
          </Stack>
        </TableCell>
      )}
      <TableCell align="right">{hourly === null ? '–' : fmtMoney(hourly)}</TableCell>
      <TableCell align="right">{c.plannedMinutes ? fmtMoney(c.plannedCost) : '–'}</TableCell>
      <TableCell align="right">
        <GapCell c={c} />
      </TableCell>
      {sales && (
        <TableCell align="right">
          <Money v={c.net} />
        </TableCell>
      )}
      {sales && <TableCell align="right">{fmtRatio(c.ratio)}</TableCell>}
    </TableRow>
  );
}

function CellTable({ label, head, sales, share, children }: { label: string; head: string; sales: boolean; share?: boolean; children: ReactNode }) {
  return (
    <StackedTable component={Card} sx={{ mb: 2 }}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            <TableCell>{head}</TableCell>
            <TableCell align="right">{translate('Çalışılan')}</TableCell>
            <TableCell align="right">{translate('Personel maliyeti')}</TableCell>
            {share && <TableCell align="right">{translate('Pay')}</TableCell>}
            <TableCell align="right">{translate('Saat başı')}</TableCell>
            <TableCell align="right">{translate('Planlanan maliyet')}</TableCell>
            <TableCell align="right">{translate('Plandan fark')}</TableCell>
            {sales && <TableCell align="right">{translate('Net ciro')}</TableCell>}
            {sales && <TableCell align="right">{translate('Oran')}</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </StackedTable>
  );
}

function PersonName({ id, name, openPerson }: { id: string; name: string; openPerson?: (id: string) => void }) {
  if (!openPerson) return <>{name}</>;
  return (
    <Link component="button" type="button" underline="hover" onClick={() => openPerson(id)} sx={{ color: 'text.primary', fontWeight: 600, textAlign: 'left' }}>
      {name}
    </Link>
  );
}

/** Özet kartları: maliyet, ciroya oran, plana göre, saat başı. */
function LaborTiles({ r }: { r: LaborCostReport }) {
  const t = r.total;
  const gap = planGap(t);
  const hourly = hourlyCost(t);
  const cmp = periodCompare(r.periods, r.asOf.slice(0, 10));
  const unit = r.groupBy === 'week' ? 'hafta' : 'ay';
  const size = { xs: 6, md: r.salesVisible ? 3 : 4 };
  return (
    <Grid container spacing={2} sx={{ mb: 2 }}>
      <Grid size={size}>
        <StatTile
          label={translate('Personel maliyeti')}
          value={fmtMoney(t.cost)}
          change={cmp && cmp.costPct !== null ? (unit === 'hafta' ? translate('{oran} geçen haftaya göre', { oran: signedPct(cmp.costPct) }) : translate('{oran} geçen aya göre', { oran: signedPct(cmp.costPct) })) : undefined}
          trend={cmp && cmp.costPct !== null ? (cmp.costPct > 0 ? 'bad' : cmp.costPct < 0 ? 'good' : 'neutral') : 'neutral'}
          note={translate('{sure} çalışıldı', { sure: fmtDuration(t.minutes) })}
        />
      </Grid>
      {r.salesVisible && (
        <Grid size={size}>
          <StatTile
            label={translate('Ciroya oranı')}
            value={fmtRatio(t.ratio)}
            note={[translate('Net ciro {tutar}', { tutar: t.net === null ? '–' : fmtMoney(t.net) }), cmp && cmp.current.total.ratio !== null ? (unit === 'hafta' ? translate('son tam hafta {oran}', { oran: fmtRatio(cmp.current.total.ratio) }) : translate('son tam ay {oran}', { oran: fmtRatio(cmp.current.total.ratio) })) : null].filter(Boolean).join(' · ')}
          />
        </Grid>
      )}
      <Grid size={size}>
        <StatTile
          label={translate('Plana göre')}
          value={!gap || gap.unplanned ? '–' : `${gap.cost > 0 ? signMark('+') : gap.cost < 0 ? signMark('−') : ''}${fmtMoney(Math.abs(gap.cost))}`}
          trend={gap && !gap.unplanned && gap.pct !== null ? (gap.pct >= 5 ? 'bad' : gap.pct <= -5 ? 'good' : 'neutral') : 'neutral'}
          note={
            t.plannedMinutes
              ? translate('Planlanan {tutar} ({sure} vardiya)', { tutar: fmtMoney(t.plannedCost), sure: fmtDuration(t.plannedMinutes) }) + (gap?.pct !== null && gap?.pct !== undefined ? ' · ' + translate('süre {oran}', { oran: signedPct(gap.pct) }) : '')
              : translate('Vardiya planı yok')
          }
        />
      </Grid>
      <Grid size={size}>
        <StatTile label={translate('Saat başı maliyet')} value={hourly === null ? '–' : fmtMoney(hourly)} note={translate('çalışılan her saat için ortalama')} />
      </Grid>
    </Grid>
  );
}

/** Plandan en çok sapan kişiler; vardiyayı planlayan yöneticinin ilk bakacağı yer. */
function DeviantsCard({ r, openPerson }: { r: LaborCostReport; openPerson?: (id: string) => void }) {
  const list = useMemo(() => planDeviants(r.people), [r.people]);
  if (!r.total.plannedMinutes || list.length === 0) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <SectionCard title={translate('Plandan sapanlar')} subtitle={translate('Vardiya planından %10\'dan fazla az ya da çok çalışanlar ve plansız çalışanlar.')}>
        <SimpleTable
          step={5}
          label={translate('Plandan sapanlar')}
          head={[translate('Kişi'), translate('Planlanan'), translate('Çalışılan'), translate('Fark'), translate('Maliyet farkı')]}
        >
          {list.map((p) => (
            <Row
              key={p.membershipId}
              cells={[
                <PersonName key="n" id={p.membershipId} name={p.personName} openPerson={openPerson} />,
                p.plannedMinutes ? fmtDuration(p.plannedMinutes) : '–',
                fmtDuration(p.minutes),
                <GapCell key="g" c={p} />,
                p.gap.unplanned ? fmtMoney(p.cost) : `${p.gap.cost > 0 ? signMark('+') : p.gap.cost < 0 ? signMark('−') : ''}${fmtMoney(Math.abs(p.gap.cost))}`,
              ]}
            />
          ))}
        </SimpleTable>
      </SectionCard>
    </Box>
  );
}

function PeopleTable({ r, branchName, openPerson }: { r: LaborCostReport; branchName: Map<string, string>; openPerson?: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<LaborPeopleSort>('cost');
  const people = useMemo(() => arrangePeople(r.people, q, sort), [r.people, q, sort]);
  const visibleCost = r.people.reduce((a, p) => a + p.cost, 0);
  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          {translate('Kişilere göre')}
        </Typography>
        <TextField size="small" label={translate('Kişi ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} />
        <TextField size="small" select label={translate('Sırala')} value={sort} onChange={(e) => setSort(e.target.value as LaborPeopleSort)} sx={{ minWidth: 200 }}>
          {LABOR_PEOPLE_SORTS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <StackedTable component={Card} step={8} sx={{ mb: 2 }}>
        <Table size="small" aria-label={translate('Kişilere göre')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Kişi')}</TableCell>
              <TableCell>{translate('Şube')}</TableCell>
              <TableCell align="right">{translate('Çalışılan')}</TableCell>
              <TableCell align="right">{translate('Personel maliyeti')}</TableCell>
              <TableCell align="right">{translate('Pay')}</TableCell>
              <TableCell align="right">{translate('Saat başı')}</TableCell>
              <TableCell align="right">{translate('Planlanan maliyet')}</TableCell>
              <TableCell align="right">{translate('Plandan fark')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {people.length === 0 && (
              <TableRow>
                <TableCell colSpan={8}>
                  <Typography variant="body2" color="text.secondary">
                    {translate('Aramaya uyan kişi yok.')}
                  </Typography>
                </TableCell>
              </TableRow>
            )}
            {people.map((p) => {
              const hourly = hourlyCost(p);
              const share = sharePct(p.cost, visibleCost);
              return (
                <TableRow key={p.membershipId} hover>
                  <TableCell>
                    <PersonName id={p.membershipId} name={p.personName} openPerson={openPerson} />
                  </TableCell>
                  <TableCell>{p.branchIds.map((id) => branchName.get(id)).filter(Boolean).join(', ')}</TableCell>
                  <TableCell align="right">{fmtDuration(p.minutes)}</TableCell>
                  <TableCell align="right">{fmtMoney(p.cost)}</TableCell>
                  <TableCell align="right">{fmtPct(share, 3)}</TableCell>
                  <TableCell align="right">{hourly === null ? '–' : fmtMoney(hourly)}</TableCell>
                  <TableCell align="right">{p.plannedMinutes ? fmtMoney(p.plannedCost) : '–'}</TableCell>
                  <TableCell align="right">
                    <GapCell c={p} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </StackedTable>
    </>
  );
}

export function LaborCostPage() {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const [filters, setFilters] = useState<LaborFilters>(defaultLaborFilters);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [downloading, setDownloading] = useState(false);
  const [whyOpen, setWhyOpen] = useState(false);
  const set = (patch: Partial<LaborFilters>) => setFilters((f) => ({ ...f, ...patch }));

  const invalid = laborRangeError(filters);
  const path = laborQuery(filters);
  const q = useQuery({
    queryKey: ['labor-cost', accountId, path],
    queryFn: () => api.get<LaborCostReport>(path),
    enabled: !!accountId && !invalid,
  });
  const r = q.data;
  const branchList = (branches.data ?? []).filter((b) => !filters.businessId || b.businessId === filters.businessId);
  // Seçilen şube öbür ekranlarda da açık kalsın (lib/sharedBranch).
  useSyncSharedBranch(filters.branchId, (id) => set({ branchId: id }), branches.data ? branchList : undefined);
  const multiBusiness = new Set((r?.branches ?? []).map((b) => b.businessId)).size > 1;
  const branchName = new Map((r?.branches ?? []).map((b) => [b.id, multiBusiness ? `${b.businessName} · ${b.name}` : b.name]));
  const navigate = useNavigate();
  const openPerson = can(access, 'MEMBER_VIEW') ? (id: string) => navigate(`/panel/kisiler/${id}`) : undefined;

  async function download(by: 'branch' | 'person') {
    setDownloadError(null);
    setDownloading(true);
    try {
      const out = await api.download(laborQuery(filters, by), `personel-maliyeti_${r?.from ?? ''}_${r?.to ?? ''}.csv`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setDownloadError(e);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <PageHeader
        title={translate('Personel maliyeti')}
        subtitle={translate('Giriş-çıkış kayıtlarından ve girilen ücretlerden haftalık ya da aylık maliyet, şube ve kişi kırılımı.')}
        action={
          <Stack direction="row" spacing={1} data-tour="c-maliyet-indir">
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download('branch')} disabled={!r || downloading}>
              {translate('Şubelere göre CSV')}
            </Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download('person')} disabled={!r || downloading || !r.people.length}>
              {translate('Kişilere göre CSV')}
            </Button>
          </Stack>
        }
      />
      <Card sx={{ p: 2, mb: 2 }} data-tour="c-maliyet-suzgec">
        <FilterRow direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap alignItems={{ md: 'center' }}>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={filters.groupBy}
            onChange={(_, v) => v && set({ groupBy: v, from: '', to: '' })}
            aria-label={translate('Dönem')}
          >
            <ToggleButton value="week">{translate('Haftalık')}</ToggleButton>
            <ToggleButton value="month">{translate('Aylık')}</ToggleButton>
          </ToggleButtonGroup>
          <TextField type="date" label={translate('Başlangıç')} value={filters.from || r?.from || ''} onChange={(e) => set({ from: e.target.value, to: filters.to || r?.to || '' })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label={translate('Bitiş')} value={filters.to || r?.to || ''} onChange={(e) => set({ to: e.target.value, from: filters.from || r?.from || '' })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label={translate('İşletme')} value={filters.businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {branchList.length > 1 && (
            <BranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel={translate('Bütün şubeler')} />
          )}
        </FilterRow>
      </Card>
      {invalid && <Alert severity="warning" sx={{ mb: 2 }}>{invalid}</Alert>}
      <ErrorAlert error={downloadError} />
      <ErrorAlert error={q.error} />
      {!invalid && q.isPending && <Loading label={translate('Personel maliyeti yükleniyor')} />}
      {r && (
        <>
          <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 1.5, minHeight: 44 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(r.from)} – {fmtDate(r.to)}
            </Typography>
            {r.why && <Button onClick={() => setWhyOpen(true)} sx={{ minHeight: 44 }} data-tour="c-maliyet-neden">{translate('Neden değişti?')}</Button>}
          </Stack>
          {whyOpen && r.why && <LaborWhyDialog why={r.why} missing={r.missingRates.length} personLink={openPerson && ((id) => `/panel/kisiler/${id}`)} onClose={() => setWhyOpen(false)} />}
          <LaborTiles r={r} />
          {r.missingRates.length > 0 && (
            <Alert
              severity="warning"
              sx={{ mb: 2 }}
              action={
                can(access, 'PAYROLL_MANAGE') && (
                  <Button component={RouterLink} to="/panel/kisiler" size="small">
                    {translate('Ücret gir')}
                  </Button>
                )
              }
            >
              {missingText(r.missingRates.map((m) => m.personName))}
            </Alert>
          )}
          {r.total.minutes === 0 && r.total.plannedMinutes === 0 ? (
            <EmptyState title={translate('Bu aralıkta mesai kaydı yok')} text={translate('Personel giriş-çıkış yaptıkça maliyet burada görünür.')} />
          ) : (
            <>
              {r.periods.length > 1 && (
                <Card sx={{ p: 2.5, mb: 2 }}>
                  <BarChart
                    title={r.groupBy === 'week' ? translate('Haftalara göre personel maliyeti') : translate('Aylara göre personel maliyeti')}
                    axis={(v) => fmtMoneyWhole(v)}
                    points={r.periods.map((p) => ({
                      key: p.key,
                      label: periodAxisLabel(p.from, r.groupBy),
                      value: p.total.cost,
                      title: p.label,
                      detail: [fmtMoneyWhole(p.total.cost), fmtDuration(p.total.minutes), r.salesVisible && p.total.ratio !== null ? translate('ciroya oranı {oran}', { oran: fmtRatio(p.total.ratio) }) : null]
                        .filter(Boolean)
                        .join(' · '),
                    }))}
                  />
                </Card>
              )}
              <DeviantsCard r={r} openPerson={openPerson} />
              {r.salesVisible && <WeakHours branchId={filters.branchId} branches={r.branches.filter((b) => b.salesVisible).map((b) => ({ id: b.id, name: branchName.get(b.id) ?? b.name }))} canPlan={can(access, 'SHIFT_MANAGE')} />}
              <Typography variant="h6" sx={{ mb: 1 }}>
                {r.groupBy === 'week' ? translate('Haftalara göre') : translate('Aylara göre')}
              </Typography>
              <CellTable label={translate('Dönemlere göre')} head={r.groupBy === 'week' ? translate('Hafta') : translate('Ay')} sales={r.salesVisible}>
                {r.periods.map((p) => (
                  <CellRow key={p.key} name={p.label} c={p.total} sales={r.salesVisible} />
                ))}
                <CellRow name={<b>{translate('Toplam')}</b>} c={r.total} sales={r.salesVisible} total />
              </CellTable>
              {r.branches.length > 1 && (
                <>
                  <Typography variant="h6" sx={{ mb: 1 }}>
                    {translate('Şubelere göre')}
                  </Typography>
                  <CellTable label={translate('Şubelere göre')} head={translate('Şube')} sales={r.salesVisible} share>
                    {[...r.branches]
                      .sort((a, b) => b.cost - a.cost)
                      .map((b) => (
                        <CellRow key={b.id} name={branchName.get(b.id)} c={b} sales={r.salesVisible} share={sharePct(b.cost, r.total.cost)} />
                      ))}
                  </CellTable>
                </>
              )}
              {r.people.length > 0 && <PeopleTable r={r} branchName={branchName} openPerson={openPerson} />}
            </>
          )}
          <Typography variant="caption" color="text.secondary" component="p">
            {translate('Maliyet giriş-çıkış kayıtlarından ve o gün geçerli ücretten hesaplanır; aylık ücret saate bölünür. Gece yarısını geçen mesai iki güne bölünür. Plandan fark, çalışılan süreden vardiyada planlanan süre çıkarılarak bulunur; 15 dakikanın altı plana uygun sayılır.')}
            {r.salesVisible && ' ' + translate('Oran yalnızca cirosunu görebildiğiniz şubelerden hesaplanır.')}
            {r.hiddenPeople > 0 && ' ' + translate('Şube toplamlarında ücretini göremediğiniz {n} kişinin maliyeti de var; onlar kişi listesinde yok.', { n: r.hiddenPeople })}
          </Typography>
        </>
      )}
    </>
  );
}

/** Eksen etiketi: hafta için "7 Ara", ay için "Ara". */
export function periodAxisLabel(from: string, groupBy: 'week' | 'month'): string {
  const d = new Date(`${from}T12:00:00`);
  return groupBy === 'week' ? dateFormat({ day: 'numeric', month: 'short' }).format(d) : dateFormat({ month: 'short' }).format(d);
}

export function missingText(names: string[]): string {
  const n = names.length;
  return translate('{n} kişinin ücreti girilmemiş ({kisiler}); onların çalıştığı saatler maliyete katılmadı.', { n, kisiler: names.slice(0, 3).join(', ') + (n > 3 ? ' ' + translate('ve diğerleri') : '') });
}
