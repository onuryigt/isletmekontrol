/** Ürün kartları › Talep izni: seçili kartları şube taleplerine toplu açar ya da kapatır. */
import { Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, List, ListItem, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { useAccountMutation } from '../../../lib/queries';
import type { ProductRow } from '../../../lib/stock';
import { REQUEST_INVALIDATE } from '../../../lib/stockRequests';
import { t } from '../../../i18n';

export function BulkRequestableDialog({ products, max, onClose, onDone }: { products: ProductRow[]; max: number; onClose(): void; onDone(text: string): void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const save = useAccountMutation((api, requestable: boolean) => api.post<{ changed: number }>('/stock/products/bulk-requestable', { ids: [...picked], requestable }), REQUEST_INVALIDATE);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const all = picked.size === Math.min(products.length, max);
  const run = (requestable: boolean) =>
    save.mutate(requestable, {
      onSuccess: (r) => onDone(requestable ? t('{n} ürün şube taleplerine açıldı.', { n: r.changed }) : t('{n} ürün şube taleplerine kapatıldı.', { n: r.changed })),
    });
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Şube taleplerine aç ya da kapat')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('Listede, ekrandaki süzgeçlere uyan ürünler var. Açık ürünleri şubeler Ürün talepleri ekranından isteyebilir.')}
        </Typography>
        <FormControlLabel
          control={<Checkbox checked={all} indeterminate={!all && picked.size > 0} onChange={() => setPicked(new Set(all ? [] : products.slice(0, max).map((p) => p.id)))} />}
          label={t('Hepsini seç ({n})', { n: Math.min(products.length, max) })}
        />
        <List dense disablePadding aria-label={t('Ürünler')}>
          {products.map((p) => (
            <ListItem key={p.id} disableGutters disablePadding secondaryAction={<Typography variant="body2" color="text.secondary">{p.requestable ? t('Talebe açık') : t('Talebe kapalı')}</Typography>}>
              <FormControlLabel
                sx={{ minHeight: 44, pr: 11, overflowWrap: 'anywhere' }}
                disabled={!picked.has(p.id) && picked.size >= max}
                control={<Checkbox checked={picked.has(p.id)} onChange={() => toggle(p.id)} />}
                label={p.name}
              />
            </ListItem>
          ))}
        </List>
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Stack direction="row" spacing={1}>
          <Button variant="outlined" disabled={!picked.size || save.isPending} onClick={() => run(false)}>
            {t('Talebe kapat')}
          </Button>
          <Button variant="contained" disabled={!picked.size || save.isPending} onClick={() => run(true)}>
            {t('Talebe aç')}
          </Button>
        </Stack>
      </DialogActions>
    </Dialog>
  );
}
