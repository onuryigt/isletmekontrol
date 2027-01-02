/**
 * Tedarikçiler ve müşteri işletmeler: iletişim ve vergi bilgileri, güncel
 * bakiye (yalnızca onaylı belgelerden hesaplanır), arama ve süzgeçler,
 * dışa aktarma, arşiv ve geri alma. Karta tıklayınca cari sayfası açılır.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { CardSortControl, ResponsiveTable } from '../../../components/ResponsiveTable';
import { FilterRow, KEEP_VISIBLE, StatTile, StatusBadge } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { LEDGER_INVALIDATE, type LedgerTag, type Party, type PartyRole, partyPath, taxIdHint, useParties } from '../../../lib/ledger';
import { parseTl } from '../../../lib/posHub';
import { kurusText } from '../../../lib/posPayments';
import { useAccountMutation } from '../../../lib/queries';
import { invoicesPath, type PartySortKey, type SortDir, sortParties, vatReportPath } from './listViews';
import { ExportButtons } from './common';
import { LatePayers } from './LatePayers';
import { ImportDialog } from '../stock/common';
import { BusinessSelect, NUM, TagChips, TagFilter, TagPicker, useLedgerBranches } from './ledgerCommon';
import { t as translate, tx } from '../../../i18n';

const COPY: Record<PartyRole, { title: string; subtitle: string; add: string; empty: string; balance: string; file: string }> = {
  SUPPLIER: {
    title: tx('Tedarikçiler'),
    subtitle: tx('Mal ve hizmet aldığınız firmalar: iletişim, vergi bilgileri ve güncel borç.'),
    add: tx('Tedarikçi ekle'),
    empty: tx('Henüz tedarikçi kartı yok'),
    balance: tx('Borcumuz'),
    file: 'tedarikciler',
  },
  CUSTOMER: {
    title: tx('Müşteri işletmeler'),
    subtitle: tx('Fatura kestiğiniz firmalar: iletişim, vergi bilgileri ve güncel alacak.'),
    add: tx('Müşteri işletme ekle'),
    empty: tx('Henüz müşteri işletme kartı yok'),
    balance: tx('Alacağımız'),
    file: 'musteri-isletmeler',
  },
};

interface Draft {
  name: string;
  isSupplier: boolean;
  isCustomer: boolean;
  contactName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  taxOffice: string;
  taxId: string;
  iban: string;
  paymentTermDays: string;
  note: string;
  tags: LedgerTag[];
  // POS-5: satış ekranında cari (veresiye)
  posAccount: boolean;
  allowNegative: boolean;
  creditLimit: string;
}

/** `initial`: okunan belgeden gelen ad ve vergi numarası; yalnız yeni kartı doldurur. */
export function PartyDialog({ party, role, businessId, initial, onClose, onSaved }: { party: Party | null; initial?: { name: string; taxId: string }; role: PartyRole; businessId: string; onClose(): void; onSaved?(p: Party): void }) {
  const [d, setD] = useState<Draft>(() => ({
    name: party?.name ?? initial?.name.slice(0, 120) ?? '',
    isSupplier: party ? party.isSupplier : role === 'SUPPLIER',
    isCustomer: party ? party.isCustomer : role === 'CUSTOMER',
    contactName: party?.contactName ?? '',
    phone: party?.phone ?? '',
    email: party?.email ?? '',
    address: party?.address ?? '',
    city: party?.city ?? '',
    taxOffice: party?.taxOffice ?? '',
    taxId: party?.taxId ?? initial?.taxId ?? '',
    iban: party?.iban ?? '',
    paymentTermDays: party?.paymentTermDays !== null && party?.paymentTermDays !== undefined ? String(party.paymentTermDays) : '',
    note: party?.note ?? '',
    tags: party?.tags ?? [],
    posAccount: !!party?.posAccount,
    allowNegative: party?.allowNegative ?? true,
    creditLimit: party?.creditLimit !== null && party?.creditLimit !== undefined ? kurusText(party.creditLimit) : '',
  }));
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (party ? api.patch<Party>(`/finance/parties/${party.id}`, body) : api.post<Party>('/finance/parties', { businessId, ...body })),
    LEDGER_INVALIDATE,
  );
  const taxHint = taxIdHint(d.taxId);
  const submit = () => {
    if (!d.name.trim()) return setError(translate('Firma adını yazın.'));
    if (!d.isSupplier && !d.isCustomer) return setError(translate('Kart tedarikçi, müşteri ya da ikisi birden olmalı.'));
    if (taxHint) return setError(taxHint);
    const term = d.paymentTermDays.trim() ? Number(d.paymentTermDays) : null;
    if (term !== null && (!Number.isInteger(term) || term < 0 || term > 365)) return setError(translate('Vade günü 0 ile 365 arasında olmalı.'));
    const limitTl = d.creditLimit.trim() ? parseTl(d.creditLimit) : null;
    if (d.posAccount && d.allowNegative && d.creditLimit.trim() && (limitTl === null || limitTl < 0)) return setError(translate('Borç limitini TL olarak yazın (ör. 2000) ya da boş bırakın.'));
    setError(null);
    // POS-5 alanları: kart zaten cari ise ya da cari açılıyorsa gönderilir (eski sunucuyu bozmamak için).
    const posFields =
      party?.posAccount !== undefined || d.posAccount
        ? { posAccount: d.posAccount, allowNegative: d.allowNegative, creditLimit: d.allowNegative && limitTl !== null ? Math.round(limitTl * 100) : null }
        : {};
    const text = (v: string) => v.trim() || null;
    save.mutate(
      {
        name: d.name.trim(),
        isSupplier: d.isSupplier,
        isCustomer: d.isCustomer,
        contactName: text(d.contactName),
        phone: text(d.phone),
        email: text(d.email),
        address: text(d.address),
        city: text(d.city),
        taxOffice: text(d.taxOffice),
        taxId: text(d.taxId),
        iban: text(d.iban),
        paymentTermDays: term,
        note: text(d.note),
        tagIds: d.tags.map((t) => t.id),
        ...posFields,
      },
      {
        onSuccess: (saved) => {
          onSaved?.(saved);
          onClose();
        },
      },
    );
  };
  const field = (key: 'contactName' | 'phone' | 'email' | 'city' | 'taxOffice' | 'iban', label: string, max: number) => (
    <TextField size="small" label={label} value={d[key]} onChange={(e) => set({ [key]: e.target.value } as Partial<Draft>)} fullWidth slotProps={{ htmlInput: { maxLength: max } }} />
  );
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{party ? translate('Cari kartı düzenle') : translate(COPY[role].add)}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Firma adı')} value={d.name} onChange={(e) => set({ name: e.target.value })} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          <Stack direction="row" spacing={2}>
            <FormControlLabel control={<Checkbox checked={d.isSupplier} onChange={(e) => set({ isSupplier: e.target.checked })} />} label={translate('Tedarikçi')} />
            <FormControlLabel control={<Checkbox checked={d.isCustomer} onChange={(e) => set({ isCustomer: e.target.checked })} />} label={translate('Müşteri işletme')} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {field('taxOffice', translate('Vergi dairesi'), 80)}
            <TextField
              size="small"
              label={translate('VKN ya da TCKN')}
              value={d.taxId}
              onChange={(e) => set({ taxId: e.target.value })}
              fullWidth
              error={!!taxHint}
              helperText={taxHint ?? translate('VKN 10, TCKN 11 hane')}
              slotProps={{ htmlInput: { maxLength: 20, inputMode: 'numeric' } }}
            />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {field('contactName', translate('İlgili kişi'), 80)}
            {field('phone', translate('Telefon'), 30)}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {field('email', translate('E-posta'), 120)}
            {field('city', translate('İl'), 60)}
          </Stack>
          <TextField size="small" label={translate('Adres')} value={d.address} onChange={(e) => set({ address: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {field('iban', 'IBAN', 34)}
            <TextField
              size="small"
              label={translate('Vade (gün)')}
              value={d.paymentTermDays}
              onChange={(e) => set({ paymentTermDays: e.target.value })}
              fullWidth
              helperText={translate('Fatura girerken vade tarihi buna göre önerilir.')}
              slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }}
            />
          </Stack>
          <TagPicker businessId={businessId} value={d.tags} onChange={(tags) => set({ tags })} />
          {d.isCustomer && (
            <Stack spacing={1} role="group" aria-label={translate('Satış ekranında cari')}>
              <FormControlLabel control={<Checkbox checked={d.posAccount} onChange={(e) => set({ posAccount: e.target.checked })} />} label={translate('POS cari hesabı (satış ekranında veresiye)')} />
              {d.posAccount && (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                  <FormControlLabel control={<Checkbox checked={d.allowNegative} onChange={(e) => set({ allowNegative: e.target.checked })} />} label={translate('Eksi bakiyeye izin ver')} />
                  <TextField
                    size="small"
                    label={translate('Borç limiti (TL)')}
                    value={d.creditLimit}
                    disabled={!d.allowNegative}
                    onChange={(e) => set({ creditLimit: e.target.value })}
                    helperText={d.allowNegative ? translate('Boş: limitsiz. Limiti aşan harcama yetkili PIN ister.') : translate('Eksi bakiye kapalı: önce bakiye yüklenmeli.')}
                    slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }}
                    sx={{ flex: 1 }}
                  />
                </Stack>
              )}
            </Stack>
          )}
          <TextField size="small" label={translate('Not')} value={d.note} onChange={(e) => set({ note: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Cari içe aktarma alanları (başlıklar dışa aktarılan listeyle aynı; sunucu: finance/party-import.ts). */
const PARTY_IMPORT_COLUMNS = [
  { key: 'name', header: tx('Ad') },
  { key: 'kind', header: tx('Tür') },
  { key: 'contactName', header: tx('İlgili kişi') },
  { key: 'phone', header: tx('Telefon') },
  { key: 'email', header: tx('E-posta') },
  { key: 'address', header: tx('Adres') },
  { key: 'city', header: tx('Şehir') },
  { key: 'taxOffice', header: tx('Vergi dairesi') },
  { key: 'taxId', header: tx('Vergi no') },
  { key: 'iban', header: 'IBAN' },
  { key: 'paymentTermDays', header: tx('Vade (gün)') },
];

export function PartiesPage({ role }: { role: PartyRole }) {
  const copy = COPY[role];
  const scope = useLedgerBranches();
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [tagId, setTagId] = useState('');
  const [balance, setBalance] = useState('');
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<Party | 'new' | null>(null);
  const [toggling, setToggling] = useState<Party | null>(null);
  const [importing, setImporting] = useState(false);
  const filter = { businessId: scope.businessId, role, q: q.trim(), city, tagId, balance, archived };
  const list = useParties(filter, !!scope.businessId);
  const toggle = useAccountMutation((api, p: Party) => api.post(`/finance/parties/${p.id}/${p.archived ? 'restore' : 'archive'}`, {}), LEDGER_INVALIDATE);
  const data = list.data;
  const amountOf = (p: Party) => (role === 'SUPPLIER' ? p.payable : p.receivable);
  const overdueOf = (p: Party) => (role === 'SUPPLIER' ? p.overduePayable : p.overdueReceivable);
  // Varsayılan sıra sunucununki (ada göre); başlığa tıklayınca istemcide sıralanır.
  const [sort, setSort] = useState<{ key: PartySortKey; dir: SortDir } | null>(null);
  const rows = data ? (sort ? sortParties(data.items, role, sort.key, sort.dir) : data.items) : [];
  const sortBy = (key: PartySortKey) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }));
  const sortHead = (key: PartySortKey, label: string) => (
    <TableSortLabel active={sort?.key === key} direction={sort?.key === key ? sort.dir : key === 'name' ? 'asc' : 'desc'} onClick={() => sortBy(key)}>
      {label}
    </TableSortLabel>
  );
  const partyActions = (p: Party) => (
    <>
      {p.lastDocumentDate && (
        <Button size="small" component={RouterLink} to={invoicesPath({ cari: p.id })} aria-label={translate('{name} belgelerini gör', { name: p.name })}>
          {translate('Belgeler')}
        </Button>
      )}
      {p.canManage && !p.archived && (
        <Button size="small" onClick={() => setEditing(p)} aria-label={translate('{name} kartını düzenle', { name: p.name })}>
          {translate('Düzenle')}
        </Button>
      )}
      {p.canManage && (
        <Button size="small" color={p.archived ? 'primary' : 'error'} onClick={() => setToggling(p)} aria-label={p.archived ? translate('{name} kartını arşivden geri al', { name: p.name }) : translate('{name} kartını arşivle', { name: p.name })}>
          {p.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={translate(copy.title)}
        subtitle={translate(copy.subtitle)}
        action={
          <Stack direction="row" spacing={1}>
            <Button data-tour="muh-cari-kdv" variant="outlined" component={RouterLink} to={vatReportPath(role)}>
              {translate('KDV raporu')}
            </Button>
            {data?.canCreate && scope.businessId && (
              <Button variant="outlined" onClick={() => setImporting(true)}>
                {translate('İçe aktar')}
              </Button>
            )}
            {data?.canCreate && scope.businessId && (
              <Button data-tour="muh-cari-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                {translate(copy.add)}
              </Button>
            )}
          </Stack>
        }
      />
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')}>
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={translate('Ad, ilgili kişi, telefon ya da vergi no')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 240 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
        {(data?.cities.length ?? 0) > 0 && (
          <TextField select size="small" label={translate('İl')} value={data?.cities.includes(city) ? city : ''} onChange={(e) => setCity(e.target.value)} sx={{ minWidth: 140 }}>
            <MenuItem value="">{translate('Bütün iller')}</MenuItem>
            {data?.cities.map((c) => (
              <MenuItem key={c} value={c}>
                {c}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField data-tour="muh-cari-bakiye" select size="small" label={translate('Bakiye')} value={balance} onChange={(e) => setBalance(e.target.value)} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          <MenuItem value="OPEN">{translate('Bakiyesi olanlar')}</MenuItem>
          <MenuItem value="OVERDUE">{translate('Vadesi geçenler')}</MenuItem>
          <MenuItem value="CLEAR">{translate('Bakiyesi olmayanlar')}</MenuItem>
        </TextField>
        <TagFilter businessId={scope.businessId} value={tagId} onChange={setTagId} />
        <FormControlLabel control={<Checkbox checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={translate('Arşivdekiler')} />
      </FilterRow>
      {(scope.scope.isPending || (list.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} />

      {role === 'CUSTOMER' && !archived && <LatePayers businessId={scope.businessId} />}
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={role === 'SUPPLIER' ? translate('Toplam borç') : translate('Toplam alacak')} value={fmtMoney(role === 'SUPPLIER' ? data.totals.payable : data.totals.receivable)} note={translate('{n} kart', { n: data.totals.count })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Vadesi geçen')} value={fmtMoney(role === 'SUPPLIER' ? data.totals.overduePayable : data.totals.overdueReceivable)} />
            </Grid>
          </Grid>
          {data.partialScope && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Bakiyeler yalnızca yetki alanınızdaki şubelerin belgelerinden hesaplanır.')}
            </Alert>
          )}
          <Stack data-tour="muh-cari-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {translate('Bakiye yalnızca onaylı belgelerden hesaplanır.')}{data.truncated ? translate(' Liste çok uzun: ilk kayıtlar gösteriliyor.') : ''}
            </Typography>
            <ExportButtons path={`/finance/parties/export${financeQs(filter)}`} name={copy.file} disabled={data.items.length === 0} />
          </Stack>
          {data.items.length === 0 ? (
            <EmptyState
              title={archived ? translate('Arşivde kart yok') : q || city || tagId || balance ? translate('Süzgeçlere uyan kart yok') : translate(copy.empty)}
              text={data.canCreate && !archived ? translate('Kart açınca faturaları ve ödemeleri bu firmaya bağlayabilirsiniz.') : undefined}
              action={
                data.canCreate &&
                !archived &&
                scope.businessId && (
                  <Button variant="contained" onClick={() => setEditing('new')}>
                    {translate(copy.add)}
                  </Button>
                )
              }
            />
          ) : (
            <Box data-tour="muh-cari-tablo">
              <ResponsiveTable
                label={translate(copy.title)}
                rows={rows}
                rowKey={(p) => p.id}
                toolbar={
                  <CardSortControl
                    options={[
                      { key: 'name', label: translate('Firma') },
                      { key: 'balance', label: translate(copy.balance) },
                      { key: 'overdue', label: translate('Vadesi geçen') },
                      { key: 'lastDocument', label: translate('Son belge') },
                    ]}
                    value={sort?.key}
                    dir={sort?.dir ?? 'asc'}
                    onSort={sortBy}
                  />
                }
                card={(p) => ({
                  label: p.name,
                  title: (
                    <Link component={RouterLink} to={partyPath(p.id)} underline="hover">
                      {p.name}
                    </Link>
                  ),
                  subtitle: [
                    p.isSupplier && p.isCustomer ? translate('Tedarikçi ve müşteri') : null,
                    p.posAccount ? translate('POS cari hesabı') + (p.allowNegative === false ? ` · ${translate('eksi bakiye yok')}` : p.creditLimit ? ` · ${translate('limit {tutar}', { tutar: fmtMoney(p.creditLimit) })}` : '') : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  amount: fmtMoney(amountOf(p)),
                  amountLabel: translate(copy.balance),
                  tone: overdueOf(p) > 0 ? 'error' : undefined,
                  badge: <TagChips tags={p.tags} />,
                  fields: [
                    overdueOf(p) > 0 && { label: translate('Vadesi geçen'), value: <StatusBadge status="critical" label={fmtMoney(overdueOf(p))} /> },
                    { label: translate('İletişim'), value: [p.phone ?? p.email, p.contactName, p.city].filter(Boolean).join(' · ') || '–' },
                    !!p.taxId && { label: translate('Vergi bilgisi'), value: [p.taxId, p.taxOffice].filter(Boolean).join(' · ') },
                    { label: translate('Son belge'), value: p.lastDocumentDate ? fmtDate(p.lastDocumentDate) : '–' },
                  ],
                  actions: partyActions(p),
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label={translate(copy.title)}>
                    <TableHead>
                      <TableRow>
                        <TableCell sortDirection={sort?.key === 'name' ? sort.dir : false}>{sortHead('name', translate('Firma'))}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Vergi bilgisi')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('İletişim')}</TableCell>
                        <TableCell align="right" sortDirection={sort?.key === 'balance' ? sort.dir : false}>
                          {sortHead('balance', translate(copy.balance))}
                        </TableCell>
                        <TableCell align="right" sortDirection={sort?.key === 'overdue' ? sort.dir : false} sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                          {sortHead('overdue', translate('Vadesi geçen'))}
                        </TableCell>
                        <TableCell sortDirection={sort?.key === 'lastDocument' ? sort.dir : false} sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {sortHead('lastDocument', translate('Son belge'))}
                        </TableCell>
                        <TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {rows.map((p) => (
                        <TableRow key={p.id} hover>
                          <TableCell>
                            <Link component={RouterLink} to={partyPath(p.id)} underline="hover" sx={{ fontWeight: 600 }}>
                              {p.name}
                            </Link>
                            {p.isSupplier && p.isCustomer && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {translate('Tedarikçi ve müşteri')}
                              </Typography>
                            )}
                            {p.posAccount && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {translate('POS cari hesabı')}{p.allowNegative === false ? ` · ${translate('eksi bakiye yok')}` : p.creditLimit ? ` · ${translate('limit {tutar}', { tutar: fmtMoney(p.creditLimit) })}` : ''}
                              </Typography>
                            )}
                            <TagChips tags={p.tags} />
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                            {p.taxId ?? '–'}
                            {p.taxOffice && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {p.taxOffice}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                            {p.phone ?? p.email ?? '–'}
                            {(p.contactName || p.city) && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {[p.contactName, p.city].filter(Boolean).join(' · ')}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell align="right" sx={NUM}>
                            {fmtMoney(amountOf(p))}
                          </TableCell>
                          <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                            {overdueOf(p) > 0 ? <StatusBadge status="critical" label={fmtMoney(overdueOf(p))} /> : '–'}
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>{p.lastDocumentDate ? fmtDate(p.lastDocumentDate) : '–'}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            {partyActions(p)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </Box>
          )}
        </>
      )}

      {importing && scope.businessId && (
        <ImportDialog
          title={translate('Cari kartları içe aktar')}
          intro={translate('Excel ya da CSV dosyasından toplu kart açın. Sütunları aşağıdaki eşlemeyle seçin; zorunlu olan yalnız Ad. Tür boşsa tedarikçi sayılır (“Müşteri” ya da “Tedarikçi, Müşteri” yazılabilir). Aynı vergi numarası ya da aynı adla kart varsa satır atlanır, kart değiştirilmez. Dışa aktardığınız liste şablon olarak kullanılabilir.')}
          columns={PARTY_IMPORT_COLUMNS}
          required={['name']}
          endpoint="/finance/parties/import"
          body={{ businessId: scope.businessId }}
          templatePath={`/finance/parties/export${financeQs({ businessId: scope.businessId, role, format: 'xlsx' })}`}
          templateName="cari-kartlar.xlsx"
          invalidate={[...LEDGER_INVALIDATE]}
          codeLabel={translate('Vergi no')}
          onClose={() => setImporting(false)}
        />
      )}
      {editing && scope.businessId && <PartyDialog key={editing === 'new' ? 'new' : editing.id} party={editing === 'new' ? null : editing} role={role} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!toggling}
        title={toggling?.archived ? translate('Kart arşivden geri alınsın mı?') : translate('Kart arşivlensin mi?')}
        text={
          toggling
            ? toggling.archived
              ? translate('{name} yeniden listede görünür ve belge girilebilir.', { name: toggling.name })
              : translate('{name} listeden kalkar ve yeni belge girilemez. Eski belgeleri ve bakiyesi silinmez; kartı istediğiniz zaman geri alabilirsiniz.', { name: toggling.name })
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
