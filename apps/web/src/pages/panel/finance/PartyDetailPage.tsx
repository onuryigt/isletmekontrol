/**
 * Cari sayfası: özet (iletişim, vergi bilgisi, bakiye), belgeler, ödemeler
 * ve tahsilatlar, cari ekstre (devreden bakiye, yürüyen bakiye, tarih
 * aralığı, dışa aktarma ve yazdırma).
 */
import { Alert, Box, Button, Card, Grid, Link, MenuItem, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { type Invoice, INVOICE_STATUS_BADGE, type InvoiceKind, isMoneyKind, type PartyDetail, type Statement, useInvoices, useParty, useStatement } from '../../../lib/ledger';
import { DayField, ExportButtons } from './common';
import { InvoiceDetailDialog } from './InvoiceDetailDialog';
import { InvoiceFormDialog } from './InvoiceFormDialog';
import { NUM, PrintButton, TagChips, useLedgerBranches } from './ledgerCommon';
import { PartyDialog } from './PartiesPage';
import { PartyLoyaltyTab } from '../loyalty/PartyLoyaltyTab';
import { PartyDisputesTab } from './PartyDisputesTab';
import { PartyPlansTab } from './PartyPlansTab';
import { PartyPromisesTab } from './PartyPromisesTab';

const TABS = [
  { value: 'ozet', label: 'Özet' },
  { value: 'belgeler', label: 'Belgeler' },
  { value: 'odemeler', label: 'Ödemeler ve tahsilatlar' },
  { value: 'ekstre', label: 'Cari ekstre' },
  { value: 'plan', label: 'Ödeme planı' },
  { value: 'sozler', label: 'Ödeme sözleri' },
  { value: 'itirazlar', label: 'İtirazlar' },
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
            <StatTile label="Borcumuz" value={fmtMoney(p.payable)} note={p.overduePayable ? `Vadesi geçen: ${fmtMoney(p.overduePayable)}` : p.payable < 0 ? 'Fazla ödeme var' : 'Vadesi geçen yok'} />
          </Grid>
        )}
        {p.isCustomer && (
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Alacağımız" value={fmtMoney(p.receivable)} note={p.overdueReceivable ? `Vadesi geçen: ${fmtMoney(p.overdueReceivable)}` : 'Vadesi geçen yok'} />
          </Grid>
        )}
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Onaylanmamış belgeler" value={String(p.unapproved.count)} note={p.unapproved.count ? `${fmtMoney(p.unapproved.amount)}: bakiyeye girmedi` : 'Bekleyen belge yok'} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label="Son ödeme ya da tahsilat" value={p.lastPayment ? fmtMoney(p.lastPayment.amount) : '–'} note={p.lastPayment ? `${p.lastPayment.kindLabel}, ${fmtDate(p.lastPayment.date)}` : 'Kayıt yok'} />
        </Grid>
      </Grid>
      {p.partialScope && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Bakiye yalnızca yetki alanınızdaki şubelerin belgelerinden hesaplanır.
        </Alert>
      )}
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title="İletişim">
            <Info k="İlgili kişi" v={p.contactName} />
            <Info k="Telefon" v={p.phone} />
            <Info k="E-posta" v={p.email} />
            <Info k="Adres" v={[p.address, p.city].filter(Boolean).join(', ') || null} />
            {p.note && <Info k="Not" v={p.note} />}
          </SectionCard>
        </Grid>
        <Grid size={{ xs: 12, md: 6 }}>
          <SectionCard title="Vergi ve ödeme bilgileri">
            <Info k="Vergi dairesi" v={p.taxOffice} />
            <Info k="VKN / TCKN" v={p.taxId} />
            <Info k="IBAN" v={p.iban} />
            <Info k="Vade" v={p.paymentTermDays !== null ? `${p.paymentTermDays} gün` : null} />
            <Info k="İşletme" v={p.businessName} />
          </SectionCard>
        </Grid>
        {(p.posAccount || p.pos?.enabled || (p.pos?.entryCount ?? 0) > 0) && (
          <Grid size={{ xs: 12 }}>
            <SectionCard title="Satış ekranı cari hesabı" subtitle="Satış ekranında cariye (veresiye) yazılan adisyonlar ve tahsilatlar. Hareketler Cari ekstre sekmesinde, fişe bağlı.">
              {p.pos ? (
                <>
                  <Info k="POS bakiyesi" v={`${fmtMoney(p.pos.balance)}${p.pos.balance < 0 ? ' (müşterinin borcu)' : ''}`} />
                  <Info k="Limit" v={p.allowNegative === false ? 'Eksi bakiyeye izin yok' : p.creditLimit !== null && p.creditLimit !== undefined ? `${fmtMoney(p.creditLimit)}${p.pos.remainingLimit !== null ? ` · kalan ${fmtMoney(p.pos.remainingLimit)}` : ''}` : 'Limitsiz'} />
                  <Info k="Vade" v={p.pos.overdue ? `Vadesi geçen: ${fmtMoney(p.pos.overdueAmount)}` : 'Vadesi geçen yok'} />
                  <Info k="Son hareket" v={p.pos.lastEntryAt ? fmtDate(p.pos.lastEntryAt.slice(0, 10)) : null} />
                  {!p.pos.enabled && <Alert severity="info" sx={{ mt: 1 }}>Kartta POS cari hesabı kapalı: satış ekranında yeni veresiye yazılamaz.</Alert>}
                </>
              ) : (
                <Info k="Durum" v="POS cari hesabı açık" />
              )}
            </SectionCard>
          </Grid>
        )}
        {(p.recurringCosts.length > 0 || p.directExpenses.count > 0) && (
          <Grid size={{ xs: 12 }}>
            <SectionCard title="Gider ve sabit maliyet bağlantıları" subtitle="Faturasız girilen giderler bilgi içindir; cari bakiyeyi değiştirmez.">
              {p.directExpenses.count > 0 && <Info k={`Faturasız gider kayıtları (${p.directExpenses.count})`} v={fmtMoney(p.directExpenses.amount)} />}
              {p.recurringCosts.map((c) => (
                <Info key={c.id} k={`Sabit maliyet: ${c.name} (${c.branchName})`} v={fmtMoney(c.amount)} />
              ))}
            </SectionCard>
          </Grid>
        )}
      </Grid>
    </>
  );
}

