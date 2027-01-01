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
import { FilterRow, KEEP_VISIBLE, StatTile, StatusBadge } from '../../../components/ui';
import { EBELGE_PATHS } from '../../../lib/ebelge';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { ACCOUNTING_BADGE, DUE_BADGE, type Invoice, INVOICE_STATUS_BADGE, type InvoiceKind, KIND_OPTIONS, type MissingInvoice, RETURN_BADGE, useInvoices, useInvoiceSummary } from '../../../lib/ledger';
import { DayField, ExportButtons, FinanceBranchSelect } from './common';
import { InvoiceDetailDialog } from './InvoiceDetailDialog';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { MissingInvoices } from './MissingInvoices';
import { NUM, PartySelect, TagChips, TagFilter, useLedgerBranches } from './ledgerCommon';
import { invoiceListCopy, kindFromParam } from './listViews';
import { t as translate, tx } from '../../../i18n';

const STATUS_TABS = [
  { value: '', label: tx('Hepsi') },
  { value: 'DRAFT', label: tx('Taslak') },
  { value: 'PENDING', label: tx('Onay bekleyen') },
  { value: 'APPROVED', label: tx('Onaylı') },
  { value: 'REJECTED', label: tx('Reddedilen') },
  { value: 'CANCELLED', label: tx('İptal|durum') },
];
const DUE_OPTIONS = [
  { value: '', label: tx('Bütün vadeler') },
  { value: 'OVERDUE', label: tx('Vadesi geçenler') },
  { value: 'SOON', label: tx('Vadesi yaklaşanlar') },
  { value: 'OPEN', label: tx('Açık olanlar') },
  { value: 'PAID', label: tx('Kapananlar|fatura') },
];

/** İade ve muhasebe işareti: yalnız kişinin bir şey yapması ya da bilmesi gerekenler. */
function Marks({ i }: { i: Invoice }) {
  const back = i.returnState && RETURN_BADGE[i.returnState];
  const acc = i.accounting?.state;
  return (
    <>
      {back && <StatusBadge status="info" label={translate(back)} />}
      {(acc === 'CHANGED' || acc === 'REMOVED') && <StatusBadge status={ACCOUNTING_BADGE[acc].status} label={translate(ACCOUNTING_BADGE[acc].label)} />}
    </>
  );
}

