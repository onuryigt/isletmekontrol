/**
 * Anlaşmalı şirketler (kurumsal yemek): satış ekranı carisine bağlı şirket
 * kartları, çalışan kartları (kart/sicil kodu), aylık kullanım ve limit
 * doluluğu, ay sonu ekstresi (Excel, PDF). Harcama satış ekranında cari
 * ödemesinde çalışan koduyla yazılır; borç şirketin carisinde durur.
 */
import AddIcon from '@mui/icons-material/Add';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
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
  useMediaQuery,
  type Theme,
} from '@mui/material';
import { type ChangeEvent, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, errorText, Loading, PageHeader } from '../../../components/common';
import {
  addMonths,
  CONTRACT_STATE,
  CORPORATE_INVALIDATE,
  type CorporateCompany,
  type CorporateEmployee,
  type EmployeeRole,
  fillTone,
  monthLabel,
  type OverLimit,
  parsePercent,
  parseTl,
  percentText,
  subsidyLabel,
  type SubsidyType,
  tlText,
  useCorporateDetail,
  useCorporateList,
  useCorporateUsage,
} from '../../../lib/corporate';
import { saveBlob } from '../../../lib/download';
import { fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { CorporateTrend } from './CorporateTrend';
import { BusinessSelect, useLedgerBranches } from './ledgerCommon';
import { currentLocale, t as translate } from '../../../i18n';

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const useNarrow = () => useMediaQuery((t: Theme) => t.breakpoints.down('md'));

/** Kullanım / limit ve doluluk çubuğu. */
export function FillBar({ used, limit, fill, label }: { used: number; limit: number | null; fill: number | null; label: string }) {
  return (
    <Box sx={{ minWidth: 140 }}>
      <Typography variant="body2">
        {fmtMoney(used)}
        <Typography component="span" variant="body2" color="text.secondary">
          {limit !== null ? ` / ${fmtMoney(limit)}` : translate(' · limitsiz')}
        </Typography>
      </Typography>
      {fill !== null && (
        <Stack direction="row" spacing={1} alignItems="center">
          <LinearProgress
            variant="determinate"
            value={Math.min(100, fill)}
            color={fillTone(fill) === 'inherit' ? 'primary' : (fillTone(fill) as 'success' | 'warning' | 'error')}
            sx={{ flex: 1, height: 6, borderRadius: 3 }}
            aria-label={translate('{label} limit doluluğu yüzde {fill}', { label, fill })}
          />
          <Typography variant="caption" color={fill > 100 ? 'error' : 'text.secondary'}>
            %{fill.toLocaleString(currentLocale())}
          </Typography>
        </Stack>
      )}
    </Box>
  );
}

function StatementButtons({ companyId, month, title }: { companyId: string; month: string; title: string }) {
  const { api } = useSession();
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (format: 'xlsx' | 'pdf') => {
    setBusy(format);
    setError(null);
    try {
      const out = await api.download(`/finance/corporate/companies/${companyId}/statement?month=${month}&format=${format}`, `kurumsal-ekstre-${month}.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Stack spacing={0.5}>
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy !== null} onClick={() => run('xlsx')} aria-label={translate('{title} {ay} ekstresini Excel olarak indir', { title, ay: monthLabel(month) })}>
          {busy === 'xlsx' ? translate('Hazırlanıyor') : translate('Ekstre (Excel)')}
        </Button>
        <Button size="small" disabled={busy !== null} onClick={() => run('pdf')} aria-label={translate('{title} {ay} ekstresini PDF olarak indir', { title, ay: monthLabel(month) })}>
          {busy === 'pdf' ? translate('Hazırlanıyor') : 'PDF'}
        </Button>
      </Stack>
      {error && (
        <Alert severity="error" sx={{ py: 0 }}>
          {error}
        </Alert>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Şirket formu
// ---------------------------------------------------------------------------

function CompanyDialog({ company, businessId, onClose }: { company: CorporateCompany | null; businessId: string; onClose(): void }) {
  const fullScreen = useMediaQuery((t: Theme) => t.breakpoints.down('sm'));
  const [f, setF] = useState({
    title: company?.title ?? '',
    taxId: company?.taxId ?? '',
    taxOffice: company?.taxOffice ?? '',
    contactName: company?.contactName ?? '',
    contactPhone: company?.contactPhone ?? '',
    contactEmail: company?.contactEmail ?? '',
    contractStart: company?.contractStart ?? '',
    contractEnd: company?.contractEnd ?? '',
    monthlyLimit: tlText(company?.monthlyLimit),
    employeeMonthlyLimit: tlText(company?.employeeMonthlyLimit),
    dailyMealLimit: company?.dailyMealLimit ? String(company.dailyMealLimit) : '',
    subsidyType: (company?.subsidyType ?? 'NONE') as SubsidyType,
    subsidyValue: company ? (company.subsidyType === 'PERCENT' ? percentText(company.subsidyValue) : company.subsidyType === 'FIXED' ? tlText(company.subsidyValue) : '') : '',
    maxEmployees: company?.maxEmployees ? String(company.maxEmployees) : '',
    maxPerMeal: tlText(company?.maxPerMeal),
    earnPoints: company?.earnPoints ?? true,
    overLimit: (company?.overLimit ?? 'APPROVAL') as OverLimit,
    active: company?.active ?? true,
    note: company?.note ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: k === 'active' || k === 'earnPoints' ? e.target.checked : e.target.value });
  // Yeni kartta sunucunun bu alanları bildiği görülemez; yalnız doldurulan gönderilir.
  const extra = !company || company.maxEmployees !== undefined;
  const save = useAccountMutation((api, body: Record<string, unknown>) => (company ? api.patch(`/finance/corporate/companies/${company.id}`, body) : api.post('/finance/corporate/companies', { businessId, ...body })), CORPORATE_INVALIDATE);

  const submit = () => {
    const monthlyLimit = parseTl(f.monthlyLimit);
    const employeeMonthlyLimit = parseTl(f.employeeMonthlyLimit);
    const daily = f.dailyMealLimit.trim() ? Number(f.dailyMealLimit) : null;
    const subsidyValue = f.subsidyType === 'PERCENT' ? parsePercent(f.subsidyValue) : f.subsidyType === 'FIXED' ? parseTl(f.subsidyValue) : 0;
    const maxPerMeal = parseTl(f.maxPerMeal);
    const maxEmployees = f.maxEmployees.trim() ? Number(f.maxEmployees) : null;
    if (!f.title.trim()) return setError(translate('Şirket ünvanını yazın.'));
    if (f.taxId && !/^\d{10,11}$/.test(f.taxId.trim())) return setError(translate('Vergi no 10 (VKN) ya da 11 (TCKN) haneli olmalı.'));
    if (Number.isNaN(monthlyLimit) || Number.isNaN(employeeMonthlyLimit)) return setError(translate('Limitleri tutar olarak yazın (ör. 15000 ya da 15.000,00).'));
    if (daily !== null && (!Number.isInteger(daily) || daily < 1 || daily > 20)) return setError(translate('Günlük öğün sınırı 1 ile 20 arasında olmalı.'));
    if (maxEmployees !== null && (!Number.isInteger(maxEmployees) || maxEmployees < 1 || maxEmployees > 5000)) return setError(translate('Çalışan sayısı sınırı 1 ile 5000 arasında olmalı.'));
    if (Number.isNaN(maxPerMeal) || maxPerMeal === 0) return setError(translate('Öğün başına en çok tutarı sıfırdan büyük yazın.'));
    if (f.subsidyType !== 'NONE' && (subsidyValue === null || Number.isNaN(subsidyValue))) return setError(f.subsidyType === 'PERCENT' ? translate('Şirketin karşıladığı oranı %0,01 ile %100 arasında yazın.') : translate('Şirketin karşıladığı tutarı yazın.'));
    if (f.contractStart && f.contractEnd && f.contractEnd < f.contractStart) return setError(translate('Sözleşme bitişi başlangıçtan önce olamaz.'));
    setError(null);
    save.mutate(
      {
        title: f.title.trim(),
        taxId: f.taxId.trim() || null,
        taxOffice: f.taxOffice.trim() || null,
        contactName: f.contactName.trim() || null,
        contactPhone: f.contactPhone.trim() || null,
        contactEmail: f.contactEmail.trim() || null,
        contractStart: f.contractStart || null,
        contractEnd: f.contractEnd || null,
        monthlyLimit,
        employeeMonthlyLimit,
        dailyMealLimit: daily,
        subsidyType: f.subsidyType,
        subsidyValue: subsidyValue ?? 0,
        overLimit: f.overLimit,
        active: f.active,
        note: f.note.trim() || null,
        ...(company
          ? extra && { maxEmployees, maxPerMeal, earnPoints: f.earnPoints }
          : { ...(maxEmployees !== null && { maxEmployees }), ...(maxPerMeal !== null && { maxPerMeal }), ...(!f.earnPoints && { earnPoints: false }) }),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth fullScreen={fullScreen} aria-labelledby="corporate-company-title">
      <DialogTitle id="corporate-company-title">{company ? translate('Şirketi düzenle') : translate('Anlaşmalı şirket ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Ünvan')} value={f.title} onChange={set('title')} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 160 } }} helperText={company ? translate('Cari: {ad}', { ad: company.partyName ?? '—' }) : translate('Bu adla satış ekranında kullanılabilen bir cari kart açılır.')} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={translate('Vergi no')} value={f.taxId} onChange={set('taxId')} fullWidth slotProps={{ htmlInput: { maxLength: 11, inputMode: 'numeric' } }} />
            <TextField size="small" label={translate('Vergi dairesi')} value={f.taxOffice} onChange={set('taxOffice')} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          </Stack>
          <Typography variant="subtitle2">{translate('İletişim kişisi')}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={translate('Ad soyad')} value={f.contactName} onChange={set('contactName')} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
            <TextField size="small" label={translate('Telefon')} value={f.contactPhone} onChange={set('contactPhone')} fullWidth slotProps={{ htmlInput: { maxLength: 30, inputMode: 'tel' } }} />
          </Stack>
          <TextField size="small" label={translate('E-posta')} type="email" value={f.contactEmail} onChange={set('contactEmail')} fullWidth slotProps={{ htmlInput: { maxLength: 254 } }} />
          <Typography variant="subtitle2">{translate('Sözleşme ve limitler')}</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={translate('Sözleşme başlangıcı')} type="date" value={f.contractStart} onChange={set('contractStart')} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
            <TextField size="small" label={translate('Sözleşme bitişi')} type="date" value={f.contractEnd} onChange={set('contractEnd')} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={translate('Aylık şirket limiti (₺)')} value={f.monthlyLimit} onChange={set('monthlyLimit')} fullWidth helperText={translate('Boş: limitsiz')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
            <TextField size="small" label={translate('Çalışan başı aylık limit (₺)')} value={f.employeeMonthlyLimit} onChange={set('employeeMonthlyLimit')} fullWidth helperText={translate('Çalışan kartında ezilebilir')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={translate('Günlük öğün sınırı')} value={f.dailyMealLimit} onChange={set('dailyMealLimit')} fullWidth helperText={translate('İsteğe bağlı; adisyon başına bir öğün')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }} />
            <TextField select size="small" label={translate('Limit aşılınca')} value={f.overLimit} onChange={set('overLimit')} fullWidth>
              <MenuItem value="APPROVAL">{translate('Cari yetkilisinin PIN onayıyla geçer')}</MenuItem>
              <MenuItem value="REJECT">{translate('Reddedilir')}</MenuItem>
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label={translate('Şirketin karşıladığı')} value={f.subsidyType} onChange={set('subsidyType')} fullWidth>
              <MenuItem value="NONE">{translate('Tamamı')}</MenuItem>
              <MenuItem value="PERCENT">{translate('Oran (%)')}</MenuItem>
              <MenuItem value="FIXED">{translate('Öğün başı tutar (₺)')}</MenuItem>
            </TextField>
            {f.subsidyType !== 'NONE' && (
              <TextField size="small" label={f.subsidyType === 'PERCENT' ? translate('Oran (%)') : translate('Tutar (₺)')} value={f.subsidyValue} onChange={set('subsidyValue')} fullWidth helperText={translate('Kalanı çalışan başka yöntemle öder')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
            )}
          </Stack>
          {extra && (
            <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField size="small" label={translate('Öğün başına en çok tutar (₺)')} value={f.maxPerMeal} onChange={set('maxPerMeal')} fullWidth helperText={translate('Bir adisyonda çalışan başına şirkete yazılır; üstünü çalışan öder. Boş: sınırsız')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <TextField size="small" label={translate('En çok çalışan sayısı')} value={f.maxEmployees} onChange={set('maxEmployees')} fullWidth helperText={translate('Yalnız etkin kartlar sayılır. Boş: sınırsız')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
              </Stack>
              <FormControlLabel control={<Checkbox checked={f.earnPoints} onChange={set('earnPoints')} />} label={translate('Şirketin ödediği tutar da çalışana puan kazandırsın')} />
            </>
          )}
          <TextField size="small" label={translate('Not')} value={f.note} onChange={set('note')} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          <FormControlLabel control={<Checkbox checked={f.active} onChange={set('active')} />} label={translate('Anlaşma etkin')} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Çalışan formu
// ---------------------------------------------------------------------------

function EmployeeDialog({ companyId, employee, extra, onClose }: { companyId: string; /** Sunucu e-posta ve görev alanlarını biliyor. */ extra: boolean; employee: CorporateEmployee | null; onClose(): void }) {
  const [fullName, setFullName] = useState(employee?.fullName ?? '');
  const [code, setCode] = useState(employee?.code ?? '');
  const [limit, setLimit] = useState(tlText(employee?.monthlyLimit));
  const [active, setActive] = useState(employee?.active ?? true);
  const [email, setEmail] = useState(employee?.email ?? '');
  const [role, setRole] = useState<EmployeeRole>(employee?.role ?? 'EMPLOYEE');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => (employee ? api.patch(`/finance/corporate/employees/${employee.id}`, body) : api.post(`/finance/corporate/companies/${companyId}/employees`, body)), CORPORATE_INVALIDATE);
  const submit = () => {
    const monthlyLimit = parseTl(limit);
    if (!fullName.trim()) return setError(translate('Çalışanın adını yazın.'));
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(code.replace(/\s+/g, ''))) return setError(translate('Kod 2-40 karakter olmalı; yalnız harf, rakam, nokta, tire ve alt çizgi.'));
    if (extra && email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) return setError(translate('E-posta adresini kontrol edin.'));
    if (Number.isNaN(monthlyLimit)) return setError(translate('Limiti tutar olarak yazın.'));
    setError(null);
    save.mutate({ fullName: fullName.trim(), code: code.replace(/\s+/g, ''), monthlyLimit, active, ...(extra && { email: email.trim() || null, role }) }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="corporate-employee-title">
      <DialogTitle id="corporate-employee-title">{employee ? translate('Çalışanı düzenle') : translate('Çalışan ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Ad soyad')} value={fullName} onChange={(e) => setFullName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label={translate('Kart / sicil kodu')} value={code} onChange={(e) => setCode(e.target.value)} required fullWidth helperText={translate('Satış ekranında okutulur ya da yazılır; işletmede benzersiz.')} slotProps={{ htmlInput: { maxLength: 40, autoComplete: 'off' } }} />
          <TextField size="small" label={translate('Aylık kişisel limit (₺)')} value={limit} onChange={(e) => setLimit(e.target.value)} fullWidth helperText={translate('Boş: şirketin çalışan başı limiti geçerli')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          {extra && (
            <>
              <TextField size="small" type="email" label={translate('E-posta')} value={email} onChange={(e) => setEmail(e.target.value)} fullWidth helperText={translate('İsteğe bağlı; müşteri uygulamasındaki hesabıyla eşleşir.')} slotProps={{ htmlInput: { maxLength: 254, autoComplete: 'off' } }} />
              <TextField select size="small" label={translate('Şirketteki görevi')} value={role} onChange={(e) => setRole(e.target.value as EmployeeRole)} fullWidth helperText={translate('Yalnız bilgi içindir, programda yetki vermez.')}>
                <MenuItem value="EMPLOYEE">{translate('Çalışan')}</MenuItem>
                <MenuItem value="MANAGER">{translate('Yemek işini yürüten')}</MenuItem>
              </TextField>
            </>
          )}
          <FormControlLabel control={<Checkbox checked={active} onChange={(e) => setActive(e.target.checked)} />} label={translate('Kart etkin')} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Şirket ayrıntısı: çalışanlar ve aylık kullanım
// ---------------------------------------------------------------------------

/** Görev, e-posta ve müşteri uygulaması durumu; hiçbiri yoksa satır açılmaz. */
function EmployeeNote({ e }: { e: CorporateEmployee }) {
  const parts = [e.role === 'MANAGER' ? translate('Yemek işini yürüten') : null, e.email || null, e.app === 'VERIFIED' ? translate('uygulamada doğrulanmış') : e.app === 'UNVERIFIED' ? translate('uygulamada doğrulanmamış') : null].filter(Boolean);
  if (!parts.length) return null;
  return (
    <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
      {parts.join(' · ')}
    </Typography>
  );
}

function CompanyDetailDialog({ id, month, onClose, onEdit }: { id: string; month: string; onClose(): void; onEdit(c: CorporateCompany): void }) {
  const fullScreen = useMediaQuery((t: Theme) => t.breakpoints.down('sm'));
  const narrow = useNarrow();
  const [tab, setTab] = useState<'employees' | 'months'>('employees');
  const [editing, setEditing] = useState<CorporateEmployee | 'new' | null>(null);
  const detail = useCorporateDetail(id, month);
  const d = detail.data;
  const c = d?.company;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={fullScreen} aria-labelledby="corporate-detail-title">
      <DialogTitle id="corporate-detail-title">{c?.title ?? translate('Anlaşmalı şirket')}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading />}
        <ErrorAlert error={detail.error} onRetry={() => detail.refetch()} />
        {d && c && (
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
              <Stack spacing={0.5}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Chip size="small" label={translate(CONTRACT_STATE[c.contractState].label)} color={CONTRACT_STATE[c.contractState].color} />
                  <Typography variant="body2" color="text.secondary">
                    {subsidyLabel(c, fmtMoney)} · {c.overLimit === 'REJECT' ? translate('Limit aşımı reddedilir') : translate('Limit aşımı onayla')}
                  </Typography>
                </Stack>
                <Typography variant="body2">
                  {translate('Cari bakiye:')}{' '}<strong>{fmtMoney(c.balance)}</strong>{' '}
                  <Button size="small" component={RouterLink} to={`/panel/finans/cariler/${c.partyId}`}>
                    {translate('Cari kartı')}
                  </Button>
                </Typography>
              </Stack>
              <StatementButtons companyId={c.id} month={d.month} title={c.title} />
            </Stack>
            <FillBar used={c.used} limit={c.monthlyLimit} fill={c.fill} label={translate('{ay} şirket', { ay: monthLabel(d.month) })} />
            {(c.maxPerMeal != null || c.earnPoints === false) && (
              <Typography variant="body2" color="text.secondary">
                {[c.maxPerMeal != null ? translate('Öğün başına en çok {tutar}', { tutar: fmtMoney(c.maxPerMeal) }) : null, c.earnPoints === false ? translate('Şirketin payı puan kazandırmaz') : null].filter(Boolean).join(' · ')}
              </Typography>
            )}
            {c.maxEmployees != null && c.activeEmployees > c.maxEmployees ? (
              <Alert severity="warning">{translate('{n} etkin çalışan var, anlaşma en çok {sinir} kişilik. Yeni çalışan eklemek için ayrılanları pasif yapın ya da sınırı artırın.', { n: c.activeEmployees, sinir: c.maxEmployees })}</Alert>
            ) : (
              c.maxEmployees != null && (
                <Typography variant="body2" color="text.secondary">
                  {translate('{n} / {sinir} etkin çalışan', { n: c.activeEmployees, sinir: c.maxEmployees })}
                </Typography>
              )
            )}
            <Tabs value={tab} onChange={(_, v) => setTab(v)} aria-label={translate('Şirket ayrıntısı')}>
              <Tab value="employees" label={translate('Çalışanlar ({n})', { n: d.employees.length })} />
              <Tab value="months" label={translate('Aylık kullanım')} />
            </Tabs>
            {tab === 'employees' && (
              <Stack spacing={1.5}>
                {d.canManage && (
                  <Box>
                    <Button startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                      {translate('Çalışan ekle')}
                    </Button>
                  </Box>
                )}
                {d.employees.length === 0 ? (
                  <EmptyState title={translate('Henüz çalışan yok')} text={translate('Çalışanı kart ya da sicil koduyla ekleyin; satış ekranında bu kodla cariye yazılır.')} />
                ) : narrow ? (
                  <Stack spacing={1}>
                    {d.employees.map((e) => (
                      <Card key={e.id} variant="outlined">
                        <CardContent sx={{ pb: 1 }}>
                          <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                            <Typography fontWeight={600}>{e.fullName}</Typography>
                            {!e.active && <Chip size="small" label={translate('Pasif')} />}
                          </Stack>
                          <Typography variant="caption" color="text.secondary">
                            {translate('Kod')}{' '}{e.code} · {translate('{n} öğün', { n: e.meals })}{e.usesCompanyLimit ? ` · ${translate('şirket limiti')}` : ''}
                          </Typography>
                          <EmployeeNote e={e} />
                          <FillBar used={e.used} limit={e.effectiveLimit} fill={e.fill} label={e.fullName} />
                        </CardContent>
                        {d.canManage && (
                          <CardActions>
                            <Button size="small" onClick={() => setEditing(e)} aria-label={translate('{fullName} çalışanını düzenle', { fullName: e.fullName })}>
                              {translate('Düzenle')}
                            </Button>
                          </CardActions>
                        )}
                      </Card>
                    ))}
                  </Stack>
                ) : (
                  <TableContainer component={Card} variant="outlined">
                    <Table size="small" aria-label={translate('Çalışanlar')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{translate('Çalışan')}</TableCell>
                          <TableCell>{translate('Kod')}</TableCell>
                          <TableCell align="right">{translate('Öğün')}</TableCell>
                          <TableCell>{translate('Kullanım / limit')}</TableCell>
                          <TableCell />
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {d.employees.map((e) => (
                          <TableRow key={e.id} hover sx={{ opacity: e.active ? 1 : 0.6 }}>
                            <TableCell>
                              {e.fullName}
                              {!e.active && <Chip size="small" label={translate('Pasif')} sx={{ ml: 1 }} />}
                              <EmployeeNote e={e} />
                            </TableCell>
                            <TableCell>{e.code}</TableCell>
                            <TableCell align="right">{e.meals}</TableCell>
                            <TableCell>
                              <FillBar used={e.used} limit={e.effectiveLimit} fill={e.fill} label={e.fullName} />
                              {e.usesCompanyLimit && e.effectiveLimit !== null && (
                                <Typography variant="caption" color="text.secondary">
                                  {translate('Şirket limiti')}
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell align="right">
                              {d.canManage && (
                                <Button size="small" onClick={() => setEditing(e)} aria-label={translate('{fullName} çalışanını düzenle', { fullName: e.fullName })}>
                                  {translate('Düzenle')}
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </Stack>
            )}
            {tab === 'months' && (
              <TableContainer component={Card} variant="outlined">
                <Table size="small" aria-label={translate('Aylık kullanım')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Ay')}</TableCell>
                      <TableCell>{translate('Kullanım / limit')}</TableCell>
                      <TableCell align="right">{translate('Öğün')}</TableCell>
                      <TableCell align="right">{translate('Çalışan')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {[...d.months].reverse().map((m) => (
                      <TableRow key={m.month}>
                        <TableCell>{monthLabel(m.month)}</TableCell>
                        <TableCell>
                          <FillBar used={m.used} limit={m.limit} fill={m.fill} label={monthLabel(m.month)} />
                        </TableCell>
                        <TableCell align="right">{m.meals}</TableCell>
                        <TableCell align="right">{m.employees}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {c && d?.canManage && <Button onClick={() => onEdit(c)}>{translate('Şirketi düzenle')}</Button>}
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
      {editing && <EmployeeDialog key={editing === 'new' ? 'new' : editing.id} companyId={id} extra={c?.maxEmployees !== undefined} employee={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Şirket × ay kullanım tablosu
// ---------------------------------------------------------------------------

function UsageMatrix({ businessId, month }: { businessId: string; month: string }) {
  const from = addMonths(month, -5);
  const usage = useCorporateUsage(businessId, from, month);
  const u = usage.data;
  if (usage.isPending) return <Loading rows={2} />;
  if (usage.error) return <ErrorAlert error={usage.error} onRetry={() => usage.refetch()} />;
  if (!u || u.items.length === 0) return <EmptyState title={translate('Son altı ayda kullanım yok')} />;
  const titles = [...new Map(u.items.map((i) => [i.companyId, i.title])).entries()];
  return (
    <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small" aria-label={translate('Şirket ve ay bazında kullanım')}>
        <TableHead>
          <TableRow>
            <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>{translate('Şirket')}</TableCell>
            {u.months.map((m) => (
              <TableCell key={m} align="right" sx={{ whiteSpace: 'nowrap' }}>
                {monthLabel(m)}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {titles.map(([id, title]) => (
            <TableRow key={id}>
              <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper' }}>{title}</TableCell>
              {u.months.map((m) => {
                const cell = u.items.find((i) => i.companyId === id && i.month === m);
                return (
                  <TableCell key={m} align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {cell ? fmtMoney(cell.used) : '—'}
                    {cell?.fill !== null && cell?.fill !== undefined && (
                      <Typography variant="caption" display="block" color={cell.fill > 100 ? 'error' : 'text.secondary'}>
                        %{cell.fill.toLocaleString(currentLocale())}
                      </Typography>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

export function CorporatePage() {
  const scope = useLedgerBranches();
  const narrow = useNarrow();
  const [month, setMonth] = useState(thisMonth);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'passive'>('all');
  const [editing, setEditing] = useState<CorporateCompany | 'new' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const list = useCorporateList({ businessId: scope.businessId, month, q: q.trim() || undefined, status });
  const data = list.data;

  const actions = (c: CorporateCompany) => (
    <>
      <Button size="small" onClick={() => setOpen(c.id)} aria-label={translate('{title} ayrıntısı ve çalışanları', { title: c.title })}>
        {translate('Ayrıntı')}
      </Button>
      {data?.canManage && (
        <Button size="small" onClick={() => setEditing(c)} aria-label={translate('{title} şirketini düzenle', { title: c.title })}>
          {translate('Düzenle')}
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={translate('Anlaşmalı şirketler')}
        subtitle={translate('Kurumsal yemek: şirket ve çalışan kartları, aylık limit ve kullanım, ay sonu ekstresi. Harcama satış ekranında cari ödemesinde çalışan koduyla yazılır.')}
        action={
          data?.canManage &&
          scope.businessId && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('Şirket ekle')}
            </Button>
          )
        }
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} data-tour="h-anlasmali-suzgec">
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <TextField size="small" label={translate('Ay')} type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField size="small" label={translate('Ara')} placeholder={translate('Ünvan, vergi no, ilgili kişi')} value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} sx={{ minWidth: 140 }}>
          <MenuItem value="all">{translate('Hepsi')}</MenuItem>
          <MenuItem value="active">{translate('Etkin')}</MenuItem>
          <MenuItem value="passive">{translate('Pasif')}</MenuItem>
        </TextField>
      </Stack>
      {(scope.scope.isPending || (list.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} onRetry={() => list.refetch()} />
      {data && !data.accountsEnabled && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {translate('Satış ekranında cari hesap kapalı; çalışan harcaması yazılamaz. Satış ekranı ödeme ayarlarından açın.')}
        </Alert>
      )}
      {data?.trend && scope.businessId && <CorporateTrend key={scope.businessId} businessId={scope.businessId} onOpen={setOpen} />}
      {data?.totals && data.items.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {monthLabel(month)}: {translate('{sirket} şirket, {anlasma} geçerli anlaşma, toplam kullanım {tutar}', { sirket: data.totals.companies, anlasma: data.totals.active, tutar: fmtMoney(data.totals.used) })}
        </Typography>
      )}
      {data &&
        (data.items.length === 0 ? (
          <EmptyState
            title={q || status !== 'all' ? translate('Süzgeçlere uyan şirket yok') : translate('Henüz anlaşmalı şirket yok')}
            text={q || status !== 'all' ? undefined : translate('Şirketin çalışanları satış ekranında kart ya da sicil koduyla yer; harcama şirketin carisine borç yazılır, ay sonunda ekstre gönderirsiniz.')}
            action={
              q || status !== 'all' ? (
                <Button
                  onClick={() => {
                    setQ('');
                    setStatus('all');
                  }}
                >
                  {translate('Süzgeçleri temizle')}
                </Button>
              ) : (
                data.canManage && (
                  <Button variant="contained" onClick={() => setEditing('new')}>
                    {translate('Şirket ekle')}
                  </Button>
                )
              )
            }
          />
        ) : narrow ? (
          <Stack spacing={1.5}>
            {data.items.map((c) => (
              <Card key={c.id} variant="outlined" component="article" aria-label={c.title}>
                <CardContent sx={{ pb: 1 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Typography fontWeight={600}>{c.title}</Typography>
                    <Chip size="small" label={translate(CONTRACT_STATE[c.contractState].label)} color={CONTRACT_STATE[c.contractState].color} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
                    {translate('{calisan} etkin çalışan · {ogun} öğün · bakiye {tutar}', { calisan: c.activeEmployees, ogun: c.meals, tutar: fmtMoney(c.balance) })}
                  </Typography>
                  <FillBar used={c.used} limit={c.monthlyLimit} fill={c.fill} label={c.title} />
                </CardContent>
                <CardActions>{actions(c)}</CardActions>
              </Card>
            ))}
          </Stack>
        ) : (
          <TableContainer component={Card}>
            <Table size="small" aria-label={translate('Anlaşmalı şirketler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Şirket')}</TableCell>
                  <TableCell>{translate('Sözleşme')}</TableCell>
                  <TableCell align="right">{translate('Çalışan')}</TableCell>
                  <TableCell align="right">{translate('Öğün')}</TableCell>
                  <TableCell>{translate('{ay} kullanım / limit', { ay: monthLabel(month) })}</TableCell>
                  <TableCell align="right">{translate('Cari bakiye')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {c.title}
                      </Typography>
                      {c.contactName && (
                        <Typography variant="caption" color="text.secondary">
                          {c.contactName}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" label={translate(CONTRACT_STATE[c.contractState].label)} color={CONTRACT_STATE[c.contractState].color} />
                      {c.contractEnd && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          {translate('Bitiş')}{' '}{c.contractEnd.split('-').reverse().join('.')}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right">
                      {c.activeEmployees}
                      {c.employees !== c.activeEmployees && <Typography component="span" variant="caption" color="text.secondary">{` / ${c.employees}`}</Typography>}
                    </TableCell>
                    <TableCell align="right">{c.meals}</TableCell>
                    <TableCell>
                      <FillBar used={c.used} limit={c.monthlyLimit} fill={c.fill} label={c.title} />
                    </TableCell>
                    <TableCell align="right" sx={{ color: c.balance < 0 ? 'error.main' : undefined }}>
                      {fmtMoney(c.balance)}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {actions(c)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}
      {scope.businessId && data && data.items.length > 0 && (
        <Box sx={{ mt: 4 }} data-tour="h-anlasmali-kullanim">
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            {translate('Aylık kullanım (son altı ay)')}
          </Typography>
          <UsageMatrix businessId={scope.businessId} month={month} />
        </Box>
      )}
      {editing && scope.businessId && <CompanyDialog key={editing === 'new' ? 'new' : editing.id} company={editing === 'new' ? null : editing} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      {open && (
        <CompanyDetailDialog
          id={open}
          month={month}
          onClose={() => setOpen(null)}
          onEdit={(c) => {
            setOpen(null);
            setEditing(c);
          }}
        />
      )}
    </>
  );
}
