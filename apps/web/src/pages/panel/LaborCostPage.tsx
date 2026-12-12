/**
 * Haftalık ve aylık personel maliyeti: şube ve kişi kırılımı, ciroya oran,
 * CSV. Ne görüneceğini sunucu yetkiye göre süzer: ciroyu göremeyen oranı,
 * kapsamadığı kişinin satırını hiç almaz.
 */
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Grid,
  MenuItem,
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
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { LaborCell, LaborCostReport } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDuration, fmtMoney } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches, useBusinesses } from '../../lib/queries';
import { useSyncSharedBranch } from '../../lib/sharedBranch';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { fmtRatio } from './DailyOverview';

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
  if (f.from && f.to && f.from > f.to) return 'Başlangıç günü bitişten sonra olamaz.';
  return null;
}

function Money({ v }: { v: number | null }) {
  return <>{v === null ? '–' : fmtMoney(v)}</>;
}

function SummaryCard({ title, value, detail }: { title: string; value: string; detail?: string }) {
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Typography variant="body2" color="text.secondary">
          {title}
        </Typography>
        <Typography variant="h5" component="div" sx={{ my: 0.5 }}>
          {value}
        </Typography>
        {detail && (
          <Typography variant="body2" color="text.secondary">
            {detail}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

function CellRow({ name, c, sales }: { name: ReactNode; c: LaborCell; sales: boolean }) {
  return (
    <TableRow>
      <TableCell>{name}</TableCell>
      <TableCell align="right">{fmtDuration(c.minutes)}</TableCell>
      <TableCell align="right">{fmtMoney(c.cost)}</TableCell>
      <TableCell align="right">{c.plannedMinutes ? fmtMoney(c.plannedCost) : '–'}</TableCell>
      {sales && (
        <TableCell align="right">
          <Money v={c.net} />
        </TableCell>
      )}
      {sales && <TableCell align="right">{fmtRatio(c.ratio)}</TableCell>}
    </TableRow>
  );
}

function CellTable({ label, head, sales, children }: { label: string; head: string; sales: boolean; children: ReactNode }) {
  return (
    <TableContainer component={Card} sx={{ mb: 2 }}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            <TableCell>{head}</TableCell>
            <TableCell align="right">Çalışılan</TableCell>
            <TableCell align="right">Personel maliyeti</TableCell>
            <TableCell align="right">Planlanan maliyet</TableCell>
            {sales && <TableCell align="right">Net ciro</TableCell>}
            {sales && <TableCell align="right">Oran</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>{children}</TableBody>
      </Table>
    </TableContainer>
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
        title="Personel maliyeti"
        subtitle="Giriş-çıkış kayıtlarından ve girilen ücretlerden haftalık ya da aylık maliyet, şube ve kişi kırılımı."
        action={
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download('branch')} disabled={!r || downloading}>
              Şubelere göre CSV
            </Button>
            <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download('person')} disabled={!r || downloading || !r.people.length}>
              Kişilere göre CSV
            </Button>
          </Stack>
        }
      />
      <Card sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} flexWrap="wrap" useFlexGap alignItems={{ md: 'center' }}>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={filters.groupBy}
            onChange={(_, v) => v && set({ groupBy: v, from: '', to: '' })}
            aria-label="Dönem"
          >
            <ToggleButton value="week">Haftalık</ToggleButton>
            <ToggleButton value="month">Aylık</ToggleButton>
          </ToggleButtonGroup>
          <TextField type="date" label="Başlangıç" value={filters.from || r?.from || ''} onChange={(e) => set({ from: e.target.value, to: filters.to || r?.to || '' })} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" label="Bitiş" value={filters.to || r?.to || ''} onChange={(e) => set({ to: e.target.value, from: filters.from || r?.from || '' })} slotProps={{ inputLabel: { shrink: true } }} />
          {(businesses.data?.length ?? 0) > 1 && (
            <TextField select label="İşletme" value={filters.businessId} onChange={(e) => set({ businessId: e.target.value, branchId: '' })} sx={{ minWidth: 200 }}>
              <MenuItem value="">Bütün işletmeler</MenuItem>
              {businesses.data!.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {branchList.length > 1 && (
            <BranchSelect branches={branchList} businesses={businesses.data ?? []} value={filters.branchId} onChange={(id) => set({ branchId: id })} allLabel="Bütün şubeler" />
          )}
        </Stack>
      </Card>
      {invalid && <Alert severity="warning" sx={{ mb: 2 }}>{invalid}</Alert>}
      <ErrorAlert error={downloadError} />
      <ErrorAlert error={q.error} />
      {!invalid && q.isPending && <Loading label="Personel maliyeti yükleniyor" />}
      {r && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {fmtDate(r.from)} – {fmtDate(r.to)}
          </Typography>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <SummaryCard title="Personel maliyeti" value={fmtMoney(r.total.cost)} detail={`${fmtDuration(r.total.minutes)} çalışıldı`} />
            </Grid>
            {r.salesVisible && (
              <Grid size={{ xs: 12, sm: 4 }}>
                <SummaryCard title="Ciroya oranı" value={fmtRatio(r.total.ratio)} detail={`Net ciro ${r.total.net === null ? '–' : fmtMoney(r.total.net)}`} />
              </Grid>
            )}
            <Grid size={{ xs: 12, sm: 4 }}>
              <SummaryCard
                title="Planlanan maliyet"
                value={r.total.plannedMinutes ? fmtMoney(r.total.plannedCost) : '–'}
                detail={r.total.plannedMinutes ? `${fmtDuration(r.total.plannedMinutes)} vardiya` : 'Vardiya planı yok'}
              />
            </Grid>
          </Grid>
          {r.missingRates.length > 0 && (
            <Alert
              severity="warning"
              sx={{ mb: 2 }}
              action={
                can(access, 'PAYROLL_MANAGE') && (
                  <Button component={RouterLink} to="/panel/kisiler" size="small">
                    Ücret gir
                  </Button>
                )
              }
            >
              {missingText(r.missingRates.map((m) => m.personName))}
            </Alert>
          )}
          {r.total.minutes === 0 && r.total.plannedMinutes === 0 ? (
            <EmptyState title="Bu aralıkta mesai kaydı yok" text="Personel giriş-çıkış yaptıkça maliyet burada görünür." />
          ) : (
            <>
              <Typography variant="h6" sx={{ mb: 1 }}>
                {r.groupBy === 'week' ? 'Haftalara göre' : 'Aylara göre'}
              </Typography>
              <CellTable label="Dönemlere göre" head={r.groupBy === 'week' ? 'Hafta' : 'Ay'} sales={r.salesVisible}>
                {r.periods.map((p) => (
                  <CellRow key={p.key} name={p.label} c={p.total} sales={r.salesVisible} />
                ))}
                <CellRow name={<b>Toplam</b>} c={r.total} sales={r.salesVisible} />
              </CellTable>
              {r.branches.length > 1 && (
                <>
                  <Typography variant="h6" sx={{ mb: 1 }}>
                    Şubelere göre
                  </Typography>
                  <CellTable label="Şubelere göre" head="Şube" sales={r.salesVisible}>
                    {r.branches.map((b) => (
                      <CellRow key={b.id} name={branchName.get(b.id)} c={b} sales={r.salesVisible} />
                    ))}
                  </CellTable>
                </>
              )}
              {r.people.length > 0 && (
                <>
                  <Typography variant="h6" sx={{ mb: 1 }}>
                    Kişilere göre
                  </Typography>
                  <TableContainer component={Card} sx={{ mb: 2 }}>
                    <Table size="small" aria-label="Kişilere göre">
                      <TableHead>
                        <TableRow>
                          <TableCell>Kişi</TableCell>
                          <TableCell>Şube</TableCell>
                          <TableCell align="right">Çalışılan</TableCell>
                          <TableCell align="right">Personel maliyeti</TableCell>
                          <TableCell align="right">Planlanan maliyet</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {r.people.map((p) => (
                          <TableRow key={p.membershipId}>
                            <TableCell>{p.personName}</TableCell>
                            <TableCell>{p.branchIds.map((id) => branchName.get(id)).filter(Boolean).join(', ')}</TableCell>
                            <TableCell align="right">{fmtDuration(p.minutes)}</TableCell>
                            <TableCell align="right">{fmtMoney(p.cost)}</TableCell>
                            <TableCell align="right">{p.plannedMinutes ? fmtMoney(p.plannedCost) : '–'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </>
              )}
            </>
          )}
          <Typography variant="caption" color="text.secondary" component="p">
            Maliyet giriş-çıkış kayıtlarından ve o gün geçerli ücretten hesaplanır; aylık ücret saate bölünür. Gece yarısını geçen mesai iki güne bölünür.
            {r.salesVisible && ' Oran yalnızca cirosunu görebildiğiniz şubelerden hesaplanır.'}
            {r.hiddenPeople > 0 && ` Şube toplamlarında ücretini göremediğiniz ${r.hiddenPeople} kişinin maliyeti de var; onlar kişi listesinde yok.`}
          </Typography>
        </>
      )}
    </>
  );
}

export function missingText(names: string[]): string {
  const n = names.length;
  return `${n} kişinin ücreti girilmemiş (${names.slice(0, 3).join(', ')}${n > 3 ? ' ve diğerleri' : ''}); onların çalıştığı saatler maliyete katılmadı.`;
}
