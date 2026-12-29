/**
 * Cari sayfası: özet (iletişim, vergi bilgisi, bakiye), belgeler, ödemeler
 * ve tahsilatlar, cari ekstre (devreden bakiye, yürüyen bakiye, tarih
 * aralığı, dışa aktarma ve yazdırma).
 */
import { Alert, Box, Button, Card, FormControlLabel, Grid, Link, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { isOldServer, useAccountSheet } from '../../../lib/accountCollection';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { type Invoice, INVOICE_STATUS_BADGE, type InvoiceKind, isMoneyKind, LEDGER_INVALIDATE, type PartyDetail, type Statement, useInvoices, useParty, useStatement } from '../../../lib/ledger';
import { DayField, ExportButtons } from './common';
import { InvoiceDetailDialog } from './InvoiceDetailDialog';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { NUM, PrintButton, TagChips, useLedgerBranches } from './ledgerCommon';
import { PartyDialog } from './PartiesPage';
import { PartyLoyaltyTab } from '../loyalty/PartyLoyaltyTab';
import { PartyCollectTab } from './PartyCollectTab';
import { PartyDisputesTab } from './PartyDisputesTab';
import { PartyPlansTab } from './PartyPlansTab';
import { PartyProductsTab } from './PartyProductsTab';
import { PartyPromisesTab } from './PartyPromisesTab';
import { DueReminderSendsCard } from './VatLockTab';
import { useAccountMutation } from '../../../lib/queries';
import { CONTROLS_INVALIDATE } from '../../../lib/controls';
import { t as translate, tx } from '../../../i18n';

const TABS = [
  { value: 'ozet', label: tx('Özet') },
  { value: 'belgeler', label: tx('Belgeler') },
  { value: 'odemeler', label: tx('Ödemeler ve tahsilatlar') },
  { value: 'ekstre', label: tx('Cari ekstre') },
  { value: 'plan', label: tx('Ödeme planı') },
  { value: 'sozler', label: tx('Ödeme sözleri') },
  { value: 'itirazlar', label: tx('İtirazlar') },
];

const Info = ({ k, v }: { k: string; v: string | null }) => (
  <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.4 }}>
    <Typography variant="body2" color="text.secondary">
      {k}
    </Typography>
    <Typography variant="body2" sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>
      {v || '–'}
    </Typography>
  </Stack>
);

