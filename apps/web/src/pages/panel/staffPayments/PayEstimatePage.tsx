/**
 * Tahmini maaş (46. aşama): kişi bazında aylık tahmin. Taban ücret,
 * devamsızlık ve ücretsiz izin kesintisi, fazla mesai, tatilde çalışma,
 * ücretli izin ve tatil; gün gün döküm. Resmi bordro değildir.
 */
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import CloseIcon from '@mui/icons-material/Close';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Divider,
  Drawer,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { FilterRow, StatTile } from '../../../components/ui';
import { fmtDate, fmtDuration, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import {
  type AccrueResult,
  CATEGORY_LABEL,
  type EstimateDay,
  type EstimateQuery,
  estimatePath,
  KIND_LABEL,
  monthLabel,
  monthOf,
  type OvertimeMode,
  OVERTIME_MODE_LABEL,
  PAYMENTS_PATH,
  shiftMonth,
  STAFF_PAYMENT_INVALIDATE,
  SOURCE_LABEL,
  usePayEstimatePerson,
  usePayEstimates,
} from '../../../lib/staffPayments';
import { ExportButtons } from '../finance/common';
import { useUrlFilters, validId } from '../taskPages';
import { PdfButton } from './StaffLedger';
import { t as translate, tx } from '../../../i18n';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MODES = Object.keys(OVERTIME_MODE_LABEL) as OvertimeMode[];
const hours = (min: number) => (min ? fmtDuration(min) : '–');
const money = (k: number) => (k ? fmtMoney(k) : '–');
const STATUS_LABEL: Record<EstimateDay['status'], string> = { WORK: tx('Çalıştı'), LEAVE: tx('İzinli'), ABSENT: tx('Devamsız'), HOLIDAY: tx('Resmi tatil'), REST: tx('Hafta tatili'), NONE: '' };
const WEEKDAY = ['', tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];
const LEAVE_LABEL: Record<string, string> = { ANNUAL: tx('yıllık izin'), EXCUSE: tx('mazeret izni'), SICK: tx('rapor'), UNPAID: tx('ücretsiz izin'), OTHER: tx('diğer izin') };

function personFileName(name: string, month: string) {
  return `maas-dokumu_${name}_${month}`;
}

function PersonDrawer({ membershipId, q, onClose }: { membershipId: string; q: EstimateQuery; onClose(): void }) {
  const detail = usePayEstimatePerson(membershipId, q);
  const d = detail.data;
  const p = d?.person;
  const t = p?.totals;
  const lines: [string, number][] = t
    ? [
        [translate('Taban'), t.base],
        [translate('Devamsızlık kesintisi'), -t.absenceDeduction],
        [translate('Ücretsiz izin kesintisi'), -t.unpaidLeaveDeduction],
        [translate('Fazla mesai'), t.overtimePay],
        [translate('Hafta tatilinde çalışma'), t.restDayWorkPay],
        [translate('Resmi tatilde çalışma'), t.holidayWorkPay],
        [translate('Ücretli izin'), t.paidLeavePay],
        [translate('Tatil günleri (saatlik)'), t.paidHolidayPay],
      ]
    : [];
  return (
    <Drawer anchor="right" open onClose={onClose} slotProps={{ paper: { sx: { width: { xs: '100%', md: 760 } } } }}>
      <Box sx={{ p: 2.5 }} role="region" aria-label={translate('Maaş dökümü')}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h6">{p ? p.personName : translate('Maaş dökümü')}</Typography>
          <IconButton onClick={onClose} aria-label={translate('Kapat')}>
            <CloseIcon />
          </IconButton>
        </Stack>
        {detail.isPending && <Loading />}
        <ErrorAlert error={detail.error} />
        {d && p && t && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {fmtDate(d.from)} – {fmtDate(d.to)} · {d.business.name} ·{' '}
              {p.rate ? `${p.rate.payType === 'MONTHLY' ? translate('Aylık') : translate('Saatlik')} ${fmtMoney(p.rate.amount)}${p.rate.payType === 'MONTHLY' ? ` (${translate('saat {tutar}', { tutar: fmtMoney(p.rate.hourly) })})` : ''}` : translate('Ücret kaydı yok')}
            </Typography>
            {p.warnings.length > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                {p.warnings.join(' · ')}
              </Alert>
            )}
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 12, sm: 7 }}>
                {lines.map(([k, v]) => (
                  <Stack key={k} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                    <Typography variant="body2" color="text.secondary">
                      {k}
                    </Typography>
                    <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {v ? fmtMoney(v) : '–'}
                    </Typography>
                  </Stack>
                ))}
                <Divider sx={{ my: 0.75 }} />
                <Stack direction="row" justifyContent="space-between">
                  <Typography fontWeight={600}>{translate('Tahmini toplam')}</Typography>
                  <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(t.total)}
                  </Typography>
                </Stack>
              </Grid>
              <Grid size={{ xs: 12, sm: 5 }}>
                {(
                  [
                    [translate('Çalışılan gün'), String(t.workedDays)],
                    [translate('Net çalışma'), hours(t.netMinutes)],
                    [translate('Fazla mesai'), hours(t.overtimeMinutes)],
                    [translate('Onay bekleyen'), hours(t.pendingOvertimeMinutes)],
                    [translate('Devamsız'), translate('{absentDays} gün', { absentDays: t.absentDays })],
                    [translate('Ücretsiz izin'), translate('{unpaidLeaveDays} gün', { unpaidLeaveDays: t.unpaidLeaveDays })],
                    [translate('Ücretli izin'), translate('{paidLeaveDays} gün', { paidLeaveDays: t.paidLeaveDays })],
                    [translate('Dönemde ödenen'), fmtMoney(p.ledger.paidInPeriod)],
                    [translate('Dönemde avans'), fmtMoney(p.ledger.advancesInPeriod)],
                    [translate('Kalan bakiye'), fmtMoney(p.ledger.balance)],
                  ] as const
                ).map(([k, v]) => (
                  <Stack key={k} direction="row" justifyContent="space-between" sx={{ py: 0.25 }}>
                    <Typography variant="body2" color="text.secondary">
                      {k}
                    </Typography>
                    <Typography variant="body2">{v}</Typography>
                  </Stack>
                ))}
              </Grid>
            </Grid>
            <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
              <PdfButton path={`/pay-estimates/${membershipId}${estimatePath(q).slice('/pay-estimates'.length)}`} name={personFileName(p.personName, q.month)} label={translate('Döküm PDF')} />
              <Button size="small" component={RouterLink} to={`${PAYMENTS_PATH}?kisi=${membershipId}`}>
                {translate('Ödemeleri')}
              </Button>
            </Stack>

            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              {translate('Gün gün')}
            </Typography>
            <StackedTable component={Card} sx={{ mb: 2 }}>
              <Table size="small" aria-label={translate('Gün gün döküm')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Gün')}</TableCell>
                    <TableCell>{translate('Durum')}</TableCell>
                    <TableCell align="right">{translate('Net')}</TableCell>
                    <TableCell align="right">{translate('F. mesai')}</TableCell>
                    <TableCell align="right">{translate('Tutar')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Not')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {p.days.map((day) => (
                    <TableRow key={day.day} sx={day.outside ? { opacity: 0.5 } : undefined}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {day.day.slice(8)} {WEEKDAY[day.weekday] ? translate(WEEKDAY[day.weekday]) : ''}
                      </TableCell>
                      <TableCell>
                        {day.status === 'LEAVE' && day.leaveType ? translate(LEAVE_LABEL[day.leaveType] ?? 'İzin') : day.holiday ? day.holiday : STATUS_LABEL[day.status] ? translate(STATUS_LABEL[day.status]) : ''}
                        {day.open ? ' · ' + translate('çıkış yok') : ''}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {hours(day.netMinutes)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {hours(day.overtimeMinutes)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {day.unpriced ? translate('Ücret yok') : money(day.total)}
                      </TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        <Typography variant="caption" color="text.secondary">
                          {day.note ?? ''}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </StackedTable>

            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              {translate('Dönemdeki hak ediş ve ödemeler')}
            </Typography>
            {d.entries.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {translate('Bu dönemde kayıt yok.')}
              </Typography>
            ) : (
              d.entries.map((e) => (
                <Stack key={e.id} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
                  <Typography variant="body2">
                    {fmtDate(e.entryDate)} · {translate(KIND_LABEL[e.kind])} · {translate(CATEGORY_LABEL[e.category])}
                    {e.source !== 'MANUAL' ? ` (${translate(SOURCE_LABEL[e.source] ?? e.source)})` : ''}
                  </Typography>
                  <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {fmtMoney(e.amount)}
                  </Typography>
                </Stack>
              ))
            )}
          </>
        )}
      </Box>
    </Drawer>
  );
}

