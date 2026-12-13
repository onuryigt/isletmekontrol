import { Box, Stack, Typography } from '@mui/material';

import type { CorrectionRow } from '../../api/phase41';
import { fmtDateTime } from '../../lib/format';
import { useCorrections } from '../../lib/phase41';

const when = (v?: string | null) => (v ? fmtDateTime(v) : 'yok');

/** "09:00 – 17:00" yerine tarihli tam değer: düzeltme başka güne taşımış olabilir. */
export function valuesText(v: CorrectionRow['oldValues']): string {
  if (!v) return 'kayıt yok';
  return `${when(v.clockInAt)} – ${v.clockOutAt ? when(v.clockOutAt) : 'çıkış yok'}`;
}

/** Bir giriş-çıkış kaydının düzeltme geçmişi: eski değer, yeni değer, neden, kim. */
export function CorrectionHistory({ recordId }: { recordId: string }) {
  const history = useCorrections({ attendanceRecordId: recordId });
  const rows = history.data ?? [];
  if (!rows.length) return null;
  return (
    <Box component="section" aria-label="Düzeltme geçmişi">
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        Düzeltme geçmişi ({rows.length})
      </Typography>
      <Stack spacing={1}>
        {rows.map((h) => (
          <Box key={h.id} sx={{ borderLeft: 3, borderColor: h.status === 'PENDING' ? 'warning.main' : 'divider', pl: 1.5 }}>
            <Typography variant="body2" fontWeight={600}>
              {h.kindLabel} · {h.statusLabel}
            </Typography>
            {h.kind !== 'CREATE' && (
              <Typography variant="body2" color="text.secondary">
                Eski: {valuesText(h.oldValues)}
              </Typography>
            )}
            {h.kind !== 'DELETE' && (
              <Typography variant="body2" color="text.secondary">
                Yeni: {valuesText(h.newValues)}
              </Typography>
            )}
            <Typography variant="body2">Neden: {h.reason}</Typography>
            <Typography variant="caption" color="text.secondary">
              {h.requestedByName ?? 'Bilinmiyor'} · {fmtDateTime(h.createdAt)}
              {h.decidedByName && h.status !== 'APPLIED' ? ` · yanıtlayan ${h.decidedByName}` : ''}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
