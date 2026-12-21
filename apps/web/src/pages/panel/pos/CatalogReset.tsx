/**
 * "Tehlikeli bölge": kataloğu temizleme (deneme verisi). Kurulum asistanı,
 * Excel içe aktarma ya da denemeyle doldurulmuş kataloğu boşaltır.
 * Önizleme pencere açılınca yüklenir; satış geçmişi ya da reçetesi olanlar
 * arşivlenir, gerisi kalıcı silinir. Onay için "TEMİZLE" yazılır.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { t as translate, tx } from '../../../i18n';

export const RESET_WORD = 'TEMİZLE'; // i18n-ignore onay sözcüğü: kullanıcı her dilde bu sözcüğü yazar, karşılaştırma Türkçe

export interface ResetCount {
  total: number;
  remove: number;
  archive: number;
  keptArchived: number;
}

export interface CatalogResetPlan {
  categories: ResetCount;
  items: ResetCount & { withSales: number; withRecipe: number };
  optionGroups: ResetCount & { withSales: number; withRecipe: number };
  setSlots: ResetCount & { withSales: number };
  priceVersions: { drafts: number; scheduled: number };
  openTicketItems: number;
  openTickets: number;
  empty: boolean;
}

/** Yazılan onay metni kabul edilir mi (büyük/küçük harf ve noktasız I fark etmez). */
export function resetConfirmed(text: string): boolean {
  const t = text.trim().toLocaleUpperCase('tr-TR');
  return t === RESET_WORD || t === 'TEMIZLE';
}

const ROWS: { key: 'categories' | 'items' | 'optionGroups' | 'setSlots'; label: string }[] = [
  { key: 'categories', label: tx('Kategori') },
  { key: 'items', label: tx('Ürün') },
  { key: 'optionGroups', label: tx('Seçim grubu') },
  { key: 'setSlots', label: tx('Menü bölümü') },
];

export function CatalogResetCard({ businessId }: { businessId: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<CatalogResetPlan | null>(null);
  return (
    <SectionCard title={translate('Tehlikeli bölge')} subtitle={translate('Geri alınamayan işlemler. Yalnız işletme sahibi ya da işletme yöneticisi yapabilir.')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
        <Box>
          <Typography fontWeight={600}>{translate('Kataloğu temizle (deneme verisi)')}</Typography>
          <Typography variant="body2" color="text.secondary">
            {translate('Kurulum asistanı, Excel ya da denemeyle eklenen kategori, ürün, seçim grubu ve menü bölümlerini kaldırır. Satışı olanlar arşivlenir; satış ve rapor kayıtları silinmez.')}
          </Typography>
        </Box>
        <Button variant="outlined" color="error" onClick={() => { setDone(null); setOpen(true); }} sx={{ flexShrink: 0 }}>
          {translate('Kataloğu temizle')}
        </Button>
      </Stack>
      {done && (
        <Alert severity="success" sx={{ mt: 2 }} onClose={() => setDone(null)}>
          {translate('Katalog temizlendi: {silinen} ürün silindi, {arsivlenen} ürün arşivlendi.', { silinen: done.items.remove, arsivlenen: done.items.archive })}
        </Alert>
      )}
      {open && <CatalogResetDialog businessId={businessId} onClose={() => setOpen(false)} onDone={(p) => { setDone(p); setOpen(false); }} />}
    </SectionCard>
  );
}

export function CatalogResetDialog({ businessId, onClose, onDone }: { businessId: string; onClose(): void; onDone(plan: CatalogResetPlan): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [text, setText] = useState('');
  const q = useAccountQuery<CatalogResetPlan>('pos-catalog-reset', `/pos/menu/reset-preview?businessId=${encodeURIComponent(businessId)}`, true, [businessId]);
  const run = useAccountMutation((api, confirm: string) => api.post<CatalogResetPlan>('/pos/menu/reset', { businessId, confirm }), [...POS_MENU_INVALIDATE, 'pos-catalog-reset', 'pos-price-versions']);
  const plan = q.data;
  const blocked = !!plan && plan.openTicketItems > 0;
  const ok = resetConfirmed(text);
  const busy = run.isPending;
  const drafts = plan ? plan.priceVersions.drafts + plan.priceVersions.scheduled : 0;

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={narrow} fullWidth maxWidth="sm" aria-labelledby="catalog-reset-title">
      <DialogTitle id="catalog-reset-title">{translate('Kataloğu temizle (deneme verisi)')}</DialogTitle>
      <DialogContent dividers>
        {q.isLoading ? (
          <Loading label={translate('Temizlenecekler hesaplanıyor')} />
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : !plan ? null : plan.empty ? (
          <Alert severity="info">{translate('Temizlenecek bir şey yok. Katalog zaten boş; arşivde kalanların satış geçmişi var.')}</Alert>
        ) : (
          <Stack spacing={2}>
            {blocked && (
              <Alert severity="warning">
                {translate('{adisyon} açık adisyonda katalogdaki {urun} ürün kullanılıyor. Adisyonlar kapanınca yeniden deneyin.', { adisyon: plan.openTickets, urun: plan.openTicketItems })}
              </Alert>
            )}
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label={translate('Temizlenecekler')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Kayıt')}</TableCell>
                    <TableCell align="right">{translate('Silinecek')}</TableCell>
                    <TableCell align="right">{translate('Arşivlenecek')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {ROWS.map((r) => (
                    <TableRow key={r.key}>
                      <TableCell component="th" scope="row">{translate(r.label)}</TableCell>
                      <TableCell align="right">{plan[r.key].remove}</TableCell>
                      <TableCell align="right">{plan[r.key].archive}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell component="th" scope="row">{translate('Fiyat versiyonu taslağı')}</TableCell>
                    <TableCell align="right">{drafts}</TableCell>
                    <TableCell align="right">0</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Box>
            <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { mb: 0.5 } }}>
              <Typography component="li" variant="body2">
                {translate('Satış geçmişi olan {satisli} ürün ve reçetesi (stok bağı) olan {receteli} ürün silinmez, arşivlenir; raporlar bozulmaz.', { satisli: plan.items.withSales, receteli: plan.items.withRecipe })}
              </Typography>
              <Typography component="li" variant="body2">
                {translate('Seçeneği satılmış {grup} seçim grubu ve adisyonda kullanılmış {bolum} menü bölümü arşivlenir.', { grup: plan.optionGroups.withSales, bolum: plan.setSlots.withSales })}
              </Typography>
              <Typography component="li" variant="body2">{translate('Satış, adisyon, rapor ve stok kayıtları silinmez. Silinenler geri alınamaz.')}</Typography>
              <Typography component="li" variant="body2">{translate('Satış ekranları menü değişikliğini hemen alır.')}</Typography>
            </Box>
            <TextField
              label={translate('Onaylamak için {RESET_WORD} yazın', { RESET_WORD })}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={blocked || busy}
              autoComplete="off"
              fullWidth
              slotProps={{ htmlInput: { 'aria-describedby': 'catalog-reset-hint' } }}
            />
            <Typography id="catalog-reset-hint" variant="caption" color="text.secondary">
              {translate('Bu işlem işlem geçmişine kaydedilir.')}
            </Typography>
            {run.isError && <ErrorAlert error={run.error} />}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={busy}>{translate('Vazgeç')}</Button>
        {plan && !plan.empty && (
          <Button
            variant="contained"
            color="error"
            disabled={!ok || blocked || busy}
            onClick={() => run.mutate(text.trim(), { onSuccess: (r) => onDone(r) })}
          >
            {busy ? translate('Temizleniyor…') : translate('Kataloğu temizle')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