function Summary({ p }: { p: PartyDetail }) {
  return (
    <>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        {p.isSupplier && (
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Borcumuz')} value={fmtMoney(p.payable)} note={p.overduePayable ? translate('Vadesi geçen: {tutar}', { tutar: fmtMoney(p.overduePayable) }) : p.payable < 0 ? translate('Fazla ödeme var') : translate('Vadesi geçen yok')} />
          </Grid>
        )}
        {p.isCustomer && (
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={translate('Alacağımız')} value={fmtMoney(p.receivable)} note={p.overdueReceivable ? translate('Vadesi geçen: {tutar}', { tutar: fmtMoney(p.overdueReceivable) }) : translate('Vadesi geçen yok')} />
          </Grid>
        )}
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Onaylanmamış belgeler')} value={String(p.unapproved.count)} note={p.unapproved.count ? translate('{durum}: bakiyeye girmedi', { durum: fmtMoney(p.unapproved.amount) }) : translate('Bekleyen belge yok')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Son ödeme ya da tahsilat')} value={p.lastPayment ? fmtMoney(p.lastPayment.amount) : '–'} note={p.lastPayment ? `${p.lastPayment.kindLabel}, ${fmtDate(p.lastPayment.date)}` : translate('Kayıt yok')} />
        </Grid>
      </Grid>
      {p.partialScope && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Bakiye yalnızca yetki alanınızdaki şubelerin belgelerinden hesaplanır.')}
        </Alert>
      )}
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title={translate('İletişim')}>
            <Info k={translate('İlgili kişi')} v={p.contactName} />
            <Info k={translate('Telefon')} v={p.phone} />
            <Info k={translate('E-posta')} v={p.email} />
            <Info k={translate('Adres')} v={[p.address, p.city].filter(Boolean).join(', ') || null} />
            {p.note && <Info k={translate('Not')} v={p.note} />}
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title={translate('Vergi ve ödeme bilgileri')}>
            <Info k={translate('Vergi dairesi')} v={p.taxOffice} />
            <Info k={translate('VKN / TCKN')} v={p.taxId} />
            <Info k="IBAN" v={p.iban} />
            <Info k={translate('Vade')} v={p.paymentTermDays !== null ? translate('{n} gün', { n: p.paymentTermDays }) : null} />
            <Info k={translate('İşletme')} v={p.businessName} />
          </SectionCard>
        </Grid>
        {(p.posAccount || p.pos?.enabled || (p.pos?.entryCount ?? 0) > 0) && (
          <Grid size={{ xs: 12 }}>
            <SectionCard title={translate('Satış ekranı cari hesabı')} subtitle={translate('Satış ekranında cariye (veresiye) yazılan adisyonlar ve tahsilatlar. Hareketler Cari ekstre sekmesinde, fişe bağlı.')}>
              {p.pos ? (
                <>
                  <Info k={translate('POS bakiyesi')} v={`${fmtMoney(p.pos.balance)}${p.pos.balance < 0 ? translate(' (müşterinin borcu)') : ''}`} />
                  <Info k={translate('Limit')} v={p.allowNegative === false ? translate('Eksi bakiyeye izin yok') : p.creditLimit !== null && p.creditLimit !== undefined ? `${fmtMoney(p.creditLimit)}${p.pos.remainingLimit !== null ? ` · ${translate('kalan {tutar}', { tutar: fmtMoney(p.pos.remainingLimit) })}` : ''}` : translate('Limitsiz')} />
                  <Info k={translate('Vade')} v={p.pos.overdue ? translate('Vadesi geçen: {tutar}', { tutar: fmtMoney(p.pos.overdueAmount) }) : translate('Vadesi geçen yok')} />
                  <Info k={translate('Son hareket')} v={p.pos.lastEntryAt ? fmtDate(p.pos.lastEntryAt.slice(0, 10)) : null} />
                  {!p.pos.enabled && <Alert severity="info" sx={{ mt: 1 }}>{translate('Kartta POS cari hesabı kapalı: satış ekranında yeni veresiye yazılamaz.')}</Alert>}
                </>
              ) : (
                <Info k={translate('Durum')} v={translate('POS cari hesabı açık')} />
              )}
            </SectionCard>
          </Grid>
        )}
        {(p.recurringCosts.length > 0 || p.directExpenses.count > 0) && (
          <Grid size={{ xs: 12 }}>
            <SectionCard title={translate('Gider ve sabit maliyet bağlantıları')} subtitle={translate('Faturasız girilen giderler bilgi içindir; cari bakiyeyi değiştirmez.')}>
              {p.directExpenses.count > 0 && <Info k={translate('Faturasız gider kayıtları ({count})', { count: p.directExpenses.count })} v={fmtMoney(p.directExpenses.amount)} />}
              {p.recurringCosts.map((c) => (
                <Info key={c.id} k={translate('Sabit maliyet: {ad} ({sube})', { ad: c.name, sube: c.branchName })} v={fmtMoney(c.amount)} />
              ))}
            </SectionCard>
          </Grid>
        )}
      </Grid>
      {p.isCustomer && <PartyDueReminder p={p} />}
    </>
  );
}

