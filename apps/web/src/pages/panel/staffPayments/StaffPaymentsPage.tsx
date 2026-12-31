/**
 * Personel ödemeleri (46. aşama): kişilere yazılan hak edişler (maaş, prim,
 * BES, fazla mesai, yol ...) ve yapılan ödemeler (avans dahil), kişi
 * bakiyeleri, silinenler. Süzgeçler adreste durur: kişi kartındaki
 * "Ödemeler" sekmesi bu sayfayı kişiye süzülü açar (`?kisi=`).
 */
import {
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  FormControlLabel,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { FilterRow, KEEP_VISIBLE } from '../../../components/ui';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useBusinesses } from '../../../lib/queries';
import {
  CATEGORIES,
  CATEGORY_LABEL,
  ESTIMATE_PATH,
  KIND_LABEL,
  METHOD_LABEL,
  METHODS,
  type StaffFilter,
  type StaffLedgerKind,
  useStaffBalances,
  useStaffBankAccounts,
  useStaffPayments,
} from '../../../lib/staffPayments';
import { presetRange, RANGE_PRESETS, type RangePreset, shownPreset } from '../reportInsights';
import { useUrlFilters, validDay, validId } from '../taskPages';
import { StaffLedgerList } from './StaffLedger';
import { t, tx } from '../../../i18n';

type View = 'kayitlar' | 'bakiyeler' | 'silinenler';
const VIEWS: { value: View; label: string }[] = [
  { value: 'kayitlar', label: tx('Kayıtlar') },
  { value: 'bakiyeler', label: tx('Kişi bakiyeleri') },
  { value: 'silinenler', label: tx('Silinenler') },
];

const pick = <T extends string>(v: string | null, allowed: readonly T[]): T | undefined => (v && (allowed as readonly string[]).includes(v) ? (v as T) : undefined);

function Balances({ to, businessId, onPerson }: { to?: string; businessId?: string; onPerson(id: string): void }) {
  const [includeLeft, setIncludeLeft] = useState(false);
  const balances = useStaffBalances({ to, businessId, includeLeft });
  const data = balances.data;
  return (
    <>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1.5 }} spacing={2}>
        <Typography variant="body2" color="text.secondary">
          {to ? t('{fmtDate} gününe kadarki kayıtlar.', { fmtDate: fmtDate(to) }) : t('Bütün kayıtlar.')}{' '}{t('Kalan = hak ediş − ödeme.')}
        </Typography>
        <FormControlLabel control={<Checkbox checked={includeLeft} onChange={(e) => setIncludeLeft(e.target.checked)} />} label={t('Ayrılanları da göster')} />
      </Stack>
      {balances.isPending && <Loading />}
      <ErrorAlert error={balances.error} />
      {data &&
        (data.rows.length === 0 ? (
          <EmptyState title={t('Kişi yok')} text={t('Yetki alanınızda bu süzgece uyan kişi bulunmuyor.')} />
        ) : (
          <TableContainer component={Card}>
            <Table size="small" aria-label={t('Kişi bakiyeleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Kişi')}</TableCell>
                  <TableCell align="right">{t('Hak ediş')}</TableCell>
                  <TableCell align="right">{t('Ödeme')}</TableCell>
                  <TableCell align="right">{t('Kalan')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t('Son ödeme')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.rows.map((r) => (
                  <TableRow key={r.membershipId} hover>
                    <TableCell>
                      {r.personName}
                      {r.left && (
                        <Typography variant="caption" color="text.secondary" component="span">
                          {' '}
                          {t('(ayrıldı)')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(r.accrued)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(r.paid)}
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: r.balance < 0 ? 'warning.main' : undefined }}>
                      {r.balance < 0 ? t('{fmtMoney} fazla ödendi', { fmtMoney: fmtMoney(-r.balance) }) : fmtMoney(r.balance)}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{r.lastPaymentDate ? fmtDate(r.lastPaymentDate) : '–'}</TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => onPerson(r.membershipId)} aria-label={t('{personName} kayıtlarını aç', { personName: r.personName })}>
                        {t('Kayıtlar')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell sx={{ fontWeight: 600 }}>{t('Toplam')}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(data.totals.accrued)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(data.totals.paid)}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(data.totals.balance)}
                  </TableCell>
                  <TableCell colSpan={2} sx={{ display: { xs: 'none', sm: 'table-cell' } }} />
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        ))}
    </>
  );
}