function Documents({ partyId, money, onOpen }: { partyId: string; money: boolean; onOpen(id: string): void }) {
  const list = useInvoices({ partyId });
  const items = (list.data?.items ?? []).filter((i) => isMoneyKind(i.kind) === money);
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorAlert error={list.error} />;
  if (items.length === 0) return <EmptyState title={money ? 'Ödeme ya da tahsilat yok' : 'Belge yok'} text="Bu cariye girilen belgeler burada listelenir." />;
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={money ? 'Ödemeler ve tahsilatlar' : 'Belgeler'}>
        <TableHead>
          <TableRow>
            <TableCell>Tarih</TableCell>
            <TableCell>Belge</TableCell>
            <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Şube</TableCell>
            {!money && <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Vade</TableCell>}
            <TableCell align="right">Tutar</TableCell>
            <TableCell align="right">{money ? 'Boşta kalan' : 'Açık'}</TableCell>
            <TableCell>Durum</TableCell>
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
              {!money && <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{i.dueDate ? `${fmtDate(i.dueDate)}${i.dueState === 'OVERDUE' ? ' (geçti)' : ''}` : '–'}</TableCell>}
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
                <Button size="small" onClick={() => onOpen(i.id)} aria-label={`${i.kindLabel} ${i.documentNo} belgesini aç`}>
                  Aç
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

function StatementTab({ p, onOpen }: { p: PartyDetail; onOpen(id: string): void }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const [side, setSide] = useState<'PAYABLE' | 'RECEIVABLE'>(p.isSupplier ? 'PAYABLE' : 'RECEIVABLE');
  const rangeError = range.from && range.to && range.from > range.to ? 'Başlangıç günü bitişten sonra olamaz.' : null;
  const filter = { from: range.from, to: range.to, side };
  const st = useStatement(p.id, filter, !rangeError);
  const s = st.data;
  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2, displayPrint: 'none' }} role="group" aria-label="Ekstre süzgeçleri">
        {p.isSupplier && p.isCustomer && (
          <TextField select size="small" label="Hesap" value={side} onChange={(e) => setSide(e.target.value as typeof side)} sx={{ minWidth: 220 }}>
            <MenuItem value="PAYABLE">Tedarikçi hesabı (borcumuz)</MenuItem>
            <MenuItem value="RECEIVABLE">Müşteri hesabı (alacağımız)</MenuItem>
          </TextField>
        )}
        <DayField label="Başlangıç" value={range.from} onChange={(from) => setRange({ ...range, from })} />
        <DayField label="Bitiş" value={range.to} onChange={(to) => setRange({ ...range, to })} />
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
            {s.sideLabel} · {s.from ? fmtDate(s.from) : 'Başlangıçtan'} – {s.to ? fmtDate(s.to) : 'bugüne'}
            {s.truncated ? ' · Liste çok uzun: tamamı için dışa aktarın.' : ''}
          </Typography>
          {s.unapproved.count > 0 && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {s.unapproved.count} belge onaylanmadığı için bakiyeye girmedi ({fmtMoney(Math.abs(s.unapproved.amount))}). Listede soluk görünür.
            </Alert>
          )}
          <TableContainer component={Card}>
            <Table size="small" aria-label="Cari ekstre">
              <TableHead>
                <TableRow>
                  <TableCell>Tarih</TableCell>
                  <TableCell>Belge</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Açıklama</TableCell>
                  <TableCell align="right">{s.side === 'PAYABLE' ? 'Borç' : 'Alacak'}</TableCell>
                  <TableCell align="right">{s.side === 'PAYABLE' ? 'Ödeme' : 'Tahsilat'}</TableCell>
                  <TableCell align="right" title="Ödeme ve tahsilatta borcu kapatan iskonto; soldaki sütunun içindedir.">İskonto</TableCell>
                  <TableCell align="right">Bakiye</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {s.from && (
                  <TableRow>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(s.from)}</TableCell>
                    <TableCell colSpan={2}>Devreden bakiye</TableCell>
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
                      <Link component="button" type="button" onClick={() => onOpen(r.id)} underline="hover" sx={{ textAlign: 'left' }} aria-label={`${r.kindLabel} ${r.documentNo} belgesini aç`}>
                        {r.kindLabel} · {r.documentNo}
                      </Link>
                      {!r.counted && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          {r.statusLabel}: bakiyeye girmedi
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
                    Dönem toplamı ve kapanış bakiyesi
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>
                    {fmtMoney(s.debit)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }}>
                    {fmtMoney(s.credit)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }} aria-label="İskonto toplamı">
                    {fmtMoney(s.discount ?? 0)}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, fontWeight: 700 }} aria-label="Kapanış bakiyesi">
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
    <Box component="section" aria-label="Satış ekranı cari hareketleri" sx={{ mt: 3 }}>
      <Typography component="h3" sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
        Satış ekranı cari hareketleri
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Devreden {fmtMoney(pos.opening)} · kapanış {fmtMoney(pos.closing)} (eksi: müşterinin borcu){pos.truncated ? ' · Liste çok uzun; aralığı daraltın.' : ''}
      </Typography>
      <TableContainer component={Card}>
        <Table size="small" aria-label="Satış ekranı cari hareketleri">
          <TableHead>
            <TableRow>
              <TableCell>Tarih</TableCell>
              <TableCell>Hareket</TableCell>
              <TableCell>Fiş</TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Şube</TableCell>
              <TableCell align="right">Borç</TableCell>
              <TableCell align="right">Alacak</TableCell>
              <TableCell align="right">Bakiye</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {pos.rows.map((r) => (
              <TableRow key={r.id} sx={r.reversed ? { opacity: 0.55 } : undefined}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.date)}</TableCell>
                <TableCell>
                  {r.kindLabel}
                  {r.reversed ? ' (geri alındı)' : ''}
                  <Typography variant="caption" color="text.secondary" component="div">
                    {[r.methodLabel, r.note, r.byName].filter(Boolean).join(' · ')}
                  </Typography>
                </TableCell>
                <TableCell>
                  {r.saleId ? (
                    <Link component={RouterLink} to={`/panel/fisler?fis=${r.saleId}`} underline="hover" aria-label={`Fiş ${r.ticketNumber ?? ''} ayrıntısı`}>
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
  const tabs = loyaltyTab ? [...TABS, { value: 'sadakat', label: 'Sadakat' }] : TABS;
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
          ← {p?.isSupplier === false ? 'Müşteri işletmeler' : 'Tedarikçiler'}
        </Link>
      </Box>
      <PageHeader
        title={p?.name ?? 'Cari kart'}
        subtitle={p ? [p.isSupplier ? 'Tedarikçi' : null, p.isCustomer ? 'Müşteri işletme' : null, p.archived ? 'Arşivde' : null].filter(Boolean).join(' · ') : undefined}
        action={
          p &&
          !p.archived && (
            <Stack direction="row" spacing={1} sx={{ displayPrint: 'none' }}>
              {p.canManage && <Button onClick={() => setEditing(true)}>Düzenle</Button>}
              {canCreate && (
                <>
                  <Button variant="outlined" onClick={() => setCreating(moneyKind)}>
                    {p.isSupplier ? 'Ödeme ekle' : 'Tahsilat ekle'}
                  </Button>
                  <Button variant="contained" onClick={() => setCreating(invoiceKind)}>
                    Fatura ekle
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
              Bu kart arşivde: yeni belge girilemez. Listeden geri alabilirsiniz.
            </Alert>
          )}
          <Tabs value={tab} onChange={(_, v: string) => setParam('sekme', v === 'ozet' ? null : v)} variant="scrollable" sx={{ my: 2, displayPrint: 'none' }} aria-label="Cari sayfası bölümleri">
            {tabs.map((t) => (
              <Tab key={t.value} value={t.value} label={t.label} />
            ))}
          </Tabs>
          {tab === 'ozet' && <Summary p={p} />}
          {tab === 'belgeler' && <Documents partyId={p.id} money={false} onOpen={(x) => setParam('belge', x)} />}
          {tab === 'odemeler' && <Documents partyId={p.id} money onOpen={(x) => setParam('belge', x)} />}
          {tab === 'ekstre' && <StatementTab p={p} onOpen={(x) => setParam('belge', x)} />}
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
