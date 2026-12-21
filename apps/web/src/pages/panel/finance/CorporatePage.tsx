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
import { BusinessSelect, useLedgerBranches } from './ledgerCommon';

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
          {limit !== null ? ` / ${fmtMoney(limit)}` : ' · limitsiz'}
        </Typography>
      </Typography>
      {fill !== null && (
        <Stack direction="row" spacing={1} alignItems="center">
          <LinearProgress
            variant="determinate"
            value={Math.min(100, fill)}
            color={fillTone(fill) === 'inherit' ? 'primary' : (fillTone(fill) as 'success' | 'warning' | 'error')}
            sx={{ flex: 1, height: 6, borderRadius: 3 }}
            aria-label={`${label} limit doluluğu yüzde ${fill}`}
          />
          <Typography variant="caption" color={fill > 100 ? 'error' : 'text.secondary'}>
            %{fill.toLocaleString('tr-TR')}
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
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy !== null} onClick={() => run('xlsx')} aria-label={`${title} ${monthLabel(month)} ekstresini Excel olarak indir`}>
          {busy === 'xlsx' ? 'Hazırlanıyor' : 'Ekstre (Excel)'}
        </Button>
        <Button size="small" disabled={busy !== null} onClick={() => run('pdf')} aria-label={`${title} ${monthLabel(month)} ekstresini PDF olarak indir`}>
          {busy === 'pdf' ? 'Hazırlanıyor' : 'PDF'}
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
    overLimit: (company?.overLimit ?? 'APPROVAL') as OverLimit,
    active: company?.active ?? true,
    note: company?.note ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: k === 'active' ? e.target.checked : e.target.value });
  const save = useAccountMutation((api, body: Record<string, unknown>) => (company ? api.patch(`/finance/corporate/companies/${company.id}`, body) : api.post('/finance/corporate/companies', { businessId, ...body })), CORPORATE_INVALIDATE);

  const submit = () => {
    const monthlyLimit = parseTl(f.monthlyLimit);
    const employeeMonthlyLimit = parseTl(f.employeeMonthlyLimit);
    const daily = f.dailyMealLimit.trim() ? Number(f.dailyMealLimit) : null;
    const subsidyValue = f.subsidyType === 'PERCENT' ? parsePercent(f.subsidyValue) : f.subsidyType === 'FIXED' ? parseTl(f.subsidyValue) : 0;
    if (!f.title.trim()) return setError('Şirket ünvanını yazın.');
    if (f.taxId && !/^\d{10,11}$/.test(f.taxId.trim())) return setError('Vergi no 10 (VKN) ya da 11 (TCKN) haneli olmalı.');
    if (Number.isNaN(monthlyLimit) || Number.isNaN(employeeMonthlyLimit)) return setError('Limitleri tutar olarak yazın (ör. 15000 ya da 15.000,00).');
    if (daily !== null && (!Number.isInteger(daily) || daily < 1 || daily > 20)) return setError('Günlük öğün sınırı 1 ile 20 arasında olmalı.');
    if (f.subsidyType !== 'NONE' && (subsidyValue === null || Number.isNaN(subsidyValue))) return setError(f.subsidyType === 'PERCENT' ? 'Şirketin karşıladığı oranı %0,01 ile %100 arasında yazın.' : 'Şirketin karşıladığı tutarı yazın.');
    if (f.contractStart && f.contractEnd && f.contractEnd < f.contractStart) return setError('Sözleşme bitişi başlangıçtan önce olamaz.');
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
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth fullScreen={fullScreen} aria-labelledby="corporate-company-title">
      <DialogTitle id="corporate-company-title">{company ? 'Şirketi düzenle' : 'Anlaşmalı şirket ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Ünvan" value={f.title} onChange={set('title')} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 160 } }} helperText={company ? `Cari: ${company.partyName ?? '—'}` : 'Bu adla satış ekranında kullanılabilen bir cari kart açılır.'} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Vergi no" value={f.taxId} onChange={set('taxId')} fullWidth slotProps={{ htmlInput: { maxLength: 11, inputMode: 'numeric' } }} />
            <TextField size="small" label="Vergi dairesi" value={f.taxOffice} onChange={set('taxOffice')} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          </Stack>
          <Typography variant="subtitle2">İletişim kişisi</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Ad soyad" value={f.contactName} onChange={set('contactName')} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
            <TextField size="small" label="Telefon" value={f.contactPhone} onChange={set('contactPhone')} fullWidth slotProps={{ htmlInput: { maxLength: 30, inputMode: 'tel' } }} />
          </Stack>
          <TextField size="small" label="E-posta" type="email" value={f.contactEmail} onChange={set('contactEmail')} fullWidth slotProps={{ htmlInput: { maxLength: 254 } }} />
          <Typography variant="subtitle2">Sözleşme ve limitler</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Sözleşme başlangıcı" type="date" value={f.contractStart} onChange={set('contractStart')} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
            <TextField size="small" label="Sözleşme bitişi" type="date" value={f.contractEnd} onChange={set('contractEnd')} fullWidth slotProps={{ inputLabel: { shrink: true } }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Aylık şirket limiti (₺)" value={f.monthlyLimit} onChange={set('monthlyLimit')} fullWidth helperText="Boş: limitsiz" slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
            <TextField size="small" label="Çalışan başı aylık limit (₺)" value={f.employeeMonthlyLimit} onChange={set('employeeMonthlyLimit')} fullWidth helperText="Çalışan kartında ezilebilir" slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Günlük öğün sınırı" value={f.dailyMealLimit} onChange={set('dailyMealLimit')} fullWidth helperText="İsteğe bağlı; adisyon başına bir öğün" slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }} />
            <TextField select size="small" label="Limit aşılınca" value={f.overLimit} onChange={set('overLimit')} fullWidth>
              <MenuItem value="APPROVAL">Cari yetkilisinin PIN onayıyla geçer</MenuItem>
              <MenuItem value="REJECT">Reddedilir</MenuItem>
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label="Şirketin karşıladığı" value={f.subsidyType} onChange={set('subsidyType')} fullWidth>
              <MenuItem value="NONE">Tamamı</MenuItem>
              <MenuItem value="PERCENT">Oran (%)</MenuItem>
              <MenuItem value="FIXED">Öğün başı tutar (₺)</MenuItem>
            </TextField>
            {f.subsidyType !== 'NONE' && (
              <TextField size="small" label={f.subsidyType === 'PERCENT' ? 'Oran (%)' : 'Tutar (₺)'} value={f.subsidyValue} onChange={set('subsidyValue')} fullWidth helperText="Kalanı çalışan başka yöntemle öder" slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
            )}
          </Stack>
          <TextField size="small" label="Not" value={f.note} onChange={set('note')} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          <FormControlLabel control={<Checkbox checked={f.active} onChange={set('active')} />} label="Anlaşma etkin" />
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

// ---------------------------------------------------------------------------
// Çalışan formu
// ---------------------------------------------------------------------------

function EmployeeDialog({ companyId, employee, onClose }: { companyId: string; employee: CorporateEmployee | null; onClose(): void }) {
  const [fullName, setFullName] = useState(employee?.fullName ?? '');
  const [code, setCode] = useState(employee?.code ?? '');
  const [limit, setLimit] = useState(tlText(employee?.monthlyLimit));
  const [active, setActive] = useState(employee?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => (employee ? api.patch(`/finance/corporate/employees/${employee.id}`, body) : api.post(`/finance/corporate/companies/${companyId}/employees`, body)), CORPORATE_INVALIDATE);
  const submit = () => {
    const monthlyLimit = parseTl(limit);
    if (!fullName.trim()) return setError('Çalışanın adını yazın.');
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(code.replace(/\s+/g, ''))) return setError('Kod 2-40 karakter olmalı; yalnız harf, rakam, nokta, tire ve alt çizgi.');
    if (Number.isNaN(monthlyLimit)) return setError('Limiti tutar olarak yazın.');
    setError(null);
    save.mutate({ fullName: fullName.trim(), code: code.replace(/\s+/g, ''), monthlyLimit, active }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="corporate-employee-title">
      <DialogTitle id="corporate-employee-title">{employee ? 'Çalışanı düzenle' : 'Çalışan ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Ad soyad" value={fullName} onChange={(e) => setFullName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label="Kart / sicil kodu" value={code} onChange={(e) => setCode(e.target.value)} required fullWidth helperText="Satış ekranında okutulur ya da yazılır; işletmede benzersiz." slotProps={{ htmlInput: { maxLength: 40, autoComplete: 'off' } }} />
          <TextField size="small" label="Aylık kişisel limit (₺)" value={limit} onChange={(e) => setLimit(e.target.value)} fullWidth helperText="Boş: şirketin çalışan başı limiti geçerli" slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          <FormControlLabel control={<Checkbox checked={active} onChange={(e) => setActive(e.target.checked)} />} label="Kart etkin" />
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

// ---------------------------------------------------------------------------
// Şirket ayrıntısı: çalışanlar ve aylık kullanım
// ---------------------------------------------------------------------------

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
      <DialogTitle id="corporate-detail-title">{c?.title ?? 'Anlaşmalı şirket'}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading />}
        <ErrorAlert error={detail.error} onRetry={() => detail.refetch()} />
        {d && c && (
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
              <Stack spacing={0.5}>
                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Chip size="small" label={CONTRACT_STATE[c.contractState].label} color={CONTRACT_STATE[c.contractState].color} />
                  <Typography variant="body2" color="text.secondary">
                    {subsidyLabel(c, fmtMoney)} · {c.overLimit === 'REJECT' ? 'Limit aşımı reddedilir' : 'Limit aşımı onayla'}
                  </Typography>
                </Stack>
                <Typography variant="body2">
                  Cari bakiye: <strong>{fmtMoney(c.balance)}</strong>{' '}
                  <Button size="small" component={RouterLink} to={`/panel/finans/cariler/${c.partyId}`}>
                    Cari kartı
                  </Button>
                </Typography>
              </Stack>
              <StatementButtons companyId={c.id} month={d.month} title={c.title} />
            </Stack>
            <FillBar used={c.used} limit={c.monthlyLimit} fill={c.fill} label={`${monthLabel(d.month)} şirket`} />
            <Tabs value={tab} onChange={(_, v) => setTab(v)} aria-label="Şirket ayrıntısı">
              <Tab value="employees" label={`Çalışanlar (${d.employees.length})`} />
              <Tab value="months" label="Aylık kullanım" />
            </Tabs>
            {tab === 'employees' && (
              <Stack spacing={1.5}>
                {d.canManage && (
                  <Box>
                    <Button startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                      Çalışan ekle
                    </Button>
                  </Box>
                )}
                {d.employees.length === 0 ? (
                  <EmptyState title="Henüz çalışan yok" text="Çalışanı kart ya da sicil koduyla ekleyin; satış ekranında bu kodla cariye yazılır." />
                ) : narrow ? (
                  <Stack spacing={1}>
                    {d.employees.map((e) => (
                      <Card key={e.id} variant="outlined">
                        <CardContent sx={{ pb: 1 }}>
                          <Stack direction="row" justifyContent="space-between" alignItems="baseline">
                            <Typography fontWeight={600}>{e.fullName}</Typography>
                            {!e.active && <Chip size="small" label="Pasif" />}
                          </Stack>
                          <Typography variant="caption" color="text.secondary">
                            Kod {e.code} · {e.meals} öğün{e.usesCompanyLimit ? ' · şirket limiti' : ''}
                          </Typography>
                          <FillBar used={e.used} limit={e.effectiveLimit} fill={e.fill} label={e.fullName} />
                        </CardContent>
                        {d.canManage && (
                          <CardActions>
                            <Button size="small" onClick={() => setEditing(e)} aria-label={`${e.fullName} çalışanını düzenle`}>
                              Düzenle
                            </Button>
                          </CardActions>
                        )}
                      </Card>
                    ))}
                  </Stack>
                ) : (
                  <TableContainer component={Card} variant="outlined">
                    <Table size="small" aria-label="Çalışanlar">
                      <TableHead>
                        <TableRow>
                          <TableCell>Çalışan</TableCell>
                          <TableCell>Kod</TableCell>
                          <TableCell align="right">Öğün</TableCell>
                          <TableCell>Kullanım / limit</TableCell>
                          <TableCell />
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {d.employees.map((e) => (
                          <TableRow key={e.id} hover sx={{ opacity: e.active ? 1 : 0.6 }}>
                            <TableCell>
                              {e.fullName}
                              {!e.active && <Chip size="small" label="Pasif" sx={{ ml: 1 }} />}
                            </TableCell>
                            <TableCell>{e.code}</TableCell>
                            <TableCell align="right">{e.meals}</TableCell>
                            <TableCell>
                              <FillBar used={e.used} limit={e.effectiveLimit} fill={e.fill} label={e.fullName} />
                              {e.usesCompanyLimit && e.effectiveLimit !== null && (
                                <Typography variant="caption" color="text.secondary">
                                  Şirket limiti
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell align="right">
                              {d.canManage && (
                                <Button size="small" onClick={() => setEditing(e)} aria-label={`${e.fullName} çalışanını düzenle`}>
                                  Düzenle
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
                <Table size="small" aria-label="Aylık kullanım">
                  <TableHead>
                    <TableRow>
                      <TableCell>Ay</TableCell>
                      <TableCell>Kullanım / limit</TableCell>
                      <TableCell align="right">Öğün</TableCell>
                      <TableCell align="right">Çalışan</TableCell>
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
        {c && d?.canManage && <Button onClick={() => onEdit(c)}>Şirketi düzenle</Button>}
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      {editing && <EmployeeDialog key={editing === 'new' ? 'new' : editing.id} companyId={id} employee={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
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
  if (!u || u.items.length === 0) return <EmptyState title="Son altı ayda kullanım yok" />;
  const titles = [...new Map(u.items.map((i) => [i.companyId, i.title])).entries()];
  return (
    <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
      <Table size="small" aria-label="Şirket ve ay bazında kullanım">
        <TableHead>
          <TableRow>
            <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>Şirket</TableCell>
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
                        %{cell.fill.toLocaleString('tr-TR')}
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
      <Button size="small" onClick={() => setOpen(c.id)} aria-label={`${c.title} ayrıntısı ve çalışanları`}>
        Ayrıntı
      </Button>
      {data?.canManage && (
        <Button size="small" onClick={() => setEditing(c)} aria-label={`${c.title} şirketini düzenle`}>
          Düzenle
        </Button>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="Anlaşmalı şirketler"
        subtitle="Kurumsal yemek: şirket ve çalışan kartları, aylık limit ve kullanım, ay sonu ekstresi. Harcama satış ekranında cari ödemesinde çalışan koduyla yazılır."
        action={
          data?.canManage &&
          scope.businessId && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              Şirket ekle
            </Button>
          )
        }
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} data-tour="h-anlasmali-suzgec">
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <TextField size="small" label="Ay" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField size="small" label="Ara" placeholder="Ünvan, vergi no, ilgili kişi" value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} sx={{ minWidth: 140 }}>
          <MenuItem value="all">Hepsi</MenuItem>
          <MenuItem value="active">Etkin</MenuItem>
          <MenuItem value="passive">Pasif</MenuItem>
        </TextField>
      </Stack>
      {(scope.scope.isPending || (list.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} onRetry={() => list.refetch()} />
      {data && !data.accountsEnabled && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          Satış ekranında cari hesap kapalı; çalışan harcaması yazılamaz. Satış ekranı ödeme ayarlarından açın.
        </Alert>
      )}
      {data?.totals && data.items.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {monthLabel(month)}: {data.totals.companies} şirket, {data.totals.active} geçerli anlaşma, toplam kullanım {fmtMoney(data.totals.used)}
        </Typography>
      )}
      {data &&
        (data.items.length === 0 ? (
          <EmptyState
            title={q || status !== 'all' ? 'Süzgeçlere uyan şirket yok' : 'Henüz anlaşmalı şirket yok'}
            text={q || status !== 'all' ? undefined : 'Şirketin çalışanları satış ekranında kart ya da sicil koduyla yer; harcama şirketin carisine borç yazılır, ay sonunda ekstre gönderirsiniz.'}
            action={
              q || status !== 'all' ? (
                <Button
                  onClick={() => {
                    setQ('');
                    setStatus('all');
                  }}
                >
                  Süzgeçleri temizle
                </Button>
              ) : (
                data.canManage && (
                  <Button variant="contained" onClick={() => setEditing('new')}>
                    Şirket ekle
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
                    <Chip size="small" label={CONTRACT_STATE[c.contractState].label} color={CONTRACT_STATE[c.contractState].color} />
                  </Stack>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1 }}>
                    {c.activeEmployees} etkin çalışan · {c.meals} öğün · bakiye {fmtMoney(c.balance)}
                  </Typography>
                  <FillBar used={c.used} limit={c.monthlyLimit} fill={c.fill} label={c.title} />
                </CardContent>
                <CardActions>{actions(c)}</CardActions>
              </Card>
            ))}
          </Stack>
        ) : (
          <TableContainer component={Card}>
            <Table size="small" aria-label="Anlaşmalı şirketler">
              <TableHead>
                <TableRow>
                  <TableCell>Şirket</TableCell>
                  <TableCell>Sözleşme</TableCell>
                  <TableCell align="right">Çalışan</TableCell>
                  <TableCell align="right">Öğün</TableCell>
                  <TableCell>{monthLabel(month)} kullanım / limit</TableCell>
                  <TableCell align="right">Cari bakiye</TableCell>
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
                      <Chip size="small" label={CONTRACT_STATE[c.contractState].label} color={CONTRACT_STATE[c.contractState].color} />
                      {c.contractEnd && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          Bitiş {c.contractEnd.split('-').reverse().join('.')}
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
            Aylık kullanım (son altı ay)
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
