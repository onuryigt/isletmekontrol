/**
 * KDV raporları: tedarikçi (indirilecek KDV) ve müşteri (hesaplanan KDV)
 * raporu, dönem ve oran bazında; ürün KDV gruplarının tanım ekranı.
 * Raporlar yalnızca onaylı faturaları sayar; iadeler düşülür.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { LEDGER_INVALIDATE, useVatGroups, useVatReport, type VatGroup, type VatTotals } from '../../../lib/ledger';
import { can } from '../../../lib/permissions';
import { copyName } from '../../../lib/posOptionPages';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { ExportButtons, FilterBar, useRange } from './common';
import { BusinessSelect, NUM, useLedgerBranches } from './ledgerCommon';
import { VatLockTab } from './VatLockTab';
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { value: 'tedarikci', label: tx('Tedarikçi KDV raporu') },
  { value: 'musteri', label: tx('Müşteri KDV raporu') },
  { value: 'gruplar', label: tx('Ürün KDV grupları') },
  { value: 'beyanname', label: tx('Beyanname kilidi') },
];
const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];
const monthLabel = (m: string) => `${translate(MONTHS[Number(m.slice(5, 7)) - 1])} ${m.slice(0, 4)}`;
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
              <StatTile label={translate('Matrah')} value={fmtMoney(r.totals.base)} note={`${translate('{n} fatura', { n: r.totals.invoiceCount })}${r.totals.returnCount ? `, ${translate('{n} iade', { n: r.totals.returnCount })}` : ''}`} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={side === 'SUPPLIER' ? translate('İndirilecek KDV') : translate('Hesaplanan KDV')} value={fmtMoney(r.totals.vat)} note={r.totals.withheld ? translate('{tutar} tevkif edildi', { tutar: fmtMoney(r.totals.withheld) }) : undefined} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={translate('KDV dahil toplam')} value={fmtMoney(r.totals.total)} />
            </Grid>
          </Grid>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {r.from ? fmtDate(r.from) : translate('Başlangıçtan')} – {r.to ? fmtDate(r.to) : translate('bugüne')}{' '}{translate('· yalnızca onaylı faturalar, iadeler düşülmüş')}
              {r.truncated ? translate(' · Aralık çok geniş: ilk faturalar sayıldı, aralığı daraltın.') : ''}
            </Typography>
            <ExportButtons path={`/finance/vat-report/export${financeQs(filter)}`} name={side === 'SUPPLIER' ? 'tedarikci-kdv' : 'musteri-kdv'} disabled={r.rows.length === 0} />
          </Stack>
          {r.rows.length === 0 ? (
            <EmptyState title={translate('Bu dönemde onaylı fatura yok')} text={translate('Dönemi değiştirin ya da onay bekleyen faturaları onaylayın.')} />
          ) : (
            <>
              <ResponsiveTable
                label={side === 'SUPPLIER' ? translate('Tedarikçi KDV raporu') : translate('Müşteri KDV raporu')}
                rows={r.rows}
                rowKey={(row) => row.partyId}
                card={(row) => ({
                  label: row.partyName,
                  title: row.partyName,
                  subtitle: [row.taxId ? translate('VKN {no}', { no: row.taxId }) : null, `${translate('{n} fatura', { n: row.invoiceCount })}${row.returnCount ? ` (+${translate('{n} iade', { n: row.returnCount })})` : ''}`].filter(Boolean).join(' · '),
                  amount: fmtMoney(row.vat),
                  amountLabel: translate('KDV'),
                  fields: [
                    { label: translate('Matrah'), value: fmtMoney(row.base) },
                    !!row.withheld && { label: translate('Tevkif edilen KDV'), value: fmtMoney(row.withheld) },
                    ...r.rates.filter((rate) => rateOf(row, rate)).map((rate) => ({ label: translate('KDV %{rate}', { rate }), value: fmtMoney(rateOf(row, rate)!.vat) })),
                  ],
                })}
                footer={
                  <Typography variant="body2" sx={{ mt: 1, mb: 2, fontWeight: 700, ...NUM, whiteSpace: 'normal' }}>
                    {translate('Toplam: {n} fatura · matrah {matrah} · KDV {kdv}', { n: r.totals.invoiceCount, matrah: fmtMoney(r.totals.base), kdv: fmtMoney(r.totals.vat) })}
                  </Typography>
                }
              >
              <StackedTable component={Card} sx={{ mb: 2 }}>
                <Table size="small" aria-label={side === 'SUPPLIER' ? translate('Tedarikçi KDV raporu') : translate('Müşteri KDV raporu')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{side === 'SUPPLIER' ? translate('Tedarikçi') : translate('Müşteri')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Vergi no')}</TableCell>
                      <TableCell align="right">{translate('Fatura')}</TableCell>
                      {r.rates.map((rate) => (
                        <TableCell key={rate} align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                          {translate('KDV %{oran}', { oran: rate })}
                        </TableCell>
                      ))}
                      <TableCell align="right">{translate('Matrah')}</TableCell>
                      <TableCell align="right">{translate('KDV')}</TableCell>
                      {!!r.totals.withheld && <TableCell align="right">{translate('Tevkif edilen')}</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {r.rows.map((row) => (
                      <TableRow key={row.partyId} hover>
                        <TableCell>{row.partyName}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{row.taxId ?? '–'}</TableCell>
                        <TableCell align="right">
                          {row.invoiceCount}
                          {row.returnCount ? translate(' (+{n} iade)', { n: row.returnCount }) : ''}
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
                        {!!r.totals.withheld && <TableCell align="right" sx={NUM}>{fmtMoney(row.withheld ?? 0)}</TableCell>}
                      </TableRow>
                    ))}
                    <TableRow data-satir="toplam">
                      <TableCell sx={{ fontWeight: 700 }}>{translate('Toplam')}</TableCell>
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
                      {!!r.totals.withheld && <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>{fmtMoney(r.totals.withheld)}</TableCell>}
                    </TableRow>
                  </TableBody>
                </Table>
              </StackedTable>
              </ResponsiveTable>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, md: 6 }}>
                  <StackedTable component={Card}>
                    <Table size="small" aria-label={translate('Orana göre KDV')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{translate('Oran')}</TableCell>
                          <TableCell align="right">{translate('Matrah')}</TableCell>
                          <TableCell align="right">{translate('KDV')}</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {r.totals.byRate.map((b) => (
                          <TableRow key={b.rate}>
                            <TableCell>{fmtPct(b.rate, 2)}</TableCell>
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
                  </StackedTable>
                </Grid>
                <Grid size={{ xs: 12, md: 6 }}>
                  <StackedTable component={Card}>
                    <Table size="small" aria-label={translate('Aya göre KDV')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{translate('Ay')}</TableCell>
                          <TableCell align="right">{translate('Matrah')}</TableCell>
                          <TableCell align="right">{translate('KDV')}</TableCell>
                          {!!r.totals.withheld && <TableCell align="right">{translate('Tevkif edilen')}</TableCell>}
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
                            {!!r.totals.withheld && <TableCell align="right" sx={NUM}>{fmtMoney(m.withheld ?? 0)}</TableCell>}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </StackedTable>
                </Grid>
              </Grid>
            </>
          )}
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 2 }}>
            {translate('Bu rapor yönetim amaçlıdır; resmi KDV beyannamesinin yerini tutmaz.')}
          </Typography>
        </>
      )}
    </>
  );
}

/** `copyOf` verilirse oranı ondan alan yeni grup açılır; ad değiştirilebilir, sıra sona eklenir. */
function GroupDialog({ group, copyOf, businessId, onClose }: { group: VatGroup | null; copyOf?: VatGroup | null; businessId: string; onClose(): void }) {
  const [typed, setName] = useState<string | null>(group?.name ?? null);
  // Sunucu arşivdeki adı da dolu sayar: öneri bütün adlara bakar.
  const all = useVatGroups(copyOf ? businessId : '', true);
  const waiting = !!copyOf && typed === null && all.isFetching;
  const name = typed ?? (copyOf ? copyName(copyOf.name, all.data?.items.filter((g) => g.businessId === businessId).map((g) => g.name)) : '');
  const [rate, setRate] = useState(String((group ?? copyOf)?.rate ?? 20));
  const [sortOrder, setSortOrder] = useState(group ? String(group.sortOrder) : '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (group ? api.patch(`/finance/vat-groups/${group.id}`, body) : api.post('/finance/vat-groups', { businessId, ...body })),
    LEDGER_INVALIDATE,
  );
  const submit = () => {
    const r = Number(rate);
    const order = sortOrder.trim() ? Number(sortOrder) : undefined;
    if (!name.trim()) return setError(translate('Grup adını yazın.'));
    if (!/^\d{1,3}$/.test(rate.trim()) || r > 100) return setError(translate('Oran 0 ile 100 arasında tam sayı olmalı.'));
    if (order !== undefined && (!Number.isInteger(order) || order < 0 || order > 1000)) return setError(translate('Sıra 0 ile 1000 arasında olmalı.'));
    setError(null);
    save.mutate({ name: name.trim(), rate: r, ...(order !== undefined ? { sortOrder: order } : {}) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{group ? translate('KDV grubunu düzenle') : copyOf ? translate('KDV grubunu kopyala') : translate('KDV grubu ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Grup adı')} value={name} onChange={(e) => setName(e.target.value)} helperText={copyOf ? translate('Kopyalanan grup: {name}', { name: copyOf.name }) : undefined} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 60 } }} />
          <Stack direction="row" spacing={2}>
            <TextField size="small" label={translate('KDV oranı (%)')} value={rate} onChange={(e) => setRate(e.target.value)} required fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
            <TextField size="small" label={translate('Sıra')} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
          </Stack>
          {group && group.usage > 0 && <Alert severity="info">{translate('Oran değişikliği yalnızca bundan sonra girilen kalemleri etkiler; {n} eski kalem kendi oranını korur.', { n: group.usage })}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || waiting}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Groups() {
  const scope = useLedgerBranches();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState<VatGroup | 'new' | null>(null);
  const [copying, setCopying] = useState<VatGroup | null>(null);
  const [toggling, setToggling] = useState<VatGroup | null>(null);
  const groups = useVatGroups(scope.businessId, includeArchived);
  const toggle = useAccountMutation((api, g: VatGroup) => api.post(`/finance/vat-groups/${g.id}/${g.archived ? 'restore' : 'archive'}`, {}), LEDGER_INVALIDATE);
  const data = groups.data;
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <FormControlLabel control={<Checkbox checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />} label={translate('Arşivdekileri de göster')} />
        {data?.canManage && scope.businessId && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ ml: 'auto' }}>
            {translate('KDV grubu ekle')}
          </Button>
        )}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {translate('Fatura kalemi girerken KDV oranı bu gruplardan seçilir. Örneğin "Alkollü içecek %20", "Temel gıda %1".')}
      </Typography>
      {(scope.scope.isPending || (groups.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? groups.error} />
      {data && (
        <ResponsiveTable
          label={translate('Ürün KDV grupları')}
          rows={data.items}
          rowKey={(g) => g.id}
          card={(g) => ({
            label: g.name,
            title: `${g.name}${g.archived ? translate(' (arşivli)') : ''}`,
            subtitle: translate('Sıra {sortOrder} · {usage} kalemde kullanılıyor', { sortOrder: g.sortOrder, usage: g.usage }),
            amount: fmtPct(g.rate, 2),
            actions: g.canManage ? (
              <>
                {!g.archived && (
                  <Button size="small" onClick={() => setEditing(g)} aria-label={translate('{name} grubunu düzenle', { name: g.name })}>
                    {translate('Düzenle')}
                  </Button>
                )}
                {data.canManage && (
                  <Button size="small" onClick={() => setCopying(g)} aria-label={translate('{name} grubunu kopyala', { name: g.name })}>
                    {translate('Kopyala')}
                  </Button>
                )}
                <Button size="small" color={g.archived ? 'primary' : 'error'} onClick={() => setToggling(g)} aria-label={g.archived ? translate('{name} grubunu arşivden geri al', { name: g.name }) : translate('{name} grubunu arşivle', { name: g.name })}>
                  {g.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
                </Button>
              </>
            ) : undefined,
          })}
        >
        <StackedTable component={Card}>
          <Table size="small" aria-label={translate('Ürün KDV grupları')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Sıra')}</TableCell>
                <TableCell>{translate('Grup')}</TableCell>
                <TableCell align="right">{translate('Oran')}</TableCell>
                <TableCell align="right">{translate('Kullanan kalem')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {data.items.map((g) => (
                <TableRow key={g.id} hover sx={g.archived ? { opacity: 0.6 } : undefined}>
                  <TableCell>{g.sortOrder}</TableCell>
                  <TableCell>
                    {g.name}
                    {g.archived ? translate(' (arşivli)') : ''}
                  </TableCell>
                  <TableCell align="right">{fmtPct(g.rate, 2)}</TableCell>
                  <TableCell align="right">{g.usage}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {g.canManage && !g.archived && (
                      <Button size="small" onClick={() => setEditing(g)} aria-label={translate('{name} grubunu düzenle', { name: g.name })}>
                        {translate('Düzenle')}
                      </Button>
                    )}
                    {data.canManage && (
                      <Button size="small" onClick={() => setCopying(g)} aria-label={translate('{name} grubunu kopyala', { name: g.name })}>
                        {translate('Kopyala')}
                      </Button>
                    )}
                    {g.canManage && (
                      <Button size="small" color={g.archived ? 'primary' : 'error'} onClick={() => setToggling(g)} aria-label={g.archived ? translate('{name} grubunu arşivden geri al', { name: g.name }) : translate('{name} grubunu arşivle', { name: g.name })}>
                        {g.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </StackedTable>
        </ResponsiveTable>
      )}
      {editing && scope.businessId && <GroupDialog key={editing === 'new' ? 'new' : editing.id} group={editing === 'new' ? null : editing} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      {copying && scope.businessId && <GroupDialog key={`kopya-${copying.id}`} group={null} copyOf={copying} businessId={scope.businessId} onClose={() => setCopying(null)} />}
      <ConfirmDialog
        open={!!toggling}
        title={toggling?.archived ? translate('KDV grubu arşivden geri alınsın mı?') : translate('KDV grubu arşivlensin mi?')}
        text={
          toggling
            ? toggling.archived
              ? translate('"{name}" yeniden fatura kalemlerinde seçilebilir.', { name: toggling.name })
              : translate('"{name}" yeni kalemlerde seçilemez. Eski kalemler oranını korur; grubu istediğiniz zaman geri alabilirsiniz.', { name: toggling.name })
            : ''
        }
        confirmLabel={toggling?.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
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
      <PageHeader title={translate('KDV raporları')} subtitle={translate('Tedarikçi ve müşteri KDV raporları ile fatura kalemlerinde kullanılan ürün KDV grupları.')} />
      <Tabs data-tour="muh-kdv-sekmeler"
        value={tab}
        onChange={(_, v: string) => {
          const next = new URLSearchParams(params);
          next.set('sekme', v);
          setParams(next, { replace: true });
        }}
        variant="scrollable"
        sx={{ mb: 2 }}
        aria-label={translate('KDV raporu bölümleri')}
      >
        {tabs.map((t) => (
          <Tab key={t.value} value={t.value} label={translate(t.label)} />
        ))}
      </Tabs>
      {tab === 'tedarikci' && <Report key="s" side="SUPPLIER" />}
      {tab === 'musteri' && <Report key="c" side="CUSTOMER" />}
      {tab === 'gruplar' && <Groups />}
      {tab === 'beyanname' && <VatLockTab />}
    </>
  );
}
