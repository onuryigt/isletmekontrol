import { useState } from 'react';

import { Box, Button, Stack, Typography } from '@mui/material';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { POS_OPS_INVALIDATE, useReasonSuggestions, type OpsAdmin } from '../../../lib/posOps';
import { useAccountMutation } from '../../../lib/queries';
import { touchSx } from './optionShared';

/** Kasada "Diğer" seçilip elle sık yazılan açıklama tek dokunuşla sebep olur; hiç seçilmeyen sebepler topluca arşivlenir. Söylenecek bir şey yoksa çizilmez. */
export function ReasonSuggestions({ data: ops }: { data: OpsAdmin }) {
  const businessId = ops.business.id;
  const { data } = useReasonSuggestions(businessId, !!ops.reasonSuggestions);
  const add = useAccountMutation((api, s: { kind: string; text: string }) => api.post('/pos/ops/reasons', { businessId, kind: s.kind, name: s.text, needsNote: false, keepDefaults: true }), POS_OPS_INVALIDATE);
  const archive = useAccountMutation(async (api, ids: string[]) => { for (const id of ids) await api.patch(`/pos/ops/reasons/${id}`, { archived: true }); }, POS_OPS_INVALIDATE);
  const [asking, setAsking] = useState(false);
  const busy = add.isPending || archive.isPending;
  if (!data || (!data.suggestions.length && !data.unused.length)) return null;
  const label = (kind: string) => ops.reasonKinds.find((k) => k.key === kind)?.label ?? kind;
  const unused = data.unused.map((u) => `${u.name} (${label(u.kind)})`).join(', ');
  return (
    <Box sx={{ mb: 2, p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      {data.suggestions.length > 0 && <>
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('"Diğer" diye sık yazılanlar')}</Typography>
        <Typography variant="body2">{t('Son {n} günde kasada elle yazıldı. Listeye eklerseniz kasada tek dokunuşla seçilir, raporda ayrı sayılır. Kişi adı geçen yazıyı eklemeyin.', { n: fmtNumber(data.days) })}</Typography>
        <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
          {data.suggestions.map((s) => (
            <Stack component="li" key={`${s.kind} ${s.text}`} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                <strong dir="auto">{s.text}</strong>{' · '}{label(s.kind)}{' · '}{t('{days} günde {uses} kez', { days: fmtNumber(s.days), uses: fmtNumber(s.uses) })}
              </Typography>
              <Button size="small" variant="outlined" disabled={busy} sx={touchSx} aria-label={t('"{metin}" açıklamasını {tur} sebeplerine ekle', { metin: s.text, tur: label(s.kind) })} onClick={() => add.mutate(s)}>{t('Sebeplere ekle')}</Button>
            </Stack>
          ))}
        </Stack>
      </>}
      {data.unused.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ mt: data.suggestions.length ? 2 : 0 }}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t('Son {n} günde hiç seçilmeyen sebepler: {sebepler}', { n: fmtNumber(data.days), sebepler: unused })}</Typography>
          <Button size="small" disabled={busy} sx={touchSx} onClick={() => setAsking(true)}>{t('Hepsini arşivle')}</Button>
        </Stack>
      )}
      <ConfirmDialog open={asking} title={t('Arşivlensin mi?')} confirmLabel={t('Arşivle')} text={t('Kasada artık seçilmeyecek: {sebepler}. Arşivden geri alabilirsiniz.', { sebepler: unused })}
        onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); archive.mutate(data.unused.map((u) => u.id)); }} />
      <ErrorAlert error={add.error ?? archive.error} />
    </Box>
  );
}
