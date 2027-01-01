import { Box, Button, Stack, Typography } from '@mui/material';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { POS_NOTES_INVALIDATE, useNoteSuggestions } from '../../../lib/posPanel';
import { touchSx } from './optionShared';

/** Kasada elle sık yazılan notlar tek dokunuşla hazır not olur; kullanılmayan hazır notlar topluca arşivlenir. Söylenecek bir şey yoksa çizilmez. */
export function NoteSuggestions({ businessId }: { businessId: string }) {
  const { data } = useNoteSuggestions(businessId);
  const add = useAccountMutation((api, text: string) => api.post('/pos/note-presets', { businessId, text }), POS_NOTES_INVALIDATE);
  const archive = useAccountMutation(async (api, ids: string[]) => { for (const id of ids) await api.patch(`/pos/note-presets/${id}`, { archived: true }); }, POS_NOTES_INVALIDATE);
  const busy = add.isPending || archive.isPending;
  if (!data || (!data.suggestions.length && !data.unused.length)) return null;
  return (
    <Box sx={{ mb: 2, p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
      {data.suggestions.length > 0 && <>
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 600 }}>{t('Kasada sık yazılan notlar')}</Typography>
        <Typography variant="body2">{t('Son {n} günde elle yazıldı. Hazır nota çevirirseniz bütün ürünlerde tek dokunuşla eklenir.', { n: data.days })}</Typography>
        <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
          {data.suggestions.map((s) => (
            <Stack component="li" key={s.text} direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between">
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                <strong dir="auto">{s.text}</strong>{' · '}{t('{days} günde {uses} kez', { days: fmtNumber(s.days), uses: fmtNumber(s.uses) })}{' · '}{t('en çok: {urunler}', { urunler: s.items.join(', ') })}
              </Typography>
              <Button size="small" variant="outlined" disabled={busy} sx={touchSx} aria-label={t('"{metin}" notunu hazır nota çevir', { metin: s.text })} onClick={() => add.mutate(s.text)}>{t('Hazır nota çevir')}</Button>
            </Stack>
          ))}
        </Stack>
      </>}
      {data.unused.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" justifyContent="space-between" sx={{ mt: data.suggestions.length ? 2 : 0 }}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{t('Son {n} günde hiç kullanılmayan hazır notlar: {notlar}', { n: data.days, notlar: data.unused.map((u) => u.text).join(', ') })}</Typography>
          <Button size="small" disabled={busy} sx={touchSx} onClick={() => archive.mutate(data.unused.map((u) => u.id))}>{t('Hepsini arşivle')}</Button>
        </Stack>
      )}
      <ErrorAlert error={add.error ?? archive.error} />
    </Box>
  );
}
