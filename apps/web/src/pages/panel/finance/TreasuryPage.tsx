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
import { StatTile } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { financeQs } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtMoneyWhole } from '../../../lib/format';
import { TREASURY_PATHS, TREASURY_SOURCE_LABEL, type TreasuryWeek, useTreasury, WEEK_OPTIONS } from '../../../lib/treasury';
import { ExportButtons } from './common';
import { BusinessSelect, NUM, useLedgerBranches } from './ledgerCommon';

/** Kümülatif kapanış grafiği: eksi değerleri sıfır çizgisinin altında, kırmızı çizer. */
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
        Hafta sonu tahmini bakiye
      </Typography>
      <Box sx={{ width: '100%', overflowX: 'auto' }}>
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-labelledby={titleId} preserveAspectRatio="none" style={{ display: 'block', minWidth: 300 }}>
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
    <Card variant="outlined" component="li" sx={{ listStyle: 'none', borderColor: neg ? 'error.main' : undefined }} aria-label={`${w.label}${neg ? ', bakiye eksi' : ''}`}>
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
        <Typography variant="caption" color="text.secondary" component="div" sx={NUM}>
          Giriş {fmtMoney(w.inflow.total)} · Çıkış {fmtMoney(w.outflow.total)} · Net {fmtMoney(w.net)}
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
        title="Hazine ve nakit akışı"
        subtitle="Kasa, banka ve çekleriniz bir arada; önümüzdeki haftalarda vadesi gelen alacak, borç, sabit maliyet ve vergilerle tahmini bakiye."
        action={d && <ExportButtons path={`/finance/treasury/export${financeQs({ businessId, weeks })}`} name="nakit-akisi" />}
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler">
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField select size="small" label="Projeksiyon" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} sx={{ minWidth: 140 }}>
          {WEEK_OPTIONS.map((n) => (
            <MenuItem key={n} value={n}>
              {n} hafta
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {(scope.scope.isPending || (q.isPending && !!businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? q.error} />
      {scope.scope.data && !businessId && <EmptyState title="Erişebildiğiniz işletme yok" text="Hazine görünümü işletme düzeyindedir; yetkili kişiden finans izni isteyin." />}

      {d && (
        <>
          {d.lowestClosing && d.lowestClosing.amount < 0 && (
            <Alert severity="error" icon={<WarningAmberIcon />} sx={{ mb: 2 }}>
              Tahmini bakiye {d.lowestClosing.week} haftasında {fmtMoney(d.lowestClosing.amount)} ile eksiye düşüyor. Tahsilatları öne çekmeyi ya da ödemeleri ertelemeyi
              değerlendirin.{negWeeks.length > 1 ? ` Toplam ${negWeeks.length} hafta eksi kapanıyor.` : ''}
            </Alert>
          )}
          <Grid container spacing={1.5} sx={{ mb: 2 }} data-tour="h-hazine-ozet">
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label="Kasa" value={fmtMoney(d.cash.total)} note={`${d.cash.branches.length} şube`} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile
                label="Banka"
                value={fmtMoney(d.banks.total)}
                note={d.banks.withoutRate?.length ? `Kur girilmeyen döviz hesabı katılmadı: ${d.banks.withoutRate.join(', ')}` : `${d.banks.accounts.length} hesap${d.banks.accounts.some((b) => b.currency && b.currency !== 'TRY') ? ' · döviz TL karşılığıyla' : ''}`}
              />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label="Portföydeki çek" value={fmtMoney(d.cheques.receivedPortfolio)} note={`${d.cheques.receivedCount} adet`} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label="Ödenecek çek" value={fmtMoney(d.cheques.issuedOutstanding)} note={`${d.cheques.issuedCount} adet`} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label="Açık alacak / borç" value={`${fmtMoneyWhole(d.receivables.open)} / ${fmtMoneyWhole(d.payables.open)}`} note={`Vadesi geçen ${fmtMoneyWhole(d.receivables.overdue)} / ${fmtMoneyWhole(d.payables.overdue)}`} />
            </Grid>
            <Grid size={{ xs: 6, md: 4, lg: 2 }}>
              <StatTile label="Net pozisyon" value={fmtMoney(d.position)} trend={d.position < 0 ? 'bad' : 'neutral'} note="Kasa + banka + çek − ödenecek çek" />
            </Grid>
          </Grid>
          {(d.overdue.inflow > 0 || d.overdue.outflow > 0) && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Vadesi geçmiş ve kapanmamış: giriş {fmtMoney(d.overdue.inflow)}, çıkış {fmtMoney(d.overdue.outflow)}. Bunlar projeksiyona katılmaz; ayrıca takip edin.
            </Typography>
          )}

          {d.weeks.length === 0 ? (
            <EmptyState title="Projeksiyon için kayıt yok" text="Vadeli fatura, çek, sabit maliyet ya da vergi kaydı girildikçe haftalık nakit akışı burada oluşur." />
          ) : (
            <Card variant="outlined" sx={{ mb: 2 }} data-tour="h-hazine-grafik">
              <CardContent>
                <ClosingChart weeks={d.weeks} />
              </CardContent>
            </Card>
          )}

          {d.weeks.length > 0 &&
            (narrow ? (
              <Stack component="ul" spacing={1} sx={{ p: 0, m: 0, mb: 2 }} aria-label="Haftalık nakit akışı">
                {d.weeks.map((w) => (
                  <WeekCard key={w.start} w={w} />
                ))}
              </Stack>
            ) : (
              <TableContainer component={Card} variant="outlined" sx={{ mb: 2 }}>
                <Table size="small" aria-label="Haftalık nakit akışı">
                  <TableHead>
                    <TableRow>
                      <TableCell>Hafta</TableCell>
                      <TableCell align="right">Fatura tahsilatı</TableCell>
                      <TableCell align="right">Çek tahsilatı</TableCell>
                      <TableCell align="right">Giriş</TableCell>
                      <TableCell align="right">Fatura ödemesi</TableCell>
                      <TableCell align="right">Çek ödemesi</TableCell>
                      <TableCell align="right">Sabit maliyet</TableCell>
                      <TableCell align="right">Vergi</TableCell>
                      <TableCell align="right">Çıkış</TableCell>
                      <TableCell align="right">Net</TableCell>
                      <TableCell align="right">Kapanış</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    <TableRow>
                      <TableCell colSpan={10} sx={{ color: 'text.secondary' }}>
                        Bugünkü pozisyon
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {fmtMoney(d.position)}
                      </TableCell>
                    </TableRow>
                    {d.weeks.map((w) => {
                      const neg = w.closing < 0;
                      return (
                        <TableRow key={w.start} sx={neg ? { bgcolor: ds.critSoft, '& td': { color: ds.crit } } : undefined} aria-label={neg ? `${w.label}: bakiye eksi` : undefined}>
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
            Yaklaşan kalemler
          </Typography>
          {d.items.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              Bu dönemde vadesi gelen kalem yok.
            </Typography>
          ) : (
            <Stack component="ul" spacing={0} sx={{ p: 0, m: 0 }} aria-label="Yaklaşan kalemler">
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
                        {fmtDate(it.date)} · {TREASURY_SOURCE_LABEL[it.source]}
                        {it.partyName ? ` · ${it.partyName}` : ''}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ ...NUM, fontWeight: 600, color: it.direction === 'OUT' ? 'error.main' : 'success.main', flexShrink: 0 }}>
                      {it.direction === 'OUT' ? '−' : '+'}
                      {fmtMoney(Math.abs(it.amount))}
                    </Typography>
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Bakiyeyi güncel tutmak için <Link component={RouterLink} to={TREASURY_PATHS.bank}>banka ekstresini</Link> yükleyin ve{' '}
            <Link component={RouterLink} to={TREASURY_PATHS.cheques}>çekleri</Link> işleyin. Hesaplama günü: {fmtDate(d.asOf)}.
          </Typography>
        </>
      )}
    </>
  );
}
