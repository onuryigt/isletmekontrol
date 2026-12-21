/**
 * u-merkez F12: yerel kasa ajanı arıza kayıtları. Ajan "koptu" eşiğini aşınca
 * arıza kendiliğinden açılır, yeniden sinyal gelince kapanır ve kesinti süresi
 * ölçülür. Üstte şube bazında özet (arıza sayısı, açık, ortalama kapanış,
 * en uzun kesinti), altta son arızalar.
 */
import { Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';

import { ResponsiveTable } from '../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../components/ui';
import { fmtDateTime } from '../../lib/format';
import { useSession } from '../../lib/session';

export interface AgentFault {
  id: string;
  branchId: string;
  branchName: string;
  sourceName: string;
  agentId: string | null;
  agentName: string;
  hostname: string | null;
  downSince: string;
  detectedAt: string;
  closedAt: string | null;
  closeReason: string | null;
  closeLabel: string | null;
  minutes: number;
  lastError: string | null;
}

export interface BranchFaultSummary {
  branchId: string;
  branchName: string;
  count: number;
  open: number;
  totalMinutes: number;
  avgMinutes: number | null;
  longestMinutes: number;
  lastAt: string | null;
}

export interface AgentFaultList {
  from: string;
  to: string;
  items: AgentFault[];
  branches: BranchFaultSummary[];
}

/** 75 → "1 sa 15 dk", 1500 → "1 gün 1 sa". */
export function minutesText(m: number | null): string {
  if (m === null) return '—';
  if (m < 60) return `${m} dk`;
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  if (days) return `${days} gün${hours ? ` ${hours} sa` : ''}`;
  return `${hours} sa${mins ? ` ${mins} dk` : ''}`;
}

export function AgentFaultsSection() {
  const { api, accountId } = useSession();
  const faults = useQuery({ queryKey: ['pos-agent-faults', accountId], queryFn: () => api.get<AgentFaultList>('/pos-hub/faults'), enabled: !!accountId });
  const branches = faults.data?.branches ?? [];
  const items = faults.data?.items ?? [];

  return (
    <SectionCard title="Ajan arızaları" subtitle="Son 90 gün. Ajan 30 dakika sinyal göndermeyince arıza kendiliğinden açılır, sinyal dönünce kapanır; süre kesintinin başından (son sinyal) dönüşe kadar ölçülür.">
      <Stack spacing={2}>
        <ResponsiveTable
          label="Şube bazında arıza özeti"
          rows={branches}
          rowKey={(b) => b.branchId}
          loading={faults.isPending}
          error={faults.error}
          empty="Bu dönemde ajan arızası yok."
          card={(b) => ({
            title: b.branchName,
            badge: b.open ? <StatusBadge status="behind" label={`${b.open} açık`} /> : undefined,
            fields: [
              { label: 'Arıza', value: b.count },
              { label: 'Ortalama kapanış', value: minutesText(b.avgMinutes) },
              { label: 'En uzun kesinti', value: minutesText(b.longestMinutes) },
              { label: 'Toplam kesinti', value: minutesText(b.totalMinutes) },
            ],
          })}
        >
          <TableContainer>
            <Table size="small" aria-label="Şube bazında arıza özeti">
              <TableHead>
                <TableRow>
                  <TableCell>Şube</TableCell>
                  <TableCell align="right">Arıza</TableCell>
                  <TableCell align="right">Açık</TableCell>
                  <TableCell align="right">Ortalama kapanış</TableCell>
                  <TableCell align="right">En uzun kesinti</TableCell>
                  <TableCell align="right">Toplam kesinti</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {branches.map((b) => (
                  <TableRow key={b.branchId}>
                    <TableCell>{b.branchName}</TableCell>
                    <TableCell align="right">{b.count}</TableCell>
                    <TableCell align="right">{b.open ? <StatusBadge status="behind" label={String(b.open)} /> : 0}</TableCell>
                    <TableCell align="right">{minutesText(b.avgMinutes)}</TableCell>
                    <TableCell align="right">{minutesText(b.longestMinutes)}</TableCell>
                    <TableCell align="right">{minutesText(b.totalMinutes)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </ResponsiveTable>

        {items.length > 0 && (
          <>
            <Typography variant="subtitle2">Son arızalar</Typography>
            <ResponsiveTable
              label="Ajan arızaları"
              rows={items}
              rowKey={(f) => f.id}
              card={(f) => ({
                title: `${f.branchName} · ${f.agentName}`,
                subtitle: `${fmtDateTime(f.downSince)} başladı`,
                badge: <StatusBadge status={f.closedAt ? 'ahead' : 'behind'} label={f.closedAt ? 'Kapandı' : 'Açık'} />,
                fields: [
                  { label: 'Süre', value: minutesText(f.minutes) },
                  { label: 'Kapanış', value: f.closeLabel ?? 'Sürüyor' },
                ],
              })}
            >
              <TableContainer>
                <Table size="small" aria-label="Ajan arızaları">
                  <TableHead>
                    <TableRow>
                      <TableCell>Şube ve ajan</TableCell>
                      <TableCell>Başladı</TableCell>
                      <TableCell>Durum</TableCell>
                      <TableCell align="right">Süre</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {items.map((f) => (
                      <TableRow key={f.id} data-testid={`agent-fault-${f.id}`}>
                        <TableCell>
                          {f.branchName}
                          <Typography variant="caption" color="text.secondary" component="div">
                            {[f.agentName, f.hostname].filter(Boolean).join(' · ')}
                          </Typography>
                          {f.lastError && (
                            <Typography variant="caption" color="error" component="div">
                              Son hata: {f.lastError}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>{fmtDateTime(f.downSince)}</TableCell>
                        <TableCell>
                          <StatusBadge status={f.closedAt ? 'ahead' : 'behind'} label={f.closedAt ? (f.closeLabel ?? 'Kapandı') : 'Açık, sürüyor'} />
                        </TableCell>
                        <TableCell align="right">{minutesText(f.minutes)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          </>
        )}
      </Stack>
    </SectionCard>
  );
}
