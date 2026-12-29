import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import BreakIcon from '@mui/icons-material/FreeBreakfastOutlined';
import ImageIcon from '@mui/icons-material/ImageOutlined';
import TaxIcon from '@mui/icons-material/ReceiptLongOutlined';
import CheckIcon from '@mui/icons-material/CheckCircleOutline';
import MissingIcon from '@mui/icons-material/ErrorOutline';
import { Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, Link, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import type { Business } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can, scopeOf } from '../../lib/permissions';
import { StatTile } from '../../components/ui';
import { useAccountMutation, useBranches, useBusinesses, useMembers } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { SECTORS } from '../auth/SignupPage';
import { BreakTypesDialog } from './BreaksPanel';
import { BusinessLogo, LogoDialog } from './settings/BusinessLogo';
import { TaxCertificateDialog } from './settings/TaxCertificate';
import { BusinessModelSwitch } from './BusinessModelSwitch';
import { hasBranches } from '../../lib/businessModel';
import { businessStaff, invoiceReadiness, invoiceReady, taxNumberProblem } from './businessInsights';
import { t, t as translate, tx } from '../../i18n';
import { fmtNumber } from '../../lib/format';

type Form = {
  name: string;
  legalName: string;
  taxNumber: string;
  taxOffice: string;
  sector: string;
  currency: string;
  /** 54. aşama: şirket türü ve iletişim bilgileri. */
  companyType?: string;
  address?: string;
  city?: string;
  district?: string;
  phone?: string;
  contactEmail?: string;
};
const CURRENCY_NAME: Record<string, string> = { TRY: tx('Türk lirası (TRY)'), EUR: tx('Euro (EUR)'), USD: tx('ABD doları (USD)') };
const currencyName = (code: string) => (CURRENCY_NAME[code] ? t(CURRENCY_NAME[code]) : code);

const EMPTY: Form = { name: '', legalName: '', taxNumber: '', taxOffice: '', sector: '', currency: 'TRY', companyType: '', address: '', city: '', district: '', phone: '', contactEmail: '' };

/** Şirket türleri (54. aşama). */
export const COMPANY_TYPE_LABEL: Record<string, string> = {
  SOLE: tx('Şahıs şirketi'),
  LIMITED: tx('Limited şirket'),
  JOINT_STOCK: tx('Anonim şirket'),
  ORDINARY_PARTNERSHIP: tx('Adi ortaklık'),
  COOPERATIVE: tx('Kooperatif'),
};

function toForm(b: Business): Form {
  return {
    name: b.name,
    legalName: b.legalName ?? '',
    taxNumber: b.taxNumber ?? '',
    taxOffice: b.taxOffice ?? '',
    sector: b.sector ?? '',
    currency: b.currency,
    companyType: b.companyType ?? '',
    address: b.address ?? '',
    city: b.city ?? '',
    district: b.district ?? '',
    phone: b.phone ?? '',
    contactEmail: b.contactEmail ?? '',
  };
}

/** Boş isteğe bağlı alanlar: eklemede gönderilmez, düzenlemede temizlenir (null). */
export function businessBody(f: Form, editing: boolean) {
  const opt = (v: string | undefined) => (v?.trim() ? v.trim() : editing ? null : undefined);
  return {
    name: f.name.trim(),
    legalName: opt(f.legalName),
    taxNumber: opt(f.taxNumber),
    taxOffice: opt(f.taxOffice),
    sector: opt(f.sector),
    currency: f.currency,
    companyType: opt(f.companyType),
    address: opt(f.address),
    city: opt(f.city),
    district: opt(f.district),
    phone: opt(f.phone),
    contactEmail: opt(f.contactEmail),
  };
}

/** İşletme kartındaki iletişim satırı. */
export function businessContactLine(b: Business): string {
  const place = [b.district, b.city].filter(Boolean).join(' / ');
  return [b.companyType ? t(COMPANY_TYPE_LABEL[b.companyType]) : null, b.address, place || null, b.phone, b.contactEmail].filter(Boolean).join(' · ');
}

