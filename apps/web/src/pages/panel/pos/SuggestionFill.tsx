/** Toplu işlemler: "yanında öner" listesi boş ürünlere, birlikte satılanlardan topluca öneri. Onaylanmadan yazılmaz. */
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, FormControlLabel, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtPct } from '../../../lib/format';
import type { MenuAdmin } from '../../../lib/pos';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';

interface FillList { days: number; items: { itemId: string; tickets: number; suggest: { itemId: string; tickets: number; shareBp: number }[] }[] }

export function SuggestionFill({ menu }: { menu: MenuAdmin }) {
  const businessId = menu.business.id;
  const list = useAccountQuery<FillList>('pos-suggestion-fill', `/pos/menu/suggestion-fill?businessId=${businessId}`, !!menu.suggestionLimit && menu.canEditCatalog, [businessId]);
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<{ updated: number; skipped: number } | null>(null);
  const save = useAccountMutation((api, items: object[]) => api.post<{ updated: number; skipped: number }>('/pos/menu/suggestion-fill', { businessId, items }), [...POS_MENU_INVALIDATE, 'pos-suggestion-fill', 'pos-bought-together']);
  const names = new Map(menu.items.map((i) => [i.id, i.name]));
  const rows = (list.data?.items ?? []).filter((r) => names.has(r.itemId) && r.suggest.every((s) => names.has(s.itemId)));
  const chosen = rows.filter((r) => !off.has(r.itemId));
  const toggle = (id: string) => setOff((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });
  const start = () => { save.reset(); setOff(new Set()); setDone(null); setOpen(true); };
  if (!rows.length && !done && !open) return null;
  return (
    <>
      {done && (
        <Alert severity="success" onClose={() => setDone(null)} sx={{ mb: 2 }}>
          {t('{adet} ürüne öneri eklendi.', { adet: done.updated })}{done.skipped ? ` ${t('{adet} ürünün önerisi o arada değiştiği için atlandı.', { adet: done.skipped })}` : ''}
        </Alert>
      )}
      {rows.length > 0 && (
        <Alert severity="info" sx={{ mb: 2, alignItems: 'center' }} action={<Button color="inherit" variant="outlined" onClick={start} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>{t('Önerileri incele')}</Button>}>
          {t('{adet} üründe "Yanında öner" boş. Satışlarınıza göre öneri hazır.', { adet: rows.length })}
        </Alert>
      )}
      <Dialog open={open} onClose={() => !save.isPending && setOpen(false)} fullWidth maxWidth="sm" aria-labelledby="suggestion-fill-title">
        <DialogTitle id="suggestion-fill-title">{t('Satışa göre öneri ekle')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 1 }}>
            {t('Son {gun} günde aynı adisyonda en çok birlikte satılanlar. Seçtikleriniz QR menüde ve kioskta "Yanına ister misiniz?" diye sorulur.', { gun: list.data?.days ?? 90 })}
          </DialogContentText>
          <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {rows.map((r) => (
              <li key={r.itemId}>
                <FormControlLabel sx={{ alignItems: 'flex-start', py: 0.5, mr: 0 }} control={<Checkbox checked={!off.has(r.itemId)} disabled={save.isPending} onChange={() => toggle(r.itemId)} />}
                  label={<>
                    <Typography component="span" display="block" fontWeight={600} sx={{ pt: 1 }}>{names.get(r.itemId)}</Typography>
                    <Typography component="span" display="block" variant="body2" color="text.secondary">{r.suggest.map((s) => `${names.get(s.itemId)} · ${fmtPct(s.shareBp / 100, 0)}`).join(', ')}</Typography>
                  </>} />
              </li>
            ))}
          </Stack>
          <ErrorAlert error={save.error} />
        </DialogContent>
        <DialogActions>
          <Button disabled={save.isPending} onClick={() => setOpen(false)}>{t('Vazgeç')}</Button>
          <Button variant="contained" disabled={!chosen.length || save.isPending}
            onClick={() => save.mutate(chosen.map((r) => ({ itemId: r.itemId, suggestedItemIds: r.suggest.map((s) => s.itemId) })), { onSuccess: (r) => { setDone(r); setOpen(false); } })}>
            {t('{adet} ürüne ekle', { adet: chosen.length })}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
