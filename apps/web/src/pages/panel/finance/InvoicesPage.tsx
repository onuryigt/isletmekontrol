/**
 * Faturalar: gelir ve gider faturaları, irsaliyeler, ödemeler ve tahsilatlar.
 * Durum sekmeleri (onay bekleyenler ayrı), vade görünümleri, süzgeçler ve
 * dışa aktarma. Belgeye tıklayınca ayrıntı açılır; işlemler oradan yapılır.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Button, Card, Grid, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile, StatusBadge } from '../../../components/ui';
import { EBELGE_PATHS } from '../../../lib/ebelge';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { DUE_BADGE, type Invoice, INVOICE_STATUS_BADGE, type InvoiceKind, KIND_OPTIONS, useInvoices, useInvoiceSummary } from '../../../lib/ledger';
import { DayField, ExportButtons, FinanceBranchSelect } from './common';
import { InvoiceDetailDialog } from './InvoiceDetailDialog';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { NUM, PartySelect, TagChips, TagFilter, useLedgerBranches } from './ledgerCommon';
import { invoiceListCopy, kindFromParam } from './listViews';

const STATUS_TABS = [
  { value: '', label: 'Hepsi' },
  { value: 'DRAFT', label: 'Taslak' },
  { value: 'PENDING', label: 'Onay bekleyen' },
  { value: 'APPROVED', label: 'Onaylı' },
  { value: 'REJECTED', label: 'Reddedilen' },
  { value: 'CANCELLED', label: 'İptal' },
];
const DUE_OPTIONS = [
  { value: '', label: 'Bütün vadeler' },
  { value: 'OVERDUE', label: 'Vadesi geçenler' },
  { value: 'SOON', label: 'Vadesi yaklaşanlar' },
  { value: 'OPEN', label: 'Açık olanlar' },
  { value: 'PAID', label: 'Kapananlar' },
];

/** Vade hücresi: tarih ve duruma göre rozet. */
function DueCell({ i }: { i: Invoice }) {
  if (!i.dueDate) return <>–</>;
  if (i.dueState === 'NONE') return <>{fmtDate(i.dueDate)}</>;
  const note = i.daysLeft === null ? '' : i.daysLeft < 0 ? `${-i.daysLeft} gün geçti` : i.daysLeft === 0 ? 'bugün' : `${i.daysLeft} gün kaldı`;
  return (
    <>
      {fmtDate(i.dueDate)}
      <Typography variant="caption" component="div">
        <StatusBadge status={DUE_BADGE[i.dueState]} label={note && i.dueState !== 'PAID' ? note : i.dueStateLabel} />
      </Typography>
    </>
  );
}

