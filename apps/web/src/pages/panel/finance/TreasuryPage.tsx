/**
 * Hazine ve nakit akışı: kasa + banka + çek portföyü tek bakışta, açık
 * alacak ve borç, net pozisyon; haftalık projeksiyon (vadesi gelen fatura,
 * çek, sabit maliyet ve vergi) ve kümülatif kapanış. Eksiye düşen hafta
 * kırmızı ve uyarıyla gösterilir.
 */
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import {
  Alert,
  Box,
  Card,
  CardContent,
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
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { FilterRow, StatTile } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtMoneyWhole } from '../../../lib/format';
import { TREASURY_PATHS, TREASURY_SOURCE_LABEL, type TreasuryWeek, useTreasury, WEEK_OPTIONS } from '../../../lib/treasury';
import { ExportButtons } from './common';
import { BusinessSelect, NUM, useLedgerBranches } from './ledgerCommon';
import { t, signMark } from '../../../i18n';

/** Kümülatif kapanış grafiği: eksi değerleri sıfır çizgisinin altında, kırmızı çizer. */
/** Çevrilen cümlede bağlantıların yerini tutan işaretler. */
const LINK_A = '\u0001';
const LINK_B = '\u0002';

function ClosingChart({ weeks }: { weeks: TreasuryWeek[] }) {
  const ds = useDs();
  const titleId = useId();
  const H = 160;
  const W = Math.max(320, weeks.length * 44);
  const pad = { l: 8, r: 8, t: 12, b: 24 };
  const values = weeks.map((w) => w.closing);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const y = (v: number) => pad.t + ((max - v) / span) * (H - pad.t - pad.b);
  const slot = (W - pad.l - pad.r) / weeks.length;
  const barW = Math.min(28, slot - 6);
  return (
    <Box>
      <Typography id={titleId} component="h3" sx={{ fontSize: 13, fontWeight: 600, mb: 1 }}>
        {t('Hafta sonu tahmini bakiye')}
      </Typography>
      <Box sx={{ width: '100%', overflowX: 'auto' }}>
        <svg direction="ltr" viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-labelledby={titleId} preserveAspectRatio="none" style={{ display: 'block', minWidth: 300 }}>
          <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke={ds.line} strokeWidth={1} />
          {weeks.map((w, i) => {
            const top = Math.min(y(w.closing), y(0));
            const h = Math.max(1, Math.abs(y(w.closing) - y(0)));
            const x = pad.l + i * slot + (slot - barW) / 2;
            return (
              <g key={w.start}>
                <rect x={x} y={top} width={barW} height={h} rx={3} fill={w.closing < 0 ? ds.crit : ds.series1}>
                  <title>{`${w.label}: ${fmtMoney(w.closing)}`}</title>
                </rect>
                {(weeks.length <= 13 || i % 2 === 0) && (
                  <text x={pad.l + i * slot + slot / 2} y={H - 6} textAnchor="middle" fontSize={10} fill={ds.ink3}>
                    {fmtDate(w.start).slice(0, 5)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </Box>
    </Box>
  );
}

function WeekCard({ w }: { w: TreasuryWeek }) {
  const neg = w.closing < 0;
  return (
    <Card variant="outlined" component="li" sx={{ listStyle: 'none', borderColor: neg ? 'error.main' : undefined }} aria-label={`${w.label}${neg ? t(', bakiye eksi') : ''}`}>
      <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
        <Stack direction="row" justifyContent="space-between" spacing={1}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {w.label}
          </Typography>
          <Typography variant="body2" sx={{ ...NUM, fontWeight: 650, color: neg ? 'error.main' : undefined }}>
            {neg && <WarningAmberIcon fontSize="inherit" sx={{ verticalAlign: '-2px', mr: 0.5 }} aria-hidden />}
            {fmtMoney(w.closing)}
          </Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary" component="div" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {t('Giriş {giris} · Çıkış {cikis} · Net {net}', { giris: fmtMoney(w.inflow.total), cikis: fmtMoney(w.outflow.total), net: fmtMoney(w.net) })}
        </Typography>
      </CardContent>
    </Card>
  );
}

export function TreasuryPage() {
  const scope = useLedgerBranches();
  const businessId = scope.businessId;
  const [weeks, setWeeks] = useState<number>(12);
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('md'));
  const q = useTreasury(businessId, weeks);
  const d = q.data;
  const negWeeks = d?.weeks.filter((w) => w.closing < 0) ?? [];
  const ds = useDs();

  return (
    <>
      <PageHeader
        title={t('Hazine ve nakit akışı')}
        subtitle={t('Kasa, banka ve çekleriniz bir arada; önümüzdeki haftalarda vadesi gelen alacak, borç, sabit maliyet ve vergilerle tahmini bakiye.')}
        action={d && <ExportButtons path={`/finance/treasury/export${financeQs({ businessId, weeks })}`} name="nakit-akisi" />}
      />
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Süzgeçler')}>
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField select size="small" label={t('Projeksiyon')} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} sx={{ minWidth: 140 }}>
          {WEEK_OPTIONS.map((n) => (
            <MenuItem key={n} value={n}>
              {t('{n} hafta', { n })}
            </MenuItem>
          ))}
        </TextField>
      </FilterRow>
      {(scope.scope.isPending || (q.isPending && !!businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? q.error} />
      {scope.scope.data && !businessId && <EmptyState title={t('Erişebildiğiniz işletme yok')} text={t('Hazine görünümü işletme düzeyindedir; yetkili kişiden finans izni isteyin.')} />}

      {d && (
        <>
          {d.lowestClosing && d.lowestClosing.amount < 0 && (
            <Alert severity="error" icon={<WarningAmberIcon />} sx={{ mb: 2 }}>
              {t('Tahmini bakiye {hafta} haftasında {tutar} ile eksiye düşüyor. Tahsilatları öne çekmeyi ya da ödemeleri ertelemeyi değerlendirin.', { hafta: d.lowestClosing.week, tutar: fmtMoney(d.lowestClosing.amount) })}{negWeeks.length > 1 ? ' ' + t('Toplam {n} hafta eksi kapanıyor.', { n: negWeeks.length }) : ''}
            </Alert>
          )}
          <Grid container spacing={1.5} sx={{ mb: 2 }} data-tour="h-hazine-ozet">
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label={t('Kasa')} value={fmtMoney(d.cash.total)} note={t('{n} şube', { n: d.cash.branches.length })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile
                label={t('Banka')}
                value={fmtMoney(d.banks.total)}
                note={d.banks.withoutRate?.length ? t('Kur girilmeyen döviz hesabı katılmadı: {liste}', { liste: d.banks.withoutRate.join(', ') }) : `${t('{n} hesap', { n: d.banks.accounts.length })}${d.banks.accounts.some((b) => b.currency && b.currency !== 'TRY') ? ` · ${t('döviz TL karşılığıyla')}` : ''}`}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label={t('Portföydeki çek')} value={fmtMoney(d.cheques.receivedPortfolio)} note={t('{n} adet', { n: d.cheques.receivedCount })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label={t('Ödenecek çek')} value={fmtMoney(d.cheques.issuedOutstanding)} note={t('{n} adet', { n: d.cheques.issuedCount })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label={t('Açık alacak / borç')} value={`${fmtMoneyWhole(d.receivables.open)} / ${fmtMoneyWhole(d.payables.open)}`} note={t('Vadesi geçen {fmtMoneyWhole} / {fmtMoneyWhole2}', { fmtMoneyWhole: fmtMoneyWhole(d.receivables.overdue), fmtMoneyWhole2: fmtMoneyWhole(d.payables.overdue) })} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label={t('Net pozisyon')} value={fmtMoney(d.position)} trend={d.position < 0 ? 'bad' : 'neutral'} note={t('Kasa + banka + çek − ödenecek çek')} />
            </Grid>
          </Grid>
          {(d.overdue.inflow > 0 || d.overdue.outflow > 0) && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {t('Vadesi geçmiş ve kapanmamış: giriş {giris}, çıkış {cikis}. Bunlar projeksiyona katılmaz; ayrıca takip edin.', { giris: fmtMoney(d.overdue.inflow), cikis: fmtMoney(d.overdue.outflow) })}
            </Typography>
          )}

          {d.weeks.length === 0 ? (
            <EmptyState title={t('Projeksiyon için kayıt yok')} text={t('Vadeli fatura, çek, sabit maliyet ya da vergi kaydı girildikçe haftalık nakit akışı burada oluşur.')} />
          ) : (
            <Card variant="outlined" sx={{ mb: 2 }} data-tour="h-hazine-grafik">
              <CardContent>
                <ClosingChart weeks={d.weeks} />
              </CardContent>
            </Card>
          )}

          {d.weeks.length > 0 &&
            (narrow ? (
              <Stack component="ul" spacing={1} sx={{ p: 0, m: 0, mb: 2 }} aria-label={t('Haftalık nakit akışı')}>
                {d.weeks.map((w) => (
                  <WeekCard key={w.start} w={w} />
                ))}
              </Stack>
            ) : (
              <TableContainer component={Card} variant="outlined" sx={{ mb: 2 }}>
                <Table size="small" aria-label={t('Haftalık nakit akışı')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Hafta')}</TableCell>
                      <TableCell align="right">{t('Fatura tahsilatı')}</TableCell>
                      <TableCell align="right">{t('Çek tahsilatı')}</TableCell>
                      <TableCell align="right">{t('Giriş|para')}</TableCell>
                      <TableCell align="right">{t('Fatura ödemesi')}</TableCell>
                      <TableCell align="right">{t('Çek ödemesi')}</TableCell>
                      <TableCell align="right">{t('Sabit maliyet')}</TableCell>
                      <TableCell align="right">{t('Vergi')}</TableCell>
                      <TableCell align="right">{t('Çıkış|para')}</TableCell>
                      <TableCell align="right">{t('Net')}</TableCell>
                      <TableCell align="right">{t('Kapanış')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow>
                      <TableCell colSpan={10} sx={{ color: 'text.secondary' }}>
                        {t('Bugünkü pozisyon')}
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtMoney(d.position)}
                      </TableCell>
                    </TableRow>
                    {d.weeks.map((w) => {
                      const neg = w.closing < 0;
                      return (
                        <TableRow key={w.start} sx={neg ? { bgcolor: ds.critSoft, '& td': { color: ds.crit } } : undefined} aria-label={neg ? t('{label}: bakiye eksi', { label: w.label }) : undefined}>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {neg && <WarningAmberIcon fontSize="inherit" sx={{ verticalAlign: '-2px', mr: 0.5 }} aria-hidden />}
                            {w.label}
                          </TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.inflow.invoices)}</TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.inflow.cheques)}</TableCell>
                          <TableCell align="right" sx={{ ...NUM, fontWeight: 600 }}>{fmtMoney(w.inflow.total)}</TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.outflow.invoices)}</TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.outflow.cheques)}</TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.outflow.recurring)}</TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.outflow.taxes)}</TableCell>
                          <TableCell align="right" sx={{ ...NUM, fontWeight: 600 }}>{fmtMoney(w.outflow.total)}</TableCell>
                          <TableCell align="right" sx={NUM}>{fmtMoney(w.net)}</TableCell>
                          <TableCell align="right" sx={{ ...NUM, fontWeight: 650 }}>{fmtMoney(w.closing)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            ))}

          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 650, mb: 1 }}>
            {t('Yaklaşan kalemler')}
          </Typography>
          {d.items.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t('Bu dönemde vadesi gelen kalem yok.')}
            </Typography>
          ) : (
            <Stack component="ul" spacing={0} sx={{ p: 0, m: 0 }} aria-label={t('Yaklaşan kalemler')}>
              {d.items.map((it, i) => (
                <Box component="li" key={i} sx={{ listStyle: 'none', py: 1, borderBottom: 1, borderColor: 'divider' }}>
                  <Stack direction="row" justifyContent="space-between" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                        {it.link ? (
                          <Link component={RouterLink} to={it.link} underline="hover">
                            {it.label}
                          </Link>
                        ) : (
                          it.label
                        )}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {fmtDate(it.date)} · {t(TREASURY_SOURCE_LABEL[it.source])}
                        {it.partyName ? ` · ${it.partyName}` : ''}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ ...NUM, fontWeight: 600, color: it.direction === 'OUT' ? 'error.main' : 'success.main', flexShrink: 0 }}>
                      {it.direction === 'OUT' ? signMark('−') : signMark('+')}
                      {fmtMoney(Math.abs(it.amount))}
                    </Typography>
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            {(() => {
              const [a, rest = ''] = t('Bakiyeyi güncel tutmak için {banka} yükleyin ve {cek} işleyin. Hesaplama günü: {tarih}.', { banka: LINK_A, cek: LINK_B, tarih: fmtDate(d.asOf) }).split(LINK_A);
              const [b, c = ''] = rest.split(LINK_B);
              return (
                <>
                  {a}
                  <Link component={RouterLink} to={TREASURY_PATHS.bank}>{t('banka ekstresini')}</Link>
                  {b}
                  <Link component={RouterLink} to={TREASURY_PATHS.cheques}>{t('çekleri')}</Link>
                  {c}
                </>
              );
            })()}
          </Typography>
        </>
      )}
    </>
  );
}
