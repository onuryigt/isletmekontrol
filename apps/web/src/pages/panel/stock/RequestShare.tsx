/**
 * Depodaki mal bütün taleplere yetmiyorsa kime ne kadar gitmeli
 * (docs/sozlesme/talep-paylasimi.md). Onay penceresinde bu talebin payını
 * yazar, bekleyen talepler listesinde şubelerin payını yan yana gösterir.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading, useSteadyClose } from '../../../components/common';
import { t } from '../../../i18n';
import { fmtQty } from '../../../lib/stock';
import { type RequestLine, type ShareBranch, type ShareItem, useRequestShare } from '../../../lib/stockRequests';

const days = (n: number) => fmtQty(n);

function why(b: ShareBranch) {
  if (b.hidden) return t('Stoğunu görme yetkiniz yok; isteği bir haftalık ihtiyaç sayıldı.');
  if (b.daysNow === null || b.daysAfter === null) return t('Günlük kullanımı bilinmiyor; isteği bir haftalık ihtiyaç sayıldı.');
  return t('Elindeki {once} gün yeter; bununla {sonra} gün.', { once: days(b.daysNow), sonra: days(b.daysAfter) });
}

function Shares({ item, onOpen }: { item: ShareItem; onOpen?(id: string): void }) {
  const qty = (n: number) => `${fmtQty(n)} ${item.unit}`;
  return (
    <Box component="ul" aria-label={t('{urun}: şubelerin payı', { urun: item.productName })} sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {item.branches.map((b) => (
        <Box component="li" key={b.branchId} sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
          <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
            {t('{sube}: {miktar} ({istenen} istedi)', { sube: b.branchName, miktar: qty(b.quantity), istenen: qty(b.asked) })}
          </Typography>
          <Typography variant="body2">{why(b)}</Typography>
          {!!b.carried && <Typography variant="body2">{t('Bunun {miktar} kadarı önceki onaydan sonraki sevkiyata bırakılmıştı.', { miktar: qty(b.carried) })}</Typography>}
          {!item.packQuantity && !!b.packQuantity && <Typography variant="body2">{t('Koliyle istedi; payı {miktar} kolinin katıdır.', { miktar: qty(b.packQuantity) })}</Typography>}
          {onOpen && b.requests.map((r) => (
            <Button key={r.id} onClick={() => onOpen(r.id)} sx={{ minHeight: 44 }}>
              {t('{belge} talebini aç', { belge: r.documentNo })}
            </Button>
          ))}
        </Box>
      ))}
      {item.keep && (
        <Box component="li" sx={{ py: 0.75, borderTop: 1, borderColor: 'divider' }}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {t('{sube} kendi kullanımı için {miktar} ayırır; {gun} gün yeter.', { sube: item.keep.branchName, miktar: qty(item.keep.quantity), gun: days(item.keep.daysAfter ?? 0) })}
          </Typography>
        </Box>
      )}
      {!!item.packQuantity && <Typography variant="body2">{t('Paylar {miktar} kolinin katıdır.', { miktar: qty(item.packQuantity) })}</Typography>}
    </Box>
  );
}

const summary = (i: ShareItem) => t('{urun}: {istenen} isteniyor, {eldeki} dağıtılabilir.', { urun: i.productName, istenen: `${fmtQty(i.asked)} ${i.unit}`, eldeki: `${fmtQty(i.free)} ${i.unit}` });

/** Onay penceresinde: bu talebin payı ve tek dokunuşla yazma. Mal yetiyorsa hiç çizilmez. */
export function ApproveShare({ requestId, lines, onApply }: { requestId: string; lines: RequestLine[]; onApply(values: { lineId: string; quantity: number }[]): void }) {
  const [open, setOpen] = useState(false);
  const items = useRequestShare({ requestId }).data?.items ?? [];
  if (!items.length) return null;
  const mine = (i: ShareItem) => i.branches.flatMap((b) => b.requests).find((r) => r.id === requestId)?.lines ?? [];
  return (
    <Alert severity="warning" sx={{ mb: 2, '& .MuiAlert-message': { flex: 1, minWidth: 0 } }}>
      <Typography sx={{ fontWeight: 600 }}>{t('Depodaki mal bekleyen taleplerin hepsine yetmiyor')}</Typography>
      {items.map((i) => (
        <Box key={i.productId} sx={{ mt: 0.75 }}>
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {summary(i)}{' '}
            <b>{t('Bu talebe önerilen: {miktar}.', { miktar: mine(i).map((l) => `${fmtQty(l.quantity)} ${lines.find((x) => x.id === l.lineId)?.unit ?? ''}`).join(' + ') })}</b>
          </Typography>
          {open && <Shares item={i} />}
        </Box>
      ))}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, mt: 0.5 }}>
        <Button color="inherit" variant="outlined" onClick={() => onApply(items.flatMap(mine))} sx={{ minHeight: 44 }}>
          {t('Önerilen miktarı yaz')}
        </Button>
        <Button color="inherit" aria-expanded={open} onClick={() => setOpen(!open)} sx={{ minHeight: 44 }}>
          {open ? t('Payları gizle') : t('Kime ne kadar, neden?')}
        </Button>
      </Box>
    </Alert>
  );
}

/** Bekleyen talepler listesinden: ürünün bütün şubelere payı. */
export function ShareDialog({ supplyWarehouseId, productId, productName, onOpen, onClose }: { supplyWarehouseId: string; productId: string; productName: string; onOpen(id: string): void; onClose(): void }) {
  const share = useRequestShare({ supplyWarehouseId, productId });
  const item = share.data?.items[0];
  const steady = useSteadyClose(true, onClose);
  return (
    <Dialog open onClose={steady} maxWidth="sm" fullWidth>
      <DialogTitle>{t('{urun} nasıl paylaştırılır?', { urun: productName })}</DialogTitle>
      <DialogContent>
        {share.isPending && <Loading rows={2} label={t('Paylar hesaplanıyor')} />}
        <ErrorAlert error={share.error} />
        {share.data && !item && <Alert severity="info">{t('Depodaki mal bekleyen taleplere yetiyor.')}</Alert>}
        {item && (
          <>
            <Typography sx={{ mb: 1 }}>{summary(item)}</Typography>
            <Shares item={item} onOpen={onOpen} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {item.branches.some((b) => b.perDay) ? t('Stoğu önce bitecek şube önce alır. Miktarı talebi onaylarken yazarsınız.') : t('Miktarı talebi onaylarken yazarsınız.')}
            </Typography>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