export function BusinessesPage() {
  const { data: access } = useAccess();
  const businesses = useBusinesses();
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const members = useMembers(can(access, 'MEMBER_VIEW'));
  const navigate = useNavigate();
  const list = businesses.data ?? [];
  const staffOf = (id: string) => (members.data && branches.data ? businessStaff(id, branches.data, members.data) : undefined);
  const tiles = useMemo(() => {
    const staff = members.data && branches.data ? list.reduce((a, b) => a + businessStaff(b.id, branches.data!, members.data!), 0) : undefined;
    return { branches: branches.data?.length, staff, missing: list.filter((b) => !invoiceReady(b)) };
  }, [list, branches.data, members.data]);
  const [editing, setEditing] = useState<Business | 'new' | null>(null);
  const [breakTypesOf, setBreakTypesOf] = useState<Business | null>(null);
  const [taxOf, setTaxOf] = useState<Business | null>(null);
  const [params, setParams] = useSearchParams();
  const logoOf = params.get('logo');
  const setLogoOf = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('logo', id);
    else next.delete('logo');
    setParams(next, { replace: true });
  };
  const logoBusiness = logoOf ? list.find((b) => b.id === logoOf) : undefined;
  const canCreate = scopeOf(access, 'BUSINESS_CREATE') === 'ACCOUNT';
  const canUpdate = can(access, 'BUSINESS_UPDATE');
  // Tek işletmede işletme ve şube tek girişte; yeni işletme ve şube sayısı gösterilmez.
  const single = !hasBranches(access);

  return (
    <>
      <PageHeader
        title={single ? t('İşletme bilgileri') : t('İşletmeler')}
        subtitle={single ? t('İşletmenizin adı, vergi ve iletişim bilgileri.') : t('Her işletmenin kendi şubeleri, vergi bilgileri ve ekibi olur.')}
        action={
          <Stack direction="row" spacing={1} alignItems="center">
            <BusinessModelSwitch />
            {canCreate && !single && (
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                {t('İşletme ekle')}
              </Button>
            )}
          </Stack>
        }
      />
      <ErrorAlert error={businesses.error} />
      {businesses.isPending ? (
        <Loading />
      ) : businesses.data?.length === 0 ? (
        <EmptyState title={t('Görebildiğiniz bir işletme yok')} />
      ) : (
        <>
        <Grid container spacing={2} sx={{ mb: 2 }} data-tour="c-isletme-ozet">
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('İşletme')} value={list.length} note={[...new Set(list.map((b) => b.sector).filter(Boolean))].join(', ') || t('Sektör seçilmedi')} />
          </Grid>
          {tiles.branches !== undefined && !single && (
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Şube')} value={tiles.branches} note={list.length ? t('İşletme başına {n}', { n: fmtNumber(Math.round((tiles.branches / list.length) * 10) / 10, 1) }) : undefined} />
            </Grid>
          )}
          {tiles.staff !== undefined && (
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Ekip')} value={tiles.staff} note={t('Sahip dışındaki etkin kişiler')} />
            </Grid>
          )}
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile
              label={t('Fatura bilgisi')}
              value={`${list.length - tiles.missing.length}/${list.length}`}
              trend={tiles.missing.length ? 'bad' : 'good'}
              change={tiles.missing.length ? translate('{isletmeler} eksik', { isletmeler: tiles.missing.map((b) => b.name).join(', ') }) : translate('Hepsi tamam')}
              note={t('e-Arşiv faturası için unvan, vergi dairesi ve numara')}
            />
          </Grid>
        </Grid>
        <Grid container spacing={2} data-tour="c-isletme-kartlar">
          {businesses.data?.map((b) => {
            const own = branches.data?.filter((br) => br.businessId === b.id);
            const count = own?.length;
            const staff = staffOf(b.id);
            const checks = invoiceReadiness(b);
            return (
              <Grid key={b.id} size={{ xs: 12, sm: 6, lg: 4 }}>
                <Card component="section" aria-label={t('{name} işletmesi', { name: b.name })} sx={{ height: '100%' }}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ minWidth: 0 }}>
                        <BusinessLogo business={b} />
                        <Typography variant="h6" component="h2">
                          {b.name}
                        </Typography>
                      </Stack>
                      <Stack direction="row">
                        <Tooltip title={t('Vergi levhası')}>
                          <IconButton size="small" onClick={() => setTaxOf(b)} aria-label={t('{name} vergi levhası', { name: b.name })}>
                            <TaxIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      {canUpdate && (
                        <Stack direction="row">
                          <Tooltip title={t('Logo')}>
                            <IconButton size="small" onClick={() => setLogoOf(b.id)} aria-label={t('{name} logosu', { name: b.name })}>
                              <ImageIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={t('Mola türleri')}>
                            <IconButton size="small" onClick={() => setBreakTypesOf(b)} aria-label={t('{name} mola türleri', { name: b.name })}>
                              <BreakIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title={t('Düzenle')}>
                            <IconButton size="small" onClick={() => setEditing(b)} aria-label={t('{name} düzenle', { name: b.name })}>
                              <EditIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      )}
                      </Stack>
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 1 }}>
                      {b.sector && <Chip size="small" label={b.sector} />}
                      {count !== undefined && !single && <Chip size="small" variant="outlined" label={t('{count} şube', { count })} />}
                      {staff !== undefined && <Chip size="small" variant="outlined" label={t('{staff} kişi', { staff })} />}
                      {b.currency !== 'TRY' && <Chip size="small" variant="outlined" label={b.currency} />}
                    </Stack>
                    {own && own.length > 0 && (
                      <Typography variant="body2" sx={{ mt: 1.5 }}>
                        {own.slice(0, 4).map((br, i) => (
                          <Box component="span" key={br.id}>
                            {i > 0 && ', '}
                            <Link component="button" type="button" onClick={() => navigate('/panel/subeler')} sx={{ verticalAlign: 'baseline' }}>
                              {br.name}
                            </Link>
                          </Box>
                        ))}
                        {own.length > 4 && ` ${t('ve {n} şube daha', { n: own.length - 4 })}`}
                      </Typography>
                    )}
                    {(b.legalName || b.taxNumber) && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                        {[b.legalName, b.taxOffice && b.taxNumber ? `${b.taxOffice} VD · ${b.taxNumber}` : b.taxNumber].filter(Boolean).join(' · ')}
                      </Typography>
                    )}
                    {businessContactLine(b) && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {businessContactLine(b)}
                      </Typography>
                    )}
                    <Box component="ul" aria-label={t('{name} fatura bilgisi', { name: b.name })} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1.5 }}>
                      {checks.map((c) => (
                        <Stack component="li" key={c.label} direction="row" spacing={0.75} alignItems="center">
                          {c.done ? <CheckIcon fontSize="small" color="success" /> : <MissingIcon fontSize="small" color="warning" />}
                          <Typography variant="body2" color={c.done ? 'text.secondary' : 'text.primary'}>
                            {c.label}
                            {c.done ? '' : ` ${t('eksik')}`}
                          </Typography>
                        </Stack>
                      ))}
                    </Box>
                    {canUpdate && checks.some((c) => !c.done) && (
                      <Button size="small" sx={{ mt: 1 }} onClick={() => setEditing(b)} aria-label={t('{name} eksik bilgileri tamamla', { name: b.name })}>
                        {t('Eksikleri tamamla')}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            );
          })}
        </Grid>
        </>
      )}
      {editing && <BusinessDialog business={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {canUpdate && logoBusiness && <LogoDialog business={logoBusiness} onClose={() => setLogoOf(null)} />}
      {taxOf && <TaxCertificateDialog business={list.find((b) => b.id === taxOf.id) ?? taxOf} canUpdate={canUpdate} onClose={() => setTaxOf(null)} />}
      {breakTypesOf && <BreakTypesDialog businessId={breakTypesOf.id} businessName={breakTypesOf.name} onClose={() => setBreakTypesOf(null)} />}
    </>
  );
}

