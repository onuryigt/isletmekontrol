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

export const RESET_WORD = 'TEMİZLE';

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
  { key: 'categories', label: 'Kategori' },
  { key: 'items', label: 'Ürün' },
  { key: 'optionGroups', label: 'Seçim grubu' },
  { key: 'setSlots', label: 'Menü bölümü' },
];

export function CatalogResetCard({ businessId }: { businessId: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<CatalogResetPlan | null>(null);
  return (
    <SectionCard title="Tehlikeli bölge" subtitle="Geri alınamayan işlemler. Yalnız işletme sahibi ya da işletme yöneticisi yapabilir.">
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
        <Box>
          <Typography fontWeight={600}>Kataloğu temizle (deneme verisi)</Typography>
          <Typography variant="body2" color="text.secondary">
            Kurulum asistanı, Excel ya da denemeyle eklenen kategori, ürün, seçim grubu ve menü bölümlerini kaldırır. Satışı olanlar arşivlenir; satış ve rapor kayıtları silinmez.
          </Typography>
        </Box>
        <Button variant="outlined" color="error" onClick={() => { setDone(null); setOpen(true); }} sx={{ flexShrink: 0 }}>
          Kataloğu temizle
        </Button>
      </Stack>
      {done && (
        <Alert severity="success" sx={{ mt: 2 }} onClose={() => setDone(null)}>
          Katalog temizlendi: {done.items.remove} ürün silindi, {done.items.archive} ürün arşivlendi.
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
      <DialogTitle id="catalog-reset-title">Kataloğu temizle (deneme verisi)</DialogTitle>
      <DialogContent dividers>
        {q.isLoading ? (
          <Loading label="Temizlenecekler hesaplanıyor" />
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : !plan ? null : plan.empty ? (
          <Alert severity="info">Temizlenecek bir şey yok. Katalog zaten boş; arşivde kalanların satış geçmişi var.</Alert>
        ) : (
          <Stack spacing={2}>
            {blocked && (
              <Alert severity="warning">
                {plan.openTickets} açık adisyonda katalogdaki {plan.openTicketItems} ürün kullanılıyor. Adisyonlar kapanınca yeniden deneyin.
              </Alert>
            )}
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label="Temizlenecekler">
                <TableHead>
                  <TableRow>
                    <TableCell>Kayıt</TableCell>
                    <TableCell align="right">Silinecek</TableCell>
                    <TableCell align="right">Arşivlenecek</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {ROWS.map((r) => (
                    <TableRow key={r.key}>
                      <TableCell component="th" scope="row">{r.label}</TableCell>
                      <TableCell align="right">{plan[r.key].remove}</TableCell>
                      <TableCell align="right">{plan[r.key].archive}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell component="th" scope="row">Fiyat versiyonu taslağı</TableCell>
                    <TableCell align="right">{drafts}</TableCell>
                    <TableCell align="right">0</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Box>
            <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { mb: 0.5 } }}>
              <Typography component="li" variant="body2">
                Satış geçmişi olan {plan.items.withSales} ürün ve reçetesi (stok bağı) olan {plan.items.withRecipe} ürün silinmez, arşivlenir; raporlar bozulmaz.
              </Typography>
              <Typography component="li" variant="body2">
                Seçeneği satılmış {plan.optionGroups.withSales} seçim grubu ve adisyonda kullanılmış {plan.setSlots.withSales} menü bölümü arşivlenir.
              </Typography>
              <Typography component="li" variant="body2">Satış, adisyon, rapor ve stok kayıtları silinmez. Silinenler geri alınamaz.</Typography>
              <Typography component="li" variant="body2">Satış ekranları menü değişikliğini hemen alır.</Typography>
            </Box>
            <TextField
              label={`Onaylamak için ${RESET_WORD} yazın`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={blocked || busy}
              autoComplete="off"
              fullWidth
              slotProps={{ htmlInput: { 'aria-describedby': 'catalog-reset-hint' } }}
            />
            <Typography id="catalog-reset-hint" variant="caption" color="text.secondary">
              Bu işlem işlem geçmişine kaydedilir.
            </Typography>
            {run.isError && <ErrorAlert error={run.error} />}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button onClick={onClose} disabled={busy}>Vazgeç</Button>
        {plan && !plan.empty && (
          <Button
            variant="contained"
            color="error"
            disabled={!ok || blocked || busy}
            onClick={() => run.mutate(text.trim(), { onSuccess: (r) => onDone(r) })}
          >
            {busy ? 'Temizleniyor…' : 'Kataloğu temizle'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