export function PayEstimatePage() {
  const [params, patch] = useUrlFilters();
  const raw = params.get('ay');
  const month = raw && MONTH_RE.test(raw) ? raw : monthOf();
  const businessId = validId(params.get('isletme'));
  const branchId = validId(params.get('sube'));
  const modeRaw = params.get('mesai') as OvertimeMode | null;
  const overtimeMode = modeRaw && MODES.includes(modeRaw) ? modeRaw : undefined;
  const q: EstimateQuery = { month, businessId: businessId || undefined, branchId: branchId || undefined, overtimeMode };
  const list = usePayEstimates(q);
  const data = list.data;
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<AccrueResult | null>(null);
  const accrue = useAccountMutation((api, body: Record<string, unknown>) => api.post<AccrueResult>('/pay-estimates/accrue', body), STAFF_PAYMENT_INVALIDATE);
  const path = estimatePath(q);
  const fileBase = `tahmini-maas_${month}`;
  const notAccrued = data ? data.rows.filter((r) => r.rate && r.totals.total > 0 && !r.ledger.estimateAccrued).length : 0;

  return (
    <>
      <PageHeader
        title={translate('Tahmini maaş')}
        subtitle={translate('Ücret kaydı, puantaj ve onaylı fazla mesaiden kişi bazında aylık tahmin.')}
        action={
          <Button component={RouterLink} to={PAYMENTS_PATH} variant="outlined">
            {translate('Personel ödemeleri')}
          </Button>
        }
      />
      <Alert severity="info" sx={{ mb: 2 }}>
        {translate('Tahmindir, resmi bordro değildir. Vergi, SGK primi ve yasal kesintiler hesaplanmaz; tutar, ücret kaydına girilen tutar üzerinden çıkar.')}
      </Alert>

      <FilterRow direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label={translate('Süzgeçler')}>
        <Stack direction="row" alignItems="center">
          <IconButton aria-label={translate('Önceki ay')} onClick={() => patch({ ay: shiftMonth(month, -1) })}>
            <ChevronLeftIcon />
          </IconButton>
          <TextField size="small" type="month" label={translate('Ay')} value={month} onChange={(e) => patch({ ay: MONTH_RE.test(e.target.value) ? e.target.value : null })} slotProps={{ inputLabel: { shrink: true } }} />
          <IconButton aria-label={translate('Sonraki ay')} onClick={() => patch({ ay: shiftMonth(month, 1) })}>
            <ChevronRightIcon />
          </IconButton>
        </Stack>
        {data && data.businesses.length > 1 && (
          <TextField select size="small" label={translate('İşletme')} value={data.business.id} onChange={(e) => patch({ isletme: e.target.value, sube: null })} sx={{ minWidth: 180 }}>
            {data.businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {data && data.branches.length > 1 && (
          <TextField select size="small" label={translate('Şube')} value={data.branches.some((b) => b.id === branchId) ? branchId : ''} onChange={(e) => patch({ sube: e.target.value || null })} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
            {data.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField select size="small" label={translate('Fazla mesai')} value={overtimeMode ?? 'APPROVED'} onChange={(e) => patch({ mesai: e.target.value === 'APPROVED' ? null : e.target.value })} sx={{ minWidth: 220 }}>
          {MODES.map((m) => (
            <MenuItem key={m} value={m}>
              {translate(OVERTIME_MODE_LABEL[m])}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flex: 1 }} />
        <Stack direction="row" spacing={1}>
          <ExportButtons path={path} name={fileBase} disabled={!data || data.rows.length === 0} />
          <PdfButton path={path} name={fileBase} disabled={!data || data.rows.length === 0} />
        </Stack>
      </FilterRow>

      <Accordion disableGutters variant="outlined" sx={{ mb: 2 }}>
        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
          <Typography variant="body2">{translate('Nasıl hesaplanıyor?')}</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Typography variant="body2" component="div" color="text.secondary">
            <ul style={{ margin: 0, paddingInlineStart: 18 }}>
              <li>{translate('Aylık ücrette her gün için aylık ücretin o ayın gün sayısına bölünmüş payı yazılır. Devamsız gün ve ücretsiz izin (ücretsiz izin, rapor) günü bu pay kadar kesilir; hafta tatili, resmi tatil ve ücretli izin maaşa dahildir.')}</li>
              <li>{translate('Saatlik ücrette olağan çalışma saati ödenir. Ücretli izin günü ile o hafta çalışılmışsa hafta tatili ve resmi tatil, günlük olağan süre kadar ödenir.')}</li>
              <li>{translate('Fazla mesai süre × saat ücreti × fazla mesai katsayısıdır (aylık ücrette saat ücreti = aylık ücret / aylık saat). Varsayılan kaynak, yöneticinin onayladığı fazla mesaidir.')}</li>
              <li>{translate('Hafta tatilinde ve resmi tatilde çalışma, puantaj ayarındaki katsayıyla ayrıca eklenir.')}</li>
              <li>{translate('O gün geçerli ücret kaydı olmayan gün, işe girişten önceki ve ayrılıştan sonraki günler hesaba girmez.')}</li>
              {data && (
                <li>
                  {translate('Bu işletmede günlük olağan süre {sure}, katsayılar fazla mesai %{mesai}, hafta tatili %{tatil}, resmi tatil %{resmi}.', { sure: fmtDuration(data.conditions.dailyMinutes), mesai: data.settings.overtimeRatePct, tatil: data.settings.restDayRatePct, resmi: data.settings.holidayRatePct })}
                </li>
              )}
            </ul>
          </Typography>
        </AccordionDetails>
      </Accordion>

      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {result && (
        <Alert severity={result.created + result.restored > 0 ? 'success' : 'info'} onClose={() => setResult(null)} sx={{ mb: 2 }}>
          {result.created + result.restored > 0 ? translate('{n} hak ediş kaydı eklendi.', { n: result.created + result.restored }) : translate('Yeni hak ediş eklenmedi.')}
          {result.skipped.length > 0 && ` ${translate('Atlananlar: {liste}.', { liste: result.skipped.map((s) => `${s.personName} (${s.reason})`).join(', ') })}`}
        </Alert>
      )}

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 3 }}>
              <StatTile label={translate('Tahmini toplam')} value={fmtMoney(data.totals.total)} note={translate('{monthLabel} · {priced}/{people} kişi fiyatlandı', { monthLabel: monthLabel(month), priced: data.totals.priced, people: data.totals.people })} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Taban')} value={fmtMoney(data.totals.base)} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Fazla mesai ve ekler')} value={fmtMoney(data.totals.overtimePay + data.totals.extraPay)} />
            </Grid>
            <Grid size={{ xs: 6, sm: 3 }}>
              <StatTile label={translate('Kesintiler')} value={fmtMoney(data.totals.deductions)} note={translate('Dönemde ödenen {fmtMoney}', { fmtMoney: fmtMoney(data.totals.paidInPeriod) })} />
            </Grid>
          </Grid>

          {data.canManage && data.rows.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
              <Button variant="contained" onClick={() => setConfirm(true)} disabled={notAccrued === 0}>
                {translate('Hak ediş olarak ekle')}
              </Button>
              <Typography variant="body2" color="text.secondary">
                {notAccrued === 0 ? translate('Bu dönemin tahmini hak ediş olarak eklenmiş.') : translate('{notAccrued} kişinin tahmini henüz hak ediş olarak eklenmedi.', { notAccrued })}
              </Typography>
            </Stack>
          )}

          {data.rows.length === 0 ? (
            <EmptyState title={translate('Bu dönemde kişi yok')} text={translate('Seçilen işletmede ya da şubede bu ay çalışan kişi bulunmuyor.')} />
          ) : (
            <StackedTable component={Card}>
              <Table size="small" aria-label={translate('Tahmini maaş')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Kişi')}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Ücret')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {translate('Çalışma')}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {translate('Kesinti')}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                      {translate('F. mesai ve ekler')}
                    </TableCell>
                    <TableCell align="right">{translate('Tahmini')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' } }}>
                      {translate('Dönemde ödenen')}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.rows.map((r) => {
                    const t = r.totals;
                    return (
                      <TableRow key={r.membershipId} hover>
                        <TableCell>
                          {r.personName}
                          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: r.warnings.length || r.ledger.estimateAccrued ? 0.5 : 0 }}>
                            {r.ledger.estimateAccrued && <Chip size="small" color="success" variant="outlined" label={translate('Hak ediş eklendi')} />}
                            {r.warnings.map((w) => (
                              <Chip key={w} size="small" color="warning" variant="outlined" label={w} />
                            ))}
                          </Stack>
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>
                          {r.rate ? `${r.rate.payType === 'MONTHLY' ? translate('Aylık') : translate('Saatlik')} ${fmtMoney(r.rate.amount)}` : '–'}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                          {translate('{n} gün', { n: t.workedDays })} · {hours(t.netMinutes)}
                          {t.overtimeMinutes > 0 && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {translate('F. mesai')}{' '}{hours(t.overtimeMinutes)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>
                          {money(t.absenceDeduction + t.unpaidLeaveDeduction)}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>
                          {money(t.overtimePay + t.restDayWorkPay + t.holidayWorkPay + t.paidLeavePay + t.paidHolidayPay)}
                        </TableCell>
                        <TableCell align="right" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          {r.rate ? fmtMoney(t.total) : '–'}
                        </TableCell>
                        <TableCell align="right" sx={{ display: { xs: 'none', lg: 'table-cell' }, fontVariantNumeric: 'tabular-nums' }}>
                          {money(r.ledger.paidInPeriod)}
                          {r.ledger.advancesInPeriod > 0 && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {translate('Avans')}{' '}{fmtMoney(r.ledger.advancesInPeriod)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <Button size="small" onClick={() => setOpen(r.membershipId)} aria-label={translate('{personName} maaş dökümü', { personName: r.personName })}>
                            {translate('Döküm')}
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </StackedTable>
          )}
        </>
      )}

      {open && <PersonDrawer membershipId={open} q={q} onClose={() => setOpen(null)} />}
      <ConfirmDialog
        open={confirm}
        title={translate('Tahmin hak ediş olarak eklensin mi?')}
        text={translate('{monthLabel} tahmini, {notAccrued} kişiye "Maaş" ve "Fazla mesai" hak edişi olarak yazılır. Daha önce eklenenler atlanır; kayıtlar Personel ödemeleri sayfasından düzeltilip silinebilir.', { monthLabel: monthLabel(month), notAccrued })}
        confirmLabel={translate('Ekle')}
        busy={accrue.isPending}
        error={accrue.error}
        onConfirm={() =>
          accrue.mutate(
            { month, businessId: data?.business.id, branchId: branchId || undefined, overtimeMode: overtimeMode ?? 'APPROVED' },
            {
              onSuccess: (r) => {
                setResult(r);
                setConfirm(false);
              },
            },
          )
        }
        onClose={() => setConfirm(false)}
      />
    </>
  );
}

export default PayEstimatePage;
