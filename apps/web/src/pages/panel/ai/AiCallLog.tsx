/** Dış asistan çağrıları: gün gün sayı ve hata, tarih, bağlantı ve sonuç süzgeci. */
import { MenuItem, Pagination, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { type AiConnection, useConnectionCalls } from '../../../lib/ai';
import { fmtDate, fmtDateTime, fmtNumber } from '../../../lib/format';

export function AiCallLog({ connections, all }: { connections: AiConnection[]; all: boolean }) {
  const [f, setF] = useState({ from: '', to: '', connectionId: '', result: '' });
  const [page, setPage] = useState(1);
  const set = (patch: Partial<typeof f>) => { setF({ ...f, ...patch }); setPage(1); };
  // Liste daralınca artık görünmeyen bağlantıyla süzme.
  const connectionId = connections.some((c) => c.id === f.connectionId) ? f.connectionId : '';
  const calls = useConnectionCalls({ ...f, connectionId, all, page });
  const d = calls.data;
  const days = d?.days.filter((x) => x.calls > 0).reverse() ?? [];
  const pages = d ? Math.ceil(d.total / d.pageSize) : 1;
  return (
    <SectionCard title={t('Çağrı kaydı')} subtitle={t('Bağlı asistanların istekleri. Kredi harcamazlar. Tarih seçmezseniz son 30 gün.')}>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <TextField type="date" size="small" label={t('Başlangıç')} value={f.from} onChange={(e) => set({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField type="date" size="small" label={t('Bitiş')} value={f.to} onChange={(e) => set({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField select size="small" label={t('Bağlantı|bağlanma')} value={connectionId} onChange={(e) => set({ connectionId: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {connections.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
        </TextField>
        <TextField select size="small" label={t('Sonuç')} value={f.result} onChange={(e) => set({ result: e.target.value })} sx={{ minWidth: 130 }}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          <MenuItem value="ok">{t('Başarılı')}</MenuItem>
          <MenuItem value="error">{t('Hatalı')}</MenuItem>
        </TextField>
      </Stack>
      <ErrorAlert error={calls.error} onRetry={() => calls.refetch()} />
      {calls.isPending && <Loading rows={3} />}
      {d && !calls.error && (
        <Stack spacing={2}>
          <Typography variant="body2" role="status" fontWeight={600}>{t('{n} çağrı, {hata} hata', { n: fmtNumber(d.total), hata: fmtNumber(d.errors) })}</Typography>
          {days.length > 0 && (
            <TableContainer sx={{ maxHeight: 260 }}>
              <Table size="small" stickyHeader aria-label={t('Günlük çağrılar')}>
                <TableHead><TableRow>
                  <TableCell>{t('Gün')}</TableCell>
                  <TableCell align="right">{t('Çağrı|api')}</TableCell>
                  <TableCell align="right">{t('Hata')}</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {days.map((x) => (
                    <TableRow key={x.day}>
                      <TableCell>{fmtDate(x.day)}</TableCell>
                      <TableCell align="right">{fmtNumber(x.calls)}</TableCell>
                      <TableCell align="right">{fmtNumber(x.errors)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {d.items.length > 0 && (
            <TableContainer>
              <Table size="small" aria-label={t('Çağrı kaydı')}>
                <TableHead><TableRow>
                  <TableCell>{t('Zaman')}</TableCell>
                  <TableCell>{t('Bağlantı|bağlanma')}</TableCell>
                  <TableCell>{t('İstek')}</TableCell>
                  <TableCell>{t('Sonuç')}</TableCell>
                  <TableCell align="right">{t('Süre')}</TableCell>
                </TableRow></TableHead>
                <TableBody>
                  {d.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</TableCell>
                      <TableCell>{r.connectionName}{all ? ` · ${r.personName}` : ''}</TableCell>
                      <TableCell>{r.tool ?? r.method}</TableCell>
                      <TableCell>{r.ok ? <StatusBadge status="ahead" label={t('Başarılı')} /> : <StatusBadge status="critical" label={r.error ?? t('Hata')} />}</TableCell>
                      <TableCell align="right">{t('{n} ms', { n: fmtNumber(r.durationMs) })}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {pages > 1 && <Pagination count={pages} page={page} onChange={(_e, p) => setPage(p)} />}
        </Stack>
      )}
    </SectionCard>
  );
}
