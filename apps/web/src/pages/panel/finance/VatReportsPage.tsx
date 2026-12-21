/**
 * KDV raporları: tedarikçi (indirilecek KDV) ve müşteri (hesaplanan KDV)
 * raporu, dönem ve oran bazında; ürün KDV gruplarının tanım ekranı.
 * Raporlar yalnızca onaylı faturaları sayar; iadeler düşülür.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { LEDGER_INVALIDATE, useVatGroups, useVatReport, type VatGroup, type VatTotals } from '../../../lib/ledger';
import { can } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { ExportButtons, FilterBar, useRange } from './common';
import { BusinessSelect, NUM, useLedgerBranches } from './ledgerCommon';
import { VatLockTab } from './VatLockTab';

const TABS = [
  { value: 'tedarikci', label: 'Tedarikçi KDV raporu' },
  { value: 'musteri', label: 'Müşteri KDV raporu' },
  { value: 'gruplar', label: 'Ürün KDV grupları' },
  { value: 'beyanname', label: 'Beyanname kilidi' },
];
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const rateOf = (t: VatTotals, rate: number) => t.byRate.find((b) => b.rate === rate);

function Report({ side }: { side: 'SUPPLIER' | 'CUSTOMER' }) {
  const scope = useLedgerBranches();
  const { range, setRange, error: rangeError } = useRange();
  const filter = { side, from: range.from, to: range.to, branchId: scope.branchId };
  const report = useVatReport(filter, !rangeError);
  const r = report.data;
  return (
    <>
      <FilterBar branches={scope.branches.filter((b) => b.canView)} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange} />
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {report.isPending && !rangeError && <Loading />}
      <ErrorAlert error={report.error} />
      {r && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label="Matrah" value={fmtMoney(r.totals.base)} note={`${r.totals.invoiceCount} fatura${r.totals.returnCount ? `, ${r.totals.returnCount} iade` : ''}`} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={side === 'SUPPLIER' ? 'İndirilecek KDV' : 'Hesaplanan KDV'} value={fmtMoney(r.totals.vat)} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label="KDV dahil toplam" value={fmtMoney(r.totals.total)} />
            </Grid>
          </Grid>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {r.from ? fmtDate(r.from) : 'Başlangıçtan'} – {r.to ? fmtDate(r.to) : 'bugüne'} · yalnızca onaylı faturalar, iadeler düşülmüş
              {r.truncated ? ' · Aralık çok geniş: ilk faturalar sayıldı, aralığı daraltın.' : ''}
            </Typography>
            <ExportButtons path={`/finance/vat-report/export${financeQs(filter)}`} name={side === 'SUPPLIER' ? 'tedarikci-kdv' : 'musteri-kdv'} disabled={r.rows.length === 0} />
          </Stack>
          {r.rows.length === 0 ? (
            <EmptyState title="Bu dönemde onaylı fatura yok" text="Dönemi değiştirin ya da onay bekleyen faturaları onaylayın." />
          ) : (
            <>
              <ResponsiveTable
                label={side === 'SUPPLIER' ? 'Tedarikçi KDV raporu' : 'Müşteri KDV raporu'}
                rows={r.rows}
                rowKey={(row) => row.partyId}
                card={(row) => ({
                  label: row.partyName,
                  title: row.partyName,
                  subtitle: [row.taxId ? `VKN ${row.taxId}` : null, `${row.invoiceCount} fatura${row.returnCount ? ` (+${row.returnCount} iade)` : ''}`].filter(Boolean).join(' · '),
                  amount: fmtMoney(row.vat),
                  amountLabel: 'KDV',
                  fields: [
                    { label: 'Matrah', value: fmtMoney(row.base) },
                    ...r.rates.filter((rate) => rateOf(row, rate)).map((rate) => ({ label: `KDV %${rate}`, value: fmtMoney(rateOf(row, rate)!.vat) })),
                  ],
                })}
                footer={
                  <Typography variant="body2" sx={{ mt: 1, mb: 2, fontWeight: 700, ...NUM }}>
                    Toplam: {r.totals.invoiceCount} fatura · matrah {fmtMoney(r.totals.base)} · KDV {fmtMoney(r.totals.vat)}
                  </Typography>
                }
              >
              <TableContainer component={Card} sx={{ mb: 2 }}>
                <Table size="small" aria-label={side === 'SUPPLIER' ? 'Tedarikçi KDV raporu' : 'Müşteri KDV raporu'}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{side === 'SUPPLIER' ? 'Tedarikçi' : 'Müşteri'}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Vergi no</TableCell>
                      <TableCell align="right">Fatura</TableCell>
                      {r.rates.map((rate) => (
                        <TableCell key={rate} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                          KDV %{rate}
                        </TableCell>
                      ))}
                      <TableCell align="right">Matrah</TableCell>
                      <TableCell align="right">KDV</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {r.rows.map((row) => (
                      <TableRow key={row.partyId} hover>
                        <TableCell>{row.partyName}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{row.taxId ?? '–'}</TableCell>
                        <TableCell align="right">
                          {row.invoiceCount}
                          {row.returnCount ? ` (+${row.returnCount} iade)` : ''}
                        </TableCell>
                        {r.rates.map((rate) => (
                          <TableCell key={rate} align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                            {rateOf(row, rate) ? fmtMoney(rateOf(row, rate)!.vat) : '–'}
                          </TableCell>
                        ))}
                        <TableCell align="right" sx={NUM}>
                          {fmtMoney(row.base)}
                        </TableCell>
                        <TableCell align="right" sx={NUM}>
                          {fmtMoney(row.vat)}
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Toplam</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }} />
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        {r.totals.invoiceCount}
                      </TableCell>
                      {r.rates.map((rate) => (
                        <TableCell key={rate} align="right" sx={{ ...NUM, fontWeight: 700, display: { xs: 'none', sm: 'table-cell' } }}>
                          {fmtMoney(rateOf(r.totals, rate)?.vat ?? 0)}
                        </TableCell>
                      ))}
                      <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>
                        {fmtMoney(r.totals.base)}
                      </TableCell>
                      <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>
                        {fmtMoney(r.totals.vat)}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
              </ResponsiveTable>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, md: 6 }}>
                  <TableContainer component={Card}>
                    <Table size="small" aria-label="Orana göre KDV">
                      <TableHead>
                        <TableRow>
                          <TableCell>Oran</TableCell>
                          <TableCell align="right">Matrah</TableCell>
                          <TableCell align="right">KDV</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {r.totals.byRate.map((b) => (
                          <TableRow key={b.rate}>
                            <TableCell>%{b.rate}</TableCell>
                            <TableCell align="right" sx={NUM}>
                              {fmtMoney(b.base)}
                            </TableCell>
                            <TableCell align="right" sx={NUM}>
                              {fmtMoney(b.vat)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Grid>
                <Grid size={{ xs: 12, md: 6 }}>
                  <TableContainer component={Card}>
                    <Table size="small" aria-label="Aya göre KDV">
                      <TableHead>
                        <TableRow>
                          <TableCell>Ay</TableCell>
                          <TableCell align="right">Matrah</TableCell>
                          <TableCell align="right">KDV</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {r.byMonth.map((m) => (
                          <TableRow key={m.month}>
                            <TableCell>{monthLabel(m.month)}</TableCell>
                            <TableCell align="right" sx={NUM}>
                              {fmtMoney(m.base)}
                            </TableCell>
                            <TableCell align="right" sx={NUM}>
                              {fmtMoney(m.vat)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Grid>
              </Grid>
            </>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            Bu rapor yönetim amaçlıdır; resmi KDV beyannamesinin yerini tutmaz.
          </Typography>
        </>
      )}
    </>
  );
}

function GroupDialog({ group, businessId, onClose }: { group: VatGroup | null; businessId: string; onClose(): void }) {
  const [name, setName] = useState(group?.name ?? '');
  const [rate, setRate] = useState(group ? String(group.rate) : '20');
  const [sortOrder, setSortOrder] = useState(group ? String(group.sortOrder) : '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (group ? api.patch(`/finance/vat-groups/${group.id}`, body) : api.post('/finance/vat-groups', { businessId, ...body })),
    LEDGER_INVALIDATE,
  );
  const submit = () => {
    const r = Number(rate);
    const order = sortOrder.trim() ? Number(sortOrder) : undefined;
    if (!name.trim()) return setError('Grup adını yazın.');
    if (!/^\d{1,3}$/.test(rate.trim()) || r > 100) return setError('Oran 0 ile 100 arasında tam sayı olmalı.');
    if (order !== undefined && (!Number.isInteger(order) || order < 0 || order > 1000)) return setError('Sıra 0 ile 1000 arasında olmalı.');
    setError(null);
    save.mutate({ name: name.trim(), rate: r, ...(order !== undefined ? { sortOrder: order } : {}) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{group ? 'KDV grubunu düzenle' : 'KDV grubu ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Grup adı" value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          <Stack direction="row" spacing={2}>
            <TextField size="small" label="KDV oranı (%)" value={rate} onChange={(e) => setRate(e.target.value)} required fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
            <TextField size="small" label="Sıra" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
          </Stack>
          {group && group.usage > 0 && <Alert severity="info">Oran değişikliği yalnızca bundan sonra girilen kalemleri etkiler; {group.usage} eski kalem kendi oranını korur.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Groups() {
  const scope = useLedgerBranches();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState<VatGroup | 'new' | null>(null);
  const [toggling, setToggling] = useState<VatGroup | null>(null);
  const groups = useVatGroups(scope.businessId, includeArchived);
  const toggle = useAccountMutation((api, g: VatGroup) => api.post(`/finance/vat-groups/${g.id}/${g.archived ? 'restore' : 'archive'}`, {}), LEDGER_INVALIDATE);
  const data = groups.data;
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <FormControlLabel control={<Checkbox checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />} label="Arşivdekileri de göster" />
        {data?.canManage && scope.businessId && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ ml: 'auto' }}>
            KDV grubu ekle
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Fatura kalemi girerken KDV oranı bu gruplardan seçilir. Örneğin "Alkollü içecek %20", "Temel gıda %1".
      </Typography>
      {(scope.scope.isPending || (groups.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? groups.error} />
      {data && (
        <ResponsiveTable
          label="Ürün KDV grupları"
          rows={data.items}
          rowKey={(g) => g.id}
          card={(g) => ({
            label: g.name,
            title: `${g.name}${g.archived ? ' (arşivli)' : ''}`,
            subtitle: `Sıra ${g.sortOrder} · ${g.usage} kalemde kullanılıyor`,
            amount: `%${g.rate}`,
            actions: g.canManage ? (
              <>
                {!g.archived && (
                  <Button size="small" onClick={() => setEditing(g)} aria-label={`${g.name} grubunu düzenle`}>
                    Düzenle
                  </Button>
                )}
                <Button size="small" color={g.archived ? 'primary' : 'error'} onClick={() => setToggling(g)} aria-label={`${g.name} grubunu ${g.archived ? 'arşivden geri al' : 'arşivle'}`}>
                  {g.archived ? 'Geri al' : 'Arşivle'}
                </Button>
              </>
            ) : undefined,
          })}
        >
        <TableContainer component={Card}>
          <Table size="small" aria-label="Ürün KDV grupları">
            <TableHead>
              <TableRow>
                <TableCell>Sıra</TableCell>
                <TableCell>Grup</TableCell>
                <TableCell align="right">Oran</TableCell>
                <TableCell align="right">Kullanan kalem</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((g) => (
                <TableRow key={g.id} hover sx={g.archived ? { opacity: 0.6 } : undefined}>
                  <TableCell>{g.sortOrder}</TableCell>
                  <TableCell>
                    {g.name}
                    {g.archived ? ' (arşivli)' : ''}
                  </TableCell>
                  <TableCell align="right">%{g.rate}</TableCell>
                  <TableCell align="right">{g.usage}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {g.canManage && !g.archived && (
                      <Button size="small" onClick={() => setEditing(g)} aria-label={`${g.name} grubunu düzenle`}>
                        Düzenle
                      </Button>
                    )}
                    {g.canManage && (
                      <Button size="small" color={g.archived ? 'primary' : 'error'} onClick={() => setToggling(g)} aria-label={`${g.name} grubunu ${g.archived ? 'arşivden geri al' : 'arşivle'}`}>
                        {g.archived ? 'Geri al' : 'Arşivle'}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        </ResponsiveTable>
      )}
      {editing && scope.businessId && <GroupDialog key={editing === 'new' ? 'new' : editing.id} group={editing === 'new' ? null : editing} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!toggling}
        title={toggling?.archived ? 'KDV grubu arşivden geri alınsın mı?' : 'KDV grubu arşivlensin mi?'}
        text={
          toggling
            ? toggling.archived
              ? `"${toggling.name}" yeniden fatura kalemlerinde seçilebilir.`
              : `"${toggling.name}" yeni kalemlerde seçilemez. Eski kalemler oranını korur; grubu istediğiniz zaman geri alabilirsiniz.`
            : ''
        }
        confirmLabel={toggling?.archived ? 'Geri al' : 'Arşivle'}
        danger={!toggling?.archived}
        busy={toggle.isPending}
        error={toggle.error}
        onConfirm={() => toggling && toggle.mutate(toggling, { onSuccess: () => setToggling(null) })}
        onClose={() => {
          toggle.reset();
          setToggling(null);
        }}
      />
    </>
  );
}

export function VatReportsPage() {
  const access = useAccess().data;
  const [params, setParams] = useSearchParams();
  const seesReports = can(access, 'FINANCE_VIEW');
  const tabs = seesReports ? TABS : TABS.filter((t) => t.value === 'gruplar');
  const tab = tabs.some((t) => t.value === params.get('sekme')) ? (params.get('sekme') as string) : tabs[0].value;
  return (
    <>
      <PageHeader title="KDV raporları" subtitle="Tedarikçi ve müşteri KDV raporları ile fatura kalemlerinde kullanılan ürün KDV grupları." />
      <Tabs data-tour="muh-kdv-sekmeler"
        value={tab}
        onChange={(_, v: string) => {
          const next = new URLSearchParams(params);
          next.set('sekme', v);
          setParams(next, { replace: true });
        }}
        variant="scrollable"
        sx={{ mb: 2 }}
        aria-label="KDV raporu bölümleri"
      >
        {tabs.map((t) => (
          <Tab key={t.value} value={t.value} label={t.label} />
        ))}
      </Tabs>
      {tab === 'tedarikci' && <Report key="s" side="SUPPLIER" />}
      {tab === 'musteri' && <Report key="c" side="CUSTOMER" />}
      {tab === 'gruplar' && <Groups />}
      {tab === 'beyanname' && <VatLockTab />}
    </>
  );
}
