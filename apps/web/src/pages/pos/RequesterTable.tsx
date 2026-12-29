/**
 * Onay talepleri geçmişinde talep edene göre özet: kaç talep, kaçı
 * onaylandı, reddedildi ya da süresi doldu, onaylanma oranı ve toplam tutar.
 * Satıra basınca liste o kişiye süzülür.
 */
import { Button, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';

import { ResponsiveTable } from '../../components/ResponsiveTable';
import { t } from '../../i18n';
import { fmtRecordedMoney, fmtPct, recordedCurrency } from '../../lib/format';
import type { RequesterSummary, RequestRow } from './approvals';

const rate = (r: RequesterSummary) => (r.approvalRate == null ? '—' : fmtPct(r.approvalRate));

// Sunucunun kişi toplamı farklı para birimlerini içerebilir. Satırları
// yalnız kapsam ve tutar doğrulanabiliyorsa ayrı birimlerde göster.
function amountsByRequester(requests: RequestRow[]) {
  const groups = new Map<string, { ids: Set<string>; totals: Map<string, number>; sum: number }>();
  const invalid = new Set<string>();
  for (const row of requests) {
    const who = row.requesterId;
    if (!who) continue;
    const currency = recordedCurrency(row.snapshot?.currency);
    const group = groups.get(who) ?? { ids: new Set<string>(), totals: new Map<string, number>(), sum: 0 };
    if (row.hidden || !currency || !row.id || group.ids.has(row.id) || !Number.isSafeInteger(row.amount) || row.amount < 0) {
      invalid.add(who);
      continue;
    }
    group.ids.add(row.id);
    group.sum += row.amount;
    group.totals.set(currency, (group.totals.get(currency) ?? 0) + row.amount);
    groups.set(who, group);
  }
  return (r: RequesterSummary) => {
    const group = groups.get(r.requesterId);
    if (!group || invalid.has(r.requesterId) || group.ids.size !== r.total ||
        !Number.isSafeInteger(group.sum) || group.sum !== r.amount) return '—';
    return Array.from(group.totals, ([currency, amount]) => fmtRecordedMoney(amount, currency)).join(' · ');
  };
}

export function RequesterTable({ rows, requests = [], selected, onSelect }: { requests?: RequestRow[]; rows: RequesterSummary[]; selected?: string; onSelect(id: string | null): void }) {
  const amountOf = amountsByRequester(requests);
  const label = t('Talep edene göre özet');
  const toggle = (id: string) => onSelect(selected === id ? null : id);
  return (
    <section aria-label={label}>
      <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, mb: 1 }}>
        {t('Talep edene göre')}
      </Typography>
      <ResponsiveTable
        label={label}
        rows={rows}
        rowKey={(r) => r.requesterId}
        card={(r) => ({
          title: r.name,
          amount: amountOf(r),
          amountLabel: t('Toplam tutar'),
          fields: [
            { label: t('Talep'), value: r.total },
            { label: t('Onaylanan'), value: r.approved },
            { label: t('Reddedilen'), value: r.rejected },
            { label: t('Süresi dolan|durum'), value: r.expired },
            { label: t('Onay oranı'), value: rate(r) },
          ],
          onOpen: () => toggle(r.requesterId),
        })}
      >
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>{t('Talep eden')}</TableCell>
              <TableCell align="right">{t('Talep')}</TableCell>
              <TableCell align="right">{t('Onaylanan')}</TableCell>
              <TableCell align="right">{t('Reddedilen')}</TableCell>
              <TableCell align="right">{t('Süresi dolan|durum')}</TableCell>
              <TableCell align="right">{t('Onay oranı')}</TableCell>
              <TableCell align="right">{t('Toplam tutar')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.requesterId} selected={selected === r.requesterId}>
                <TableCell>
                  <Button size="small" sx={{ p: 0, minWidth: 0 }} onClick={() => toggle(r.requesterId)}>
                    {r.name}
                  </Button>
                </TableCell>
                <TableCell align="right">{r.total}</TableCell>
                <TableCell align="right">{r.approved}</TableCell>
                <TableCell align="right">{r.rejected}</TableCell>
                <TableCell align="right">{r.expired}</TableCell>
                <TableCell align="right">{rate(r)}</TableCell>
                <TableCell align="right">{amountOf(r)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ResponsiveTable>
    </section>
  );
}
