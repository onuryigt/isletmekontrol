import { Box, Stack, Typography } from '@mui/material';

import type { CorrectionRow } from '../../api/phase41';
import { fmtDateTime } from '../../lib/format';
import { useCorrections } from '../../lib/phase41';
import { t, t as translate } from '../../i18n';

const when = (v?: string | null) => (v ? fmtDateTime(v) : 'yok');

/** "09:00 – 17:00" yerine tarihli tam değer: düzeltme başka güne taşımış olabilir. */
export function valuesText(v: CorrectionRow['oldValues']): string {
  if (!v) return t('kayıt yok');
  const department = v.department === undefined ? '' : ` · ${v.department ?? t('Bölümsüz|çalışma')}`;
  return `${when(v.clockInAt)} – ${v.clockOutAt ? when(v.clockOutAt) : t('çıkış yok')}${department}`;
}

/** Bir giriş-çıkış kaydının düzeltme geçmişi: eski değer, yeni değer, neden, kim. */
export function CorrectionHistory({ recordId }: { recordId: string }) {
  const history = useCorrections({ attendanceRecordId: recordId });
  const rows = history.data ?? [];
  if (!rows.length) return null;
  return (
    <Box component="section" aria-label={t('Düzeltme geçmişi')}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {t('Düzeltme geçmişi ({n})', { n: rows.length })}
      </Typography>
      <Stack spacing={1}>
        {rows.map((h) => (
          <Box key={h.id} sx={{ bgcolor: h.status === 'PENDING' ? 'warning.light' : 'background.default', borderRadius: '10px', p: 1.5 }}>
            <Typography variant="body2" fontWeight={600}>
              {h.kindLabel} · {h.statusLabel}
            </Typography>
            {h.kind !== 'CREATE' && (
              <Typography variant="body2" color="text.secondary">
                {t('Eski: {deger}', { deger: valuesText(h.oldValues) })}
              </Typography>
            )}
            {h.kind !== 'DELETE' && (
              <Typography variant="body2" color="text.secondary">
                {t('Yeni: {deger}', { deger: valuesText(h.newValues) })}
              </Typography>
            )}
            <Typography variant="body2">{t('Neden: {neden}', { neden: h.reason })}</Typography>
            <Typography variant="caption" color="text.secondary">
              {h.requestedByName ?? translate('Bilinmiyor')} · {fmtDateTime(h.createdAt)}
              {h.decidedByName && h.status !== 'APPLIED' ? ` · ${t('yanıtlayan {kisi}', { kisi: h.decidedByName })}` : ''}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