/** Vade hücresi: tarih ve duruma göre rozet. */
function DueCell({ i }: { i: Invoice }) {
  if (!i.dueDate) return <>–</>;
  if (i.dueState === 'NONE') return <>{fmtDate(i.dueDate)}</>;
  const note = i.daysLeft === null ? '' : i.daysLeft < 0 ? translate('{n} gün geçti', { n: -i.daysLeft }) : i.daysLeft === 0 ? translate('bugün') : translate('{n} gün kaldı', { n: i.daysLeft });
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
  const [accounting, setAccounting] = useState('');
  const [q, setQ] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [creating, setCreating] = useState<InvoiceKind | null>(null);
  // Girilmemiş fatura uyarısından açılan form tedarikçisi ve şubesiyle gelir.
  const [entering, setEntering] = useState<MissingInvoice | null>(null);
  const rangeError = range.from && range.to && range.from > range.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  const filter = { from: range.from, to: range.to, branchId: scope.branchId, kind, status, partyId: partyId ?? '', tagId, q: q.trim(), due, accounting };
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
                {translate('Tam sayfa alış faturası')}
              </Button>
              <Button variant="outlined" onClick={() => setCreating('PAYMENT')}>
                {translate('Ödeme ekle')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(kind || 'PURCHASE')}>
                {kind === 'SALES' ? translate('Satış faturası ekle') : kind === 'PURCHASE' ? translate('Alış faturası ekle') : translate('Belge ekle')}
              </Button>
            </Stack>
          )
        }
      />

      {s && (
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="h-fatura-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Tedarikçilere borç')} value={fmtMoney(s.payable)} note={s.overduePayable.count ? translate('{count} faturanın vadesi geçti: {tutar}', { count: s.overduePayable.count, tutar: fmtMoney(s.overduePayable.amount) }) : translate('Vadesi geçen yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Müşterilerden alacak')} value={fmtMoney(s.receivable)} note={s.overdueReceivable.count ? translate('{count} faturanın vadesi geçti: {tutar}', { count: s.overdueReceivable.count, tutar: fmtMoney(s.overdueReceivable.amount) }) : translate('Vadesi geçen yok')} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('{dueSoonDays} gün içinde ödenecek', { dueSoonDays: s.dueSoonDays })} value={fmtMoney(s.soonPayable.amount)} note={translate('{n} fatura', { n: s.soonPayable.count })} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Onayınızı bekleyen')} value={String(s.awaitingApproval)} note={s.awaitingApproval ? translate('Onay bekleyen sekmesinde') : translate('Bekleyen belge yok')} />
          </Grid>
        </Grid>
      )}
      {s && (s.overduePayable.count > 0 || s.overdueReceivable.count > 0) && due !== 'OVERDUE' && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => setDue('OVERDUE')}>
              {translate('Göster')}
            </Button>
          }
        >
          {translate('Vadesi geçen {n} fatura var.', { n: s.overduePayable.count + s.overdueReceivable.count })}
        </Alert>
      )}

      <MissingInvoices branchId={scope.branchId} onEnter={setEntering} />

      <Tabs value={status} onChange={(_, v: string) => setStatus(v)} variant="scrollable" sx={{ mb: 2 }} aria-label={translate('Belge durumu')}>
        {STATUS_TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.value === 'PENDING' && s?.counts.pending ? `${translate(t.label)} (${s.counts.pending})` : t.value === 'DRAFT' && s?.counts.draft ? `${translate(t.label)} (${s.counts.draft})` : translate(t.label)} />
        ))}
      </Tabs>

      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')}>
        <FinanceBranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <TextField select size="small" label={translate('Belge türü')} value={kind} onChange={(e) => setKind(e.target.value as InvoiceKind | '')} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Bütün türler')}</MenuItem>
          {KIND_OPTIONS.map((k) => (
            <MenuItem key={k.key} value={k.key}>
              {translate(k.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Vade')} value={due} onChange={(e) => setDue(e.target.value)} sx={{ minWidth: 170 }}>
          {DUE_OPTIONS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {translate(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <DayField label={translate('Başlangıç')} value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label={translate('Bitiş')} value={range.to} onChange={(to) => setRange({ ...range, to })} />
        <PartySelect businessId={scope.businessId} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label={translate('Cari')} sx={{ width: 220 }} />
        <TagFilter businessId={scope.businessId} value={tagId} onChange={setTagId} />
        {(data?.accountingExport || accounting) && (
          <TextField select size="small" label={translate('Muhasebeye geçiş')} value={accounting} onChange={(e) => setAccounting(e.target.value)} sx={{ minWidth: 190 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            <MenuItem value="NONE">{translate('Muhasebeye geçmedi')}</MenuItem>
            <MenuItem value="EXPORTED">{translate('Muhasebeye geçti')}</MenuItem>
            <MenuItem value="CHANGED">{translate('Sonradan değişti')}</MenuItem>
          </TextField>
        )}
        <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={translate('Belge no, cari ya da açıklama')} value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
      </FilterRow>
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
              {translate('{n} belge', { n: data.totals.count })}
              {data.totals.byKind.length > 0 ? ` · ${data.totals.byKind.map((k) => `${k.label}: ${fmtMoney(k.amount)}`).join(' · ')}` : ''}
              {data.truncated ? translate(' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.') : ''}
            </Typography>
            <ExportButtons path={`/finance/invoices/export${financeQs(filter)}`} name="faturalar" disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={status === 'PENDING' ? translate('Onay bekleyen belge yok') : translate('Bu süzgeçlere uyan belge yok')}
              text={data.canCreate && !status ? translate('İlk faturayı ekleyin. Taslak olarak kaydedilen belge onaylanana kadar hiçbir bakiyeyi değiştirmez.') : undefined}
              action={
                data.canCreate &&
                !status && (
                  <Button variant="contained" onClick={() => setCreating('PURCHASE')}>
                    {translate('Belge ekle')}
                  </Button>
                )
              }
            />
          ) : (
            <ResponsiveTable
              label={translate('Faturalar')}
              rows={data.items}
              rowKey={(i) => i.id}
              card={(i) => ({
                label: `${i.kindLabel} ${i.documentNo}`,
                title: i.partyName || i.kindLabel,
                subtitle: (
                  <>
                    {i.kindLabel} · {i.documentNo} · {fmtDate(i.documentDate)}
                    {i.documentCount ? translate(' · {n} dosya', { n: i.documentCount }) : ''}
                  </>
                ),
                amount: fmtMoney(i.grandTotal),
                amountLabel: 'Toplam',
                badge: (
                  <>
                    <StatusBadge status={INVOICE_STATUS_BADGE[i.status]} label={i.statusLabel} />
                    <Marks i={i} />
                    <TagChips tags={i.tags} />
                  </>
                ),
                fields: [
                  { label: translate('Açık'), value: i.open !== null ? fmtMoney(i.open) : '–' },
                  { label: translate('Vade'), value: <DueCell i={i} /> },
                  { label: translate('Şube'), value: i.branchName },
                ],
                actions: (
                  <Button size="small" onClick={() => open(i.id)} aria-label={translate('{kindLabel} {documentNo} belgesini aç', { kindLabel: i.kindLabel, documentNo: i.documentNo })}>
                    {translate('Aç')}
                  </Button>
                ),
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label={translate('Faturalar')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Tarih')}</TableCell>
                      <TableCell>{translate('Belge')}</TableCell>
                      <TableCell>{translate('Cari')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Şube')}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Vade')}</TableCell>
                      <TableCell align="right">{translate('Toplam')}</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {translate('Açık')}
                      </TableCell>
                      <TableCell>{translate('Durum')}</TableCell>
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
                            {i.documentCount ? translate(' · {n} dosya', { n: i.documentCount }) : ''}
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
                          <Marks i={i} />
                        </TableCell>
                        <TableCell align="right">
                          <Button size="small" onClick={() => open(i.id)} aria-label={translate('{kindLabel} {documentNo} belgesini aç', { kindLabel: i.kindLabel, documentNo: i.documentNo })}>
                            {translate('Aç')}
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
      {entering && <InvoiceFormDialog invoice={null} branches={scope.branches} initial={{ kind: 'PURCHASE', branchId: entering.branchId, partyId: entering.partyId, partyName: entering.name }} onClose={() => setEntering(null)} onSaved={(saved) => open(saved.id)} />}
    </>
  );
}