function BusinessDialog({ business, onClose }: { business: Business | null; onClose(): void }) {
  const [confirmCurrency, setConfirmCurrency] = useState(false);
  // Yeni işletme lirayla açılır; önceden başka birimle açılmış olan kendi biriminde kalır ya da liraya döner.
  const currencies = [...new Set([business?.currency ?? 'TRY', 'TRY'])];
  const [f, setF] = useState<Form>(business ? toForm(business) : EMPTY);
  const save = useAccountMutation<Form>(
    (api, form) => (business ? api.patch(`/businesses/${business.id}`, businessBody(form, true)) : api.post('/businesses', businessBody(form, false))),
    // Ad başlıkta ve hesap seçicide de görünür; onlar da tazelenir.
    ['businesses', 'branches', 'access', 'me'],
  );
  const taxProblem = taxNumberProblem(f.taxNumber);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (save.isPending || f.name.trim().length < 2) return;
    if (business && business.currency !== f.currency) return setConfirmCurrency(true);
    save.mutate(f, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{business ? t('İşletmeyi düzenle') : t('Yeni işletme')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label={t('İşletme adı')} value={f.name} onChange={set('name')} autoFocus />
            <TextField select label={t('Sektör')} value={f.sector} onChange={set('sector')}>
              <MenuItem value="">{t('Seçilmedi')}</MenuItem>
              {[...new Set([...SECTORS, ...(f.sector ? [f.sector] : [])])].map((s) => (
                <MenuItem key={s} value={s}>
                  {s}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={t('Ticari unvan')} value={f.legalName} onChange={set('legalName')} helperText={t('Faturada görünen tam unvan, örn. Yılmaz Gıda Ltd. Şti.')} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('Vergi dairesi')} value={f.taxOffice} onChange={set('taxOffice')} />
              <TextField
                label={t('Vergi numarası')}
                value={f.taxNumber}
                onChange={set('taxNumber')}
                inputProps={{ inputMode: 'numeric', maxLength: 20 }}
                error={!!taxProblem}
                helperText={taxProblem ?? t('Şahıs şirketinde T.C. kimlik numarası')}
              />
            </Stack>
            <TextField select label={t('Şirket türü')} value={f.companyType ?? ''} onChange={set('companyType')}>
              <MenuItem value="">{t('Seçilmedi')}</MenuItem>
              {Object.entries(COMPANY_TYPE_LABEL).map(([k, v]) => (
                <MenuItem key={k} value={k}>
                  {t(v)}
                </MenuItem>
              ))}
            </TextField>
            <TextField label={t('Adres')} value={f.address ?? ''} onChange={set('address')} multiline minRows={2} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('İlçe')} value={f.district ?? ''} onChange={set('district')} fullWidth />
              <TextField label={t('İl')} value={f.city ?? ''} onChange={set('city')} fullWidth />
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('Telefon')} type="tel" value={f.phone ?? ''} onChange={set('phone')} fullWidth />
              <TextField label={t('İletişim e-postası')} type="email" value={f.contactEmail ?? ''} onChange={set('contactEmail')} fullWidth />
            </Stack>
            {currencies.length > 1 ? (
              <TextField select label={t('Para birimi')} value={f.currency} onChange={set('currency')}>
                {currencies.map((c) => (
                  <MenuItem key={c} value={c}>
                    {currencyName(c)}
                  </MenuItem>
                ))}
              </TextField>
            ) : (
              <TextField label={t('Para birimi')} value={currencyName('TRY')} slotProps={{ input: { readOnly: true } }} />
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || f.name.trim().length < 2}>
            {t('Kaydet')}
          </Button>
        </DialogActions>
      </form>
      {business && confirmCurrency && (
        <ConfirmDialog
          open
          title={t('Para birimi değişsin mi?')}
          text={t('{old} → {next}. Eski satışlar eski para biriminde kalır. Tutarlar çevrilmez. İki dönemi kapsayan raporlarda tek toplam gösterilmez. Tanımlı döviz kurları kapanır; yeniden girmeniz gerekir.', { old: business.currency, next: f.currency })}
          confirmLabel={t('Kaydet')}
          onClose={() => setConfirmCurrency(false)}
          onConfirm={() => {
            setConfirmCurrency(false);
            save.mutate(f, { onSuccess: onClose });
          }}
        />
      )}
    </Dialog>
  );
}