export function StaffPaymentsPage() {
  const [params, patch] = useUrlFilters();
  const [tapped, setTapped] = useState<RangePreset | null>(null);
  const view = pick<View>(params.get('gorunum'), ['kayitlar', 'bakiyeler', 'silinenler']) ?? 'kayitlar';
  const from = validDay(params.get('from'));
  const to = validDay(params.get('to'));
  const businessId = validId(params.get('isletme'));
  const businesses = useBusinesses();
  const filter: StaffFilter = {
    from: from || undefined,
    to: to || undefined,
    membershipId: validId(params.get('kisi')) || undefined,
    kind: pick<StaffLedgerKind>(params.get('tur'), ['ACCRUAL', 'PAYMENT']),
    category: pick(params.get('kalem'), CATEGORIES),
    method: pick(params.get('sekil'), METHODS),
    bankAccountId: validId(params.get('hesap')) || undefined,
    q: params.get('ara')?.trim() || undefined,
    deleted: view === 'silinenler',
    sort: pick(params.get('sirala'), ['amount', 'person', 'category'] as const),
    dir: pick(params.get('yon'), ['asc'] as const),
    businessId: businessId || undefined,
  };
  // Kişi seçeneklerini listenin kendisi verir (yetki alanındaki kişiler).
  const people = useStaffPayments({ ...filter, membershipId: undefined }).data?.people ?? [];
  const onFilter = (p: Partial<StaffFilter>) => {
    const map: Record<string, string> = { sort: 'sirala', dir: 'yon', membershipId: 'kisi', kind: 'tur', category: 'kalem', method: 'sekil', bankAccountId: 'hesap', q: 'ara' };
    patch(Object.fromEntries(Object.entries(p).map(([k, v]) => [map[k] ?? k, v === undefined ? null : String(v)])));
  };
  const active = shownPreset({ from, to }, tapped);
  const activeCount = ['kisi', 'tur', 'kalem', 'sekil', 'hesap', 'ara', 'isletme'].filter((k) => params.get(k)).length + (from || to ? 1 : 0);
  // k5-finans A13: hazine banka hesabı süzgeci.
  const banks = useStaffBankAccounts(view !== 'bakiyeler').data?.items ?? [];
  const person = people.find((p) => p.membershipId === filter.membershipId);

  return (
    <>
      <PageHeader
        title={t('Personel ödemeleri')}
        subtitle={t('Kişilere yazılan hak edişler (maaş, prim, BES, fazla mesai, yol) ve yapılan ödemeler. Kalan, işletmenin kişiye borcudur.')}
        action={
          <Button component={RouterLink} to={ESTIMATE_PATH} variant="outlined">
            {t('Tahmini maaş')}
          </Button>
        }
      />
      <Tabs value={view} onChange={(_, v: View) => patch({ gorunum: v === 'kayitlar' ? null : v })} sx={{ mb: 2 }} aria-label={t('Görünüm|liste')}>
        {VIEWS.map((v) => (
          <Tab key={v.value} value={v.value} label={t(v.label)} />
        ))}
      </Tabs>

      <Stack direction="row" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap role="group" aria-label={t('Hazır aralıklar')}>
        <Chip label={t('Bütün kayıtlar')} clickable color={!from && !to ? 'primary' : 'default'} variant={!from && !to ? 'filled' : 'outlined'} onClick={() => patch({ from: null, to: null })} />
        {RANGE_PRESETS.map((p) => (
          <Chip key={p.value} label={t(p.label)} clickable color={active === p.value ? 'primary' : 'default'} variant={active === p.value ? 'filled' : 'outlined'} onClick={() => { setTapped(p.value); patch(presetRange(p.value)); }} />
        ))}
      </Stack>
      <FilterRow direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap role="group" aria-label={t('Süzgeçler')}>
        {view !== 'bakiyeler' && (
          <TextField size="small" label={t('Başlangıç')} type="date" value={from} onChange={(e) => patch({ from: validDay(e.target.value) || null })} slotProps={{ inputLabel: { shrink: true } }} />
        )}
        <TextField size="small" label={view === 'bakiyeler' ? t('Bu güne kadar') : t('Bitiş')} type="date" value={to} onChange={(e) => patch({ to: validDay(e.target.value) || null })} slotProps={{ inputLabel: { shrink: true } }} />
        {(businesses.data?.length ?? 0) > 1 && (
          <TextField select size="small" label={t('İşletme')} value={businessId} onChange={(e) => patch({ isletme: e.target.value || null })} sx={{ minWidth: 180 }}>
            <MenuItem value="">{t('Bütün işletmeler')}</MenuItem>
            {(businesses.data ?? []).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {view !== 'bakiyeler' && (
          <>
            <TextField select size="small" label={t('Kişi')} value={person ? person.membershipId : ''} onChange={(e) => patch({ kisi: e.target.value || null })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{t('Bütün kişiler')}</MenuItem>
              {people.map((p) => (
                <MenuItem key={p.membershipId} value={p.membershipId}>
                  {p.personName}
                  {p.left ? ' ' + t('(ayrıldı)') : ''}
                </MenuItem>
              ))}
            </TextField>
            <TextField select size="small" label={t('Tür')} value={filter.kind ?? ''} onChange={(e) => patch({ tur: e.target.value || null })} sx={{ minWidth: 140 }}>
              <MenuItem value="">{t('Hak ediş ve ödeme')}</MenuItem>
              {(['ACCRUAL', 'PAYMENT'] as const).map((k) => (
                <MenuItem key={k} value={k}>
                  {t(KIND_LABEL[k])}
                </MenuItem>
              ))}
            </TextField>
            <TextField select size="small" label={t('Kalem')} value={filter.category ?? ''} onChange={(e) => patch({ kalem: e.target.value || null })} sx={{ minWidth: 150 }}>
              <MenuItem value="">{t('Bütün kalemler')}</MenuItem>
              {CATEGORIES.map((c) => (
                <MenuItem key={c} value={c}>
                  {t(CATEGORY_LABEL[c])}
                </MenuItem>
              ))}
            </TextField>
            <TextField select size="small" label={t('Ödeme şekli')} value={filter.method ?? ''} onChange={(e) => patch({ sekil: e.target.value || null })} sx={{ minWidth: 150 }}>
              <MenuItem value="">{t('Bütün şekiller')}</MenuItem>
              {METHODS.map((m) => (
                <MenuItem key={m} value={m}>
                  {t(METHOD_LABEL[m])}
                </MenuItem>
              ))}
            </TextField>
            {banks.length > 0 && (
              <TextField select size="small" label={t('Ödenen hesap')} value={banks.some((b) => b.id === filter.bankAccountId) ? filter.bankAccountId : ''} onChange={(e) => patch({ hesap: e.target.value || null })} sx={{ minWidth: 170 }}>
                <MenuItem value="">{t('Bütün hesaplar')}</MenuItem>
                {banks.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                    {b.archived ? ' ' + t('(arşivde)') : ''}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField {...KEEP_VISIBLE} size="small" label={t('Ara')} placeholder={t('Kişi, açıklama ya da banka')} value={params.get('ara') ?? ''} onChange={(e) => patch({ ara: e.target.value || null })} slotProps={{ htmlInput: { maxLength: 80 } }} />
            {activeCount > 0 && (
              <Button size="small" onClick={() => patch({ kisi: null, tur: null, kalem: null, sekil: null, hesap: null, ara: null, from: null, to: null, isletme: null })}>
                {t('Süzgeçleri temizle ({n})', { n: activeCount })}
              </Button>
            )}
          </>
        )}
      </FilterRow>
      {from && to && from > to && (
        <Typography color="warning.main" variant="body2" sx={{ mb: 2 }}>
          {t('Başlangıç günü bitişten sonra olamaz.')}
        </Typography>
      )}

      <Box>
        {view === 'bakiyeler' ? (
          <Balances to={filter.to} businessId={filter.businessId} onPerson={(id) => patch({ kisi: id, gorunum: null })} />
        ) : (
          <StaffLedgerList filter={filter} onFilter={onFilter} exportName={person ? `personel-odemeleri_${person.personName}` : 'personel-odemeleri'} />
        )}
      </Box>
    </>
  );
}

export default StaffPaymentsPage;
