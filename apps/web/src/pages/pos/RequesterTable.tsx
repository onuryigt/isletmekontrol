/**
 * Onay talepleri geçmişinde talep edene göre özet: kaç talep, kaçı
 * onaylandı, reddedildi ya da süresi doldu, onaylanma oranı ve toplam tutar.
 * Satıra basınca liste o kişiye süzülür.
 */
import { Button, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';

import { ResponsiveTable } from '../../components/ResponsiveTable';
import { fmtMoney } from '../../lib/format';
import type { RequesterSummary } from './approvals';

const rate = (r: RequesterSummary) => (r.approvalRate == null ? '—' : `%${r.approvalRate}`);

export function RequesterTable({ rows, selected, onSelect }: { rows: RequesterSummary[]; selected?: string; onSelect(id: string | null): void }) {
  const label = 'Talep edene göre özet';
  const toggle = (id: string) => onSelect(selected === id ? null : id);
  return (
    <section aria-label={label}>
      <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, mb: 1 }}>
        Talep edene göre
      </Typography>
      <ResponsiveTable
        label={label}
        rows={rows}
        rowKey={(r) => r.requesterId}
        card={(r) => ({
          title: r.name,
          amount: fmtMoney(r.amount),
          amountLabel: 'Toplam tutar',
          fields: [
            { label: 'Talep', value: r.total },
            { label: 'Onaylanan', value: r.approved },
            { label: 'Reddedilen', value: r.rejected },
            { label: 'Süresi dolan', value: r.expired },
            { label: 'Onay oranı', value: rate(r) },
          ],
          onOpen: () => toggle(r.requesterId),
        })}
      >
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>Talep eden</TableCell>
              <TableCell align="right">Talep</TableCell>
              <TableCell align="right">Onaylanan</TableCell>
              <TableCell align="right">Reddedilen</TableCell>
              <TableCell align="right">Süresi dolan</TableCell>
              <TableCell align="right">Onay oranı</TableCell>
              <TableCell align="right">Toplam tutar</TableCell>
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
                <TableCell align="right">{fmtMoney(r.amount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ResponsiveTable>
    </section>
  );
}
