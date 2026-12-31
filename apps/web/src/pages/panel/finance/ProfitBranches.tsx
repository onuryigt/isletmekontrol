/** Şube şube tahmini kâr (docs/sozlesme/sube-kari.md). En kârlı şube üsttedir; fark, nedenini açar. */
import { Alert, Button, Card, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';

import { StackedTable } from '../../../components/table/StackedTable';
import { t as translate } from '../../../i18n';
import type { ProfitBranchRow, ProfitReport } from '../../../lib/finance';
import { fmtMoney, fmtPct } from '../../../lib/format';
import { signedMoney, whyRange, whyTone } from '../../../lib/why';

const num = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;
const wide = { display: { xs: 'none', md: 'table-cell' } } as const;
/** Uyarıda adı yazılan en çok şube; gerisi sayıyla söylenir. */
const NAMES = 5;

/** Satırın kârını olduğundan yüksek gösterebilecek eksikler. */
function notesOf(r: ProfitBranchRow): string[] {
  if (!r.hasRevenue && !r.expenses && !r.fixedCosts && !r.staffCost) return [translate('Kayıt yok')];
  return [
    ...(r.hasRevenue ? [] : [translate('Ciro kaydı yok')]),
    ...(r.expenses || r.fixedCosts ? [] : [translate('Gider girilmemiş')]),
    ...(r.staffStatus === 'OK' ? [] : [translate('Personel maliyeti eksik')]),
    ...(r.unevenFixedCosts ? [translate('Fark sabit maliyetten olabilir')] : []),
    ...(r.hasManualRevenue ? [translate('elle ciro')] : []),
  ];
}

export function ProfitBranches({ report, onWhy }: { report: ProfitReport; onWhy(branch: { id: string; name: string }): void }) {
  const rows = report.rows as ProfitBranchRow[];
  const money = (n: number) => fmtMoney(n, report.currency);
  const losing = rows.filter((r) => r.profit < 0);
  return (
    <>
      {losing.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {losing.length > NAMES
            ? translate('Zarar eden şubeler: {adlar} ve {n} şube daha', { adlar: losing.slice(-NAMES).reverse().map((r) => r.label).join(', '), n: losing.length - NAMES })
            : translate('Zarar eden şubeler: {adlar}', { adlar: [...losing].reverse().map((r) => r.label).join(', ') })}
        </Alert>
      )}
      {rows.some((r) => r.unevenFixedCosts) && (
        <Alert severity="info" sx={{ mb: 2 }}>{translate('Kira gibi aylık maliyetler dönemlerden yalnız birine düşmüş olabilir. Raporda günlere yayma seçeneğini açıp yeniden bakın.')}</Alert>
      )}
      <StackedTable component={Card}>
        <Table size="small" aria-label={translate('Şube şube tahmini kâr')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Şube')}</TableCell>
              <TableCell align="right">{translate('Ciro')}</TableCell>
              <TableCell align="right" sx={wide}>{translate('Gider')}</TableCell>
              <TableCell align="right" sx={wide}>{translate('Sabit maliyet')}</TableCell>
              <TableCell align="right" sx={wide}>{translate('Personel')}</TableCell>
              <TableCell align="right" sx={wide}>{translate('Diğer (tahsilat − ödeme)')}</TableCell>
              <TableCell align="right">{translate('Tahmini kâr')}</TableCell>
              <TableCell align="right">{translate('Marj')}</TableCell>
              <TableCell align="right">{translate('Önceki döneme göre')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => {
              const notes = notesOf(r);
              const diff = r.previousProfit === null ? null : r.profit - r.previousProfit;
              return (
                <TableRow key={r.key}>
                  <TableCell>
                    {r.label}
                    {notes.length > 0 && <Typography variant="caption" color="text.secondary" component="div">{notes.join(' · ')}</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={num}>{money(r.revenue)}</TableCell>
                  <TableCell align="right" sx={{ ...num, ...wide }}>{money(r.expenses)}</TableCell>
                  <TableCell align="right" sx={{ ...num, ...wide }}>{money(r.fixedCosts)}</TableCell>
                  <TableCell align="right" sx={{ ...num, ...wide }}>{r.staffCost === null ? '–' : money(r.staffCost)}</TableCell>
                  <TableCell align="right" sx={{ ...num, ...wide }}>{money(r.otherCollections - r.otherPayments)}</TableCell>
                  <TableCell align="right" sx={{ ...num, fontWeight: 600, color: r.profit < 0 ? 'error.main' : undefined }}>{money(r.profit)}</TableCell>
                  <TableCell align="right" sx={num}>{r.marginPct === null ? '–' : fmtPct(r.marginPct)}</TableCell>
                  <TableCell align="right" sx={num}>
                    {diff === null ? '–' : (
                      <Button size="small" onClick={() => onWhy({ id: r.key, name: r.label })} aria-label={translate('{sube}: {fark}, kâr neden değişti?', { sube: r.label, fark: signedMoney(diff, report.currency) })}
                        sx={{ minHeight: 44, px: 1, marginInline: -1, color: whyTone(diff), textDecoration: 'underline', fontVariantNumeric: 'tabular-nums' }}>
                        {signedMoney(diff, report.currency)}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </StackedTable>
      {report.previous && <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>{translate('Önceki dönem: {onceki}. Farka dokununca nedeni açılır.', { onceki: whyRange(report.previous) })}</Typography>}
    </>
  );
}