export function InvoicesPage() {
  const scope = useLedgerBranches();
  const [params, setParams] = useSearchParams();
  const openId = params.get('belge');
  const [status, setStatusState] = useState(() => (STATUS_TABS.some((t) => t.value === params.get('durum')) ? (params.get('durum') as string) : ''));
  const [due, setDue] = useState(() => (DUE_OPTIONS.some((t) => t.value === params.get('vade')) ? (params.get('vade') as string) : ''));
  // Tür, cari ve etiket bağlantıda tutulur: "Alış faturaları" gibi hazır görünümler
  // paylaşılabilir, sayfa yenilenince süzgeç kaybolmaz.
  const [kind, setKindState] = useState<InvoiceKind | ''>(() => kindFromParam(params.get('tur')));
  const [partyId, setPartyIdState] = useState<string | null>(() => params.get('cari'));
  const [tagId, setTagIdState] = useState(() => params.get('etiket') ?? '');
  const keep = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const setStatus = (v: string) => {
    setStatusState(v);
    keep('durum', v);
  };
  const setKind = (v: InvoiceKind | '') => {
    setKindState(v);
    keep('tur', v);
  };
  const setPartyId = (v: string | null) => {
    setPartyIdState(v);
    keep('cari', v);
  };
  const setTagId = (v: string) => {
    setTagIdState(v);
    keep('etiket', v);
  };
  const copy = invoiceListCopy(kind);
  const [q, setQ] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [creating, setCreating] = useState<InvoiceKind | null>(null);
  const rangeError = range.from && range.to && range.from > range.to ? 'Başlangıç günü bitişten sonra olamaz.' : null;
  const filter = { from: range.from, to: range.to, branchId: scope.branchId, kind, status, partyId: partyId ?? '', tagId, q: q.trim(), due };
  const list = useInvoices(filter, !rangeError);
  const summary = useInvoiceSummary({ branchId: scope.branchId });
  const data = list.data;
  const s = summary.data;
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('belge', id);
    else next.delete('belge');
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle}
        action={
          data?.canCreate && (
            <Stack direction="row" spacing={1} data-tour="h-fatura-islemler">
              <Button variant="outlined" component={RouterLink} to={EBELGE_PATHS.newInvoice('alis')}>
                Tam sayfa alış faturası
              </Button>
              <Button variant="outlined" onClick={() => setCreating('PAYMENT')}>
                Ödeme ekle
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(kind || 'PURCHASE')}>
                {kind === 'SALES' ? 'Satış faturası ekle' : kind === 'PURCHASE' ? 'Alış faturası ekle' : 'Belge ekle'}
              </Button>
            </Stack>
          )
        }
      />

      {s && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="h-fatura-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Tedarikçilere borç" value={fmtMoney(s.payable)} note={s.overduePayable.count ? `${s.overduePayable.count} faturanın vadesi geçti: ${fmtMoney(s.overduePayable.amount)}` : 'Vadesi geçen yok'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Müşterilerden alacak" value={fmtMoney(s.receivable)} note={s.overdueReceivable.count ? `${s.overdueReceivable.count} faturanın vadesi geçti: ${fmtMoney(s.overdueReceivable.amount)}` : 'Vadesi geçen yok'} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={`${s.dueSoonDays} gün içinde ödenecek`} value={fmtMoney(s.soonPayable.amount)} note={`${s.soonPayable.count} fatura`} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Onayınızı bekleyen" value={String(s.awaitingApproval)} note={s.awaitingApproval ? 'Onay bekleyen sekmesinde' : 'Bekleyen belge yok'} />
          </Grid>
        </Grid>
      )}
      {s && (s.overduePayable.count > 0 || s.overdueReceivable.count > 0) && due !== 'OVERDUE' && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => setDue('OVERDUE')}>
              Göster
            </Button>
          }
        >
          Vadesi geçen {s.overduePayable.count + s.overdueReceivable.count} fatura var.
        </Alert>
      )}

      <Tabs value={status} onChange={(_, v: string) => setStatus(v)} variant="scrollable" sx={{ mb: 2 }} aria-label="Belge durumu">
        {STATUS_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.value === 'PENDING' && s?.counts.pending ? `${t.label} (${s.counts.pending})` : t.value === 'DRAFT' && s?.counts.draft ? `${t.label} (${s.counts.draft})` : t.label} />
        ))}
      </Tabs>

      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler">
        <FinanceBranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <TextField select size="small" label="Belge türü" value={kind} onChange={(e) => setKind(e.target.value as InvoiceKind | '')} sx={{ minWidth: 160 }}>
          <MenuItem value="">Bütün türler</MenuItem>
          {KIND_OPTIONS.map((k) => (
            <MenuItem key={k.key} value={k.key}>
              {k.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Vade" value={due} onChange={(e) => setDue(e.target.value)} sx={{ minWidth: 170 }}>
          {DUE_OPTIONS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <DayField label="Başlangıç" value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label="Bitiş" value={range.to} onChange={(to) => setRange({ ...range, to })} />
        <PartySelect businessId={scope.businessId} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label="Cari" sx={{ width: 220 }} />
        <TagFilter businessId={scope.businessId} value={tagId} onChange={setTagId} />
        <TextField size="small" label="Ara" placeholder="Belge no, cari ya da açıklama" value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
      </Stack>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {(scope.scope.isPending || list.isPending) && !rangeError && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} />

      {data && (
        <>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }} data-tour="h-fatura-toplam">
            <Typography variant="body2" color="text.secondary">
              {data.totals.count} belge
              {data.totals.byKind.length > 0 ? ` · ${data.totals.byKind.map((k) => `${k.label}: ${fmtMoney(k.amount)}`).join(' · ')}` : ''}
              {data.truncated ? ' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.' : ''}
            </Typography>
            <ExportButtons path={`/finance/invoices/export${financeQs(filter)}`} name="faturalar" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={status === 'PENDING' ? 'Onay bekleyen belge yok' : 'Bu süzgeçlere uyan belge yok'}
              text={data.canCreate && !status ? 'İlk faturayı ekleyin. Taslak olarak kaydedilen belge onaylanana kadar hiçbir bakiyeyi değiştirmez.' : undefined}
              action={
                data.canCreate &&
                !status && (
                  <Button variant="contained" onClick={() => setCreating('PURCHASE')}>
                    Belge ekle
                  </Button>
                )
              }
            />
          ) : (
            <ResponsiveTable
              label="Faturalar"
              rows={data.items}
              rowKey={(i) => i.id}
              card={(i) => ({
                label: `${i.kindLabel} ${i.documentNo}`,
                title: i.partyName || i.kindLabel,
                subtitle: (
                  <>
                    {i.kindLabel} · {i.documentNo} · {fmtDate(i.documentDate)}
                    {i.documentCount ? ` · ${i.documentCount} dosya` : ''}
                  </>
                ),
                amount: fmtMoney(i.grandTotal),
                amountLabel: 'Toplam',
                badge: (
                  <>
                    <StatusBadge status={INVOICE_STATUS_BADGE[i.status]} label={i.statusLabel} />
                    <TagChips tags={i.tags} />
                  </>
                ),
                fields: [
                  { label: 'Açık', value: i.open !== null ? fmtMoney(i.open) : '–' },
                  { label: 'Vade', value: <DueCell i={i} /> },
                  { label: 'Şube', value: i.branchName },
                ],
                actions: (
                  <Button size="small" onClick={() => open(i.id)} aria-label={`${i.kindLabel} ${i.documentNo} belgesini aç`}>
                    Aç
                  </Button>
                ),
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label="Faturalar">
                  <TableHead>
                    <TableRow>
                      <TableCell>Tarih</TableCell>
                      <TableCell>Belge</TableCell>
                      <TableCell>Cari</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Şube</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Vade</TableCell>
                      <TableCell align="right">Toplam</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        Açık
                      </TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.items.map((i) => (
                      <TableRow key={i.id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(i.documentDate)}</TableCell>
                        <TableCell>
                          {i.kindLabel}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {i.documentNo}
                            {i.documentCount ? ` · ${i.documentCount} dosya` : ''}
                          </Typography>
                          <TagChips tags={i.tags} />
                        </TableCell>
                        <TableCell>{i.partyName}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{i.branchName}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                          <DueCell i={i} />
                        </TableCell>
                        <TableCell align="right" sx={NUM}>
                          {fmtMoney(i.grandTotal)}
                        </TableCell>
                        <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                          {i.open !== null ? fmtMoney(i.open) : '–'}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={INVOICE_STATUS_BADGE[i.status]} label={i.statusLabel} />
                        </TableCell>
                        <TableCell align="right">
                          <Button size="small" onClick={() => open(i.id)} aria-label={`${i.kindLabel} ${i.documentNo} belgesini aç`}>
                            Aç
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
        </>
      )}

      {openId && <InvoiceDetailDialog key={openId} id={openId} branches={scope.branches} onClose={() => open(null)} />}
      {creating && <InvoiceFormDialog invoice={null} branches={scope.branches} initial={{ kind: creating, branchId: scope.branchId }} onClose={() => setCreating(null)} onSaved={(saved) => open(saved.id)} />}
    </>
  );
}