function Documents({ partyId, money, onOpen }: { partyId: string; money: boolean; onOpen(id: string): void }) {
  const list = useInvoices({ partyId });
  const items = (list.data?.items ?? []).filter((i) => isMoneyKind(i.kind) === money);
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorAlert error={list.error} />;
  if (items.length === 0) return <EmptyState title={money ? translate('Ödeme ya da tahsilat yok') : translate('Belge yok')} text={translate('Bu cariye girilen belgeler burada listelenir.')} />;
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={money ? translate('Ödemeler ve tahsilatlar') : translate('Belgeler')}>
        <TableHead>
          <TableRow>
            <TableCell>{translate('Tarih')}</TableCell>
            <TableCell>{translate('Belge')}</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Şube')}</TableCell>
            {!money && <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Vade')}</TableCell>}
            <TableCell align="right">{translate('Tutar')}</TableCell>
            <TableCell align="right">{money ? translate('Boşta kalan') : translate('Açık')}</TableCell>
            <TableCell>{translate('Durum')}</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((i: Invoice) => (
            <TableRow key={i.id} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(i.documentDate)}</TableCell>
              <TableCell>
                {i.kindLabel}
                <Typography variant="caption" color="text.secondary" component="div">
                  {i.documentNo}
                </Typography>
                <TagChips tags={i.tags} />
              </TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{i.branchName}</TableCell>
              {!money && <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{i.dueDate ? `${fmtDate(i.dueDate)}${i.dueState === 'OVERDUE' ? translate(' (geçti)') : ''}` : '–'}</TableCell>}
              <TableCell align="right" sx={NUM}>
                {fmtMoney(i.grandTotal)}
              </TableCell>
              <TableCell align="right" sx={NUM}>
                {money ? (i.unallocated !== null ? fmtMoney(i.unallocated) : '–') : i.open !== null ? fmtMoney(i.open) : '–'}
              </TableCell>
              <TableCell>
                <StatusBadge status={INVOICE_STATUS_BADGE[i.status]} label={i.statusLabel} />
              </TableCell>
              <TableCell align="right">
                <Button size="small" onClick={() => onOpen(i.id)} aria-label={translate('{kindLabel} {documentNo} belgesini aç', { kindLabel: i.kindLabel, documentNo: i.documentNo })}>
                  {translate('Aç')}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

/** k4-muhasebe B13: bu cariye vade hatırlatması gitsin mi; gidenlerin geçmişi. */
function PartyDueReminder({ p }: { p: PartyDetail }) {
  const set = useAccountMutation((api, noDueReminder: boolean) => api.put(`/finance/parties/${p.id}/due-reminder`, { noDueReminder }), [...LEDGER_INVALIDATE, ...CONTROLS_INVALIDATE]);
  const off = set.isPending ? !!set.variables : !!p.noDueReminder;
  return (
    <Stack spacing={2} sx={{ mt: 2 }}>
      <SectionCard title={translate('Vade hatırlatması')} subtitle={translate('İşletme ayarında açıksa vadesi gelen taksit ve ödeme sözü için bu cariye e-posta ya da SMS gider.')}>
        <FormControlLabel
          control={<Switch checked={off} disabled={!p.canManage || set.isPending} onChange={(e) => set.mutate(e.target.checked)} />}
          label={translate('Bu cariye vade hatırlatması gönderme')}
        />
        <ErrorAlert error={set.error} />
      </SectionCard>
      <DueReminderSendsCard businessId={p.businessId} partyId={p.id} />
    </Stack>
  );
}

function StatementTab({ p, onOpen }: { p: PartyDetail; onOpen(id: string): void }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const [side, setSide] = useState<'PAYABLE' | 'RECEIVABLE'>(p.isSupplier ? 'PAYABLE' : 'RECEIVABLE');
  const rangeError = range.from && range.to && range.from > range.to ? translate('Başlangıç günü bitişten sonra olamaz.') : null;
  const filter = { from: range.from, to: range.to, side };
  const st = useStatement(p.id, filter, !rangeError);
  const s = st.data;
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2, displayPrint: 'none' }} role="group" aria-label={translate('Ekstre süzgeçleri')}>
        {p.isSupplier && p.isCustomer && (
          <TextField select size="small" label={translate('Hesap')} value={side} onChange={(e) => setSide(e.target.value as typeof side)} sx={{ minWidth: 220 }}>
            <MenuItem value="PAYABLE">{translate('Tedarikçi hesabı (borcumuz)')}</MenuItem>
            <MenuItem value="RECEIVABLE">{translate('Müşteri hesabı (alacağımız)')}</MenuItem>
          </TextField>
        )}
        <DayField label={translate('Başlangıç')} value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label={translate('Bitiş')} value={range.to} onChange={(to) => setRange({ ...range, to })} />
        <Box sx={{ flex: 1 }} />
        <PrintButton />
        <ExportButtons path={`/finance/parties/${p.id}/statement/export${financeQs(filter)}`} name="cari-ekstre" disabled={!s || s.rows.length === 0} />
      </Stack>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {st.isPending && !rangeError && <Loading />}
      <ErrorAlert error={st.error} />
      {s && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {s.sideLabel} · {s.from ? fmtDate(s.from) : translate('Başlangıçtan')} – {s.to ? fmtDate(s.to) : translate('bugüne')}
            {s.truncated ? translate(' · Liste çok uzun: tamamı için dışa aktarın.') : ''}
          </Typography>
          {s.unapproved.count > 0 && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('{n} belge onaylanmadığı için bakiyeye girmedi ({tutar}). Listede soluk görünür.', { n: s.unapproved.count, tutar: fmtMoney(Math.abs(s.unapproved.amount)) })}
            </Alert>
          )}
          <TableContainer component={Card}>
            <Table size="small" aria-label={translate('Cari ekstre')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Tarih')}</TableCell>
                  <TableCell>{translate('Belge')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Açıklama')}</TableCell>
                  <TableCell align="right">{s.side === 'PAYABLE' ? translate('Borç') : translate('Alacak')}</TableCell>
                  <TableCell align="right">{s.side === 'PAYABLE' ? translate('Ödeme') : translate('Tahsilat')}</TableCell>
                  <TableCell align="right" title={translate('Ödeme ve tahsilatta borcu kapatan iskonto; soldaki sütunun içindedir.')}>{translate('İskonto')}</TableCell>
                  <TableCell align="right">{translate('Bakiye')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.from && (
                  <TableRow>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(s.from)}</TableCell>
                    <TableCell colSpan={2}>{translate('Devreden bakiye')}</TableCell>
                    <TableCell />
                    <TableCell />
                    <TableCell />
                    <TableCell align="right" sx={NUM}>
                      {fmtMoney(s.opening)}
                    </TableCell>
                  </TableRow>
                )}
                {s.rows.map((r) => (
                  <TableRow key={r.id} hover sx={r.counted ? undefined : { opacity: 0.6 }}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</TableCell>
                    <TableCell>
                      <Link component="button" type="button" onClick={() => onOpen(r.id)} underline="hover" sx={{ textAlign: 'left' }} aria-label={translate('{kindLabel} {documentNo} belgesini aç', { kindLabel: r.kindLabel, documentNo: r.documentNo })}>
                        {r.kindLabel} · {r.documentNo}
                      </Link>
                      {!r.counted && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {translate('{durum}: bakiyeye girmedi', { durum: r.statusLabel })}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{r.description ?? '–'}</TableCell>
                    <TableCell align="right" sx={NUM}>
                      {r.debit ? fmtMoney(r.debit) : ''}
                    </TableCell>
                    <TableCell align="right" sx={NUM}>
                      {r.credit ? fmtMoney(r.credit) : ''}
                    </TableCell>
                    <TableCell align="right" sx={NUM}>
                      {r.settlementDiscount ? fmtMoney(r.settlementDiscount) : ''}
                    </TableCell>
                    <TableCell align="right" sx={NUM}>
                      {fmtMoney(r.balance)}
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={3} sx={{ fontWeight: 700 }}>
                    {translate('Dönem toplamı ve kapanış bakiyesi')}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>
                    {fmtMoney(s.debit)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>
                    {fmtMoney(s.credit)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }} aria-label={translate('İskonto toplamı')}>
                    {fmtMoney(s.discount ?? 0)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }} aria-label={translate('Kapanış bakiyesi')}>
                    {fmtMoney(s.closing)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
      {s?.pos && s.pos.rows.length > 0 && <PosStatement pos={s.pos} />}
    </>
  );
}

/** POS-5: satış ekranı cari hareketleri; fiş no fiş ayrıntısını açar. */
function PosStatement({ pos }: { pos: NonNullable<Statement['pos']> }) {
  return (
    <Box component="section" aria-label={translate('Satış ekranı cari hareketleri')} sx={{ mt: 3 }}>
      <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
        {translate('Satış ekranı cari hareketleri')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {translate('Devreden {devreden} · kapanış {kapanis} (eksi: müşterinin borcu)', { devreden: fmtMoney(pos.opening), kapanis: fmtMoney(pos.closing) })}{pos.truncated ? ` · ${translate('Liste çok uzun; aralığı daraltın.')}` : ''}
      </Typography>
      <TableContainer component={Card}>
        <Table size="small" aria-label={translate('Satış ekranı cari hareketleri')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Tarih')}</TableCell>
              <TableCell>{translate('Hareket')}</TableCell>
              <TableCell>{translate('Fiş')}</TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Şube')}</TableCell>
              <TableCell align="right">{translate('Borç')}</TableCell>
              <TableCell align="right">{translate('Alacak')}</TableCell>
              <TableCell align="right">{translate('Bakiye')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {pos.rows.map((r) => (
              <TableRow key={r.id} sx={r.reversed ? { opacity: 0.55 } : undefined}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</TableCell>
                <TableCell>
                  {r.kindLabel}
                  {r.reversed ? translate(' (geri alındı)|kayıt') : ''}
                  <Typography variant="caption" color="text.secondary" component="div">
                    {[r.methodLabel, r.note, r.byName].filter(Boolean).join(' · ')}
                  </Typography>
                </TableCell>
                <TableCell>
                  {r.saleId ? (
                    <Link component={RouterLink} to={`/panel/fisler?fis=${r.saleId}`} underline="hover" aria-label={translate('Fiş {no} ayrıntısı', { no: r.ticketNumber ?? '' })}>
                      #{r.ticketNumber ?? '–'}
                    </Link>
                  ) : r.ticketNumber ? (
                    `#${r.ticketNumber}`
                  ) : (
                    '–'
                  )}
                </TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{r.branchName ?? '–'}</TableCell>
                <TableCell align="right" sx={NUM}>
                  {r.debit ? fmtMoney(r.debit) : ''}
                </TableCell>
                <TableCell align="right" sx={NUM}>
                  {r.credit ? fmtMoney(r.credit) : ''}
                </TableCell>
                <TableCell align="right" sx={NUM}>
                  {fmtMoney(r.balance)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

export function PartyDetailPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const scope = useLedgerBranches();
  const party = useParty(id);
  const { data: access } = useAccess();
  // Sadakat sekmesi (55. aşama): müşteri kartında, sadakat modülü açık ve yönetme yetkisi varsa.
  const loyaltyTab = !!party.data?.isCustomer && can(access, 'LOYALTY_MANAGE');
  // Satış ekranında cariye yazılan ürünler; hiç yazılmamış ve kapalı hesapta sekme kalabalık etmez.
  const productsTab = !!party.data?.pos && (party.data.pos.enabled || party.data.pos.entryCount > 0);
  // Veresiye borcunun panelden tahsili: para bir şubenin iş gününe yazılır. Uç yoksa sunucu eskidir, sekme çıkmaz.
  const collectBranches = scope.branches.filter((b) => b.businessId === party.data?.businessId);
  const [collectBranch, setCollectBranch] = useState('');
  const collectAt = [collectBranch, scope.branchId].find((x) => collectBranches.some((b) => b.id === x)) ?? collectBranches[0]?.id ?? '';
  const sheet = useAccountSheet(collectAt, id, !!party.data?.posAccount && !!party.data.pos?.enabled && can(access, 'POS_ACCOUNT_MANAGE'));
  // İşletmede cari hesap kapalıysa hiç hareketi olmayan caride sekme çıkmaz; borcu varsa neden alınamadığı sekmede yazar.
  const unused = sheet.error instanceof ApiError && sheet.error.code === 'ACCOUNTS_DISABLED' && !party.data?.pos?.entryCount;
  const collectTab = !!sheet.data || (!!sheet.error && !isOldServer(sheet.error) && !unused) || (!!collectBranch && sheet.isPending);
  const tabs = [...TABS, ...(collectTab ? [{ value: 'tahsilat', label: tx('Veresiye tahsilatı') }] : []), ...(productsTab ? [{ value: 'urunler', label: tx('Aldığı ürünler') }] : []), ...(loyaltyTab ? [{ value: 'sadakat', label: tx('Sadakat') }] : [])];
  const tab = tabs.some((t) => t.value === params.get('sekme')) ? (params.get('sekme') as string) : 'ozet';
  const openId = params.get('belge');
  const [editing, setEditing] = useState(false);
  const [creating, setCreating] = useState<InvoiceKind | null>(null);
  const p = party.data;
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const canCreate = scope.branches.some((b) => b.canCreate && b.businessId === p?.businessId);
  const invoiceKind: InvoiceKind = p?.isSupplier ? 'PURCHASE' : 'SALES';
  const moneyKind: InvoiceKind = p?.isSupplier ? 'PAYMENT' : 'COLLECTION';

  return (
    <>
      <Box sx={{ mb: 1, displayPrint: 'none' }}>
        <Link component={RouterLink} to={p?.isSupplier === false ? '/panel/finans/musteri-isletmeler' : '/panel/finans/tedarikciler'} underline="hover" variant="body2">
          ← {p?.isSupplier === false ? translate('Müşteri işletmeler') : translate('Tedarikçiler')}
        </Link>
      </Box>
      <PageHeader
        title={p?.name ?? translate('Cari kart')}
        subtitle={p ? [p.isSupplier ? translate('Tedarikçi') : null, p.isCustomer ? translate('Müşteri işletme') : null, p.archived ? translate('Arşivde') : null].filter(Boolean).join(' · ') : undefined}
        action={
          p &&
          !p.archived && (
            <Stack direction="row" spacing={1} sx={{ displayPrint: 'none' }}>
              {p.canManage && <Button onClick={() => setEditing(true)}>{translate('Düzenle')}</Button>}
              {canCreate && (
                <>
                  <Button variant="outlined" onClick={() => setCreating(moneyKind)}>
                    {p.isSupplier ? translate('Ödeme ekle') : translate('Tahsilat ekle')}
                  </Button>
                  <Button variant="contained" onClick={() => setCreating(invoiceKind)}>
                    {translate('Fatura ekle')}
                  </Button>
                </>
              )}
            </Stack>
          )
        }
      />
      {party.isPending && <Loading />}
      <ErrorAlert error={party.error} />
      {p && (
        <>
          <TagChips tags={p.tags} />
          {p.archived && (
            <Alert severity="info" sx={{ my: 2 }}>
              {translate('Bu kart arşivde: yeni belge girilemez. Listeden geri alabilirsiniz.')}
            </Alert>
          )}
          <Tabs value={tab} onChange={(_, v: string) => setParam('sekme', v === 'ozet' ? null : v)} variant="scrollable" sx={{ my: 2, displayPrint: 'none' }} aria-label={translate('Cari sayfası bölümleri')}>
            {tabs.map((t) => (
              <Tab key={t.value} value={t.value} label={translate(t.label)} />
            ))}
          </Tabs>
          {tab === 'ozet' && <Summary p={p} />}
          {tab === 'belgeler' && <Documents partyId={p.id} money={false} onOpen={(x) => setParam('belge', x)} />}
          {tab === 'odemeler' && <Documents partyId={p.id} money onOpen={(x) => setParam('belge', x)} />}
          {tab === 'ekstre' && <StatementTab p={p} onOpen={(x) => setParam('belge', x)} />}
          {tab === 'tahsilat' && <PartyCollectTab partyId={p.id} archived={p.archived} sheet={sheet.data} error={sheet.error} branches={collectBranches} branchId={collectAt} onBranch={setCollectBranch} onRetry={() => void sheet.refetch()} />}
          {tab === 'urunler' && <PartyProductsTab partyId={p.id} />}
          {tab === 'sadakat' && loyaltyTab && <PartyLoyaltyTab partyId={p.id} />}
          {tab === 'plan' && <PartyPlansTab p={p} />}
          {tab === 'sozler' && <PartyPromisesTab p={p} />}
          {tab === 'itirazlar' && <PartyDisputesTab p={p} onOpenInvoice={(x) => setParam('belge', x)} />}
          {editing && <PartyDialog party={p} role={p.isSupplier ? 'SUPPLIER' : 'CUSTOMER'} businessId={p.businessId} onClose={() => setEditing(false)} />}
          {creating && (
            <InvoiceFormDialog
              invoice={null}
              branches={scope.branches.filter((b) => b.businessId === p.businessId)}
              initial={{ kind: creating, partyId: p.id, partyName: p.name, partyType: p.isSupplier ? 'SUPPLIER' : 'CUSTOMER', branchId: scope.branchId }}
              onClose={() => setCreating(null)}
              onSaved={(saved) => setParam('belge', saved.id)}
            />
          )}
        </>
      )}
      {openId && <InvoiceDetailDialog key={openId} id={openId} branches={scope.branches} onClose={() => setParam('belge', null)} />}
    </>
  );
}
