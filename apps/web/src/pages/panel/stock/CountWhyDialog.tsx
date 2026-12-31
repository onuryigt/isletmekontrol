/**
 * "Fark nereden geldi?": sayımda farkı olan malzemenin önceki sayımdan bu yana
 * hareketleri, açıklanamayan kısmı ve farkı açıklayabilecek kayıtlar. Her satır
 * kendi kayıtlarına gider; adres pencereyi tuttuğu için geri dönünce açık kalır.
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, type Theme, Typography, useMediaQuery } from '@mui/material';
import type { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { t as translate, tx } from '../../../i18n';
import { fmtDate, fmtDateTime, fmtPct } from '../../../lib/format';
import { fmtQty, STOCK_PATHS, stockQs } from '../../../lib/stock';
import { type CountWhy, type CountWhyGroup, type CountWhyMovement, countPath, STOCK2_PATHS, useCountWhy } from '../../../lib/stock2';
import { numCell, stockAmount } from './common';

const GROUP_LABEL: Record<CountWhyGroup, string> = {
  PURCHASE: tx('Alış ve giriş'),
  TRANSFER: tx('Transfer'),
  PRODUCTION: tx('Üretim'),
  SALE: tx('Satış'),
  WASTE: tx('Zayi'),
  ADJUSTMENT: tx('Açılış ve elle düzeltme'),
  COUNT: tx('Başka sayım düzeltmesi'),
  OTHER: tx('Kaydı bulunmayan değişiklik'),
};

const signed = (q: number, unit: string) => `${q > 0 ? '+' : ''}${fmtQty(q)} ${unit}`;
/** Fark cümlesi: "1 kg eksik", "2 kg fazla". */
const short = (q: number, unit: string) => translate(q < 0 ? tx('{miktar} eksik') : tx('{miktar} fazla'), { miktar: `${fmtQty(Math.abs(q))} ${unit}` });

/** Hareketler sayfası: yalnız bu malzeme, depo, tür ve dönem. */
export function whyMovementsPath(w: CountWhy, types: string[], from?: string, to?: string) {
  return `${STOCK_PATHS.movements}${stockQs({ sube: w.branchId, depo: w.warehouseId, urun: w.productId, tur: types.join(','), bas: from, bit: to })}`;
}

function Row({ label, note, value, to, strong, tone }: { label: string; note?: string; value: string; to?: string; strong?: boolean; tone?: string }) {
  return (
    <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between" sx={{ minHeight: 44, pb: note ? 0.75 : 0, borderTop: strong ? 1 : 0, borderColor: 'divider' }}>
      <Box sx={{ minWidth: 0 }}>
        {to ? (
          <Link component={RouterLink} to={to} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{label}</Link>
        ) : (
          <Typography component="span" sx={{ fontWeight: strong ? 600 : undefined }}>{label}</Typography>
        )}
        {note && <Typography variant="caption" color="text.secondary" display="block">{note}</Typography>}
      </Box>
      <Typography component="span" sx={{ ...numCell, fontWeight: strong ? 600 : undefined, color: tone }}>{value}</Typography>
    </Stack>
  );
}

function Reason({ text, to, action }: { text: string; to?: string; action?: string }) {
  return (
    <Box component="li" sx={{ mb: 1 }}>
      <Typography component="span">{text}</Typography>
      {to && action && (
        <Box>
          <Link component={RouterLink} to={to} sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>{action}</Link>
        </Box>
      )}
    </Box>
  );
}

function Body({ w }: { w: CountWhy }) {
  const { unit, diff, hints } = w;
  const q = (n: number) => `${fmtQty(n)} ${unit}`;
  const day = w.at.slice(0, 10);
  const from = w.since?.countDate;
  const movement = (m: CountWhyMovement) => ({ tarih: fmtDate(m.businessDate), miktar: q(Math.abs(m.quantity)), tur: m.typeLabel, kisi: m.createdByName });
  const see = (m: CountWhyMovement) => whyMovementsPath(w, [m.type], m.businessDate, m.businessDate);
  const sold = w.groups.find((g) => g.key === 'SALE')?.quantity ?? 0;
  const past = w.history.filter((h) => h.diff !== null);
  const pastShort = past.filter((h) => h.diff! < 0).length;

  const reasons: ReactNode[] = [];
  if (hints.unit) reasons.push(<Reason key="unit" text={translate('Miktar başka birimle yazılmış olabilir: {sayi} {birim} yerine {sayi} {dogru}.', { sayi: fmtQty(hints.unit.entered), birim: hints.unit.enteredUnit, dogru: hints.unit.unit })} />);
  for (const o of hints.otherWarehouses)
    reasons.push(<Reason key={o.countId} text={translate('{depo} sayımında aynı malzeme {fark}. Mal yer değiştirmiş, transferi yazılmamış olabilir.', { depo: o.warehouseName, fark: short(o.diff, unit) })} to={`${countPath(o.countId)}?neden=${w.productId}`} action={translate('O sayıma bak')} />);
  for (const t of hints.inTransit)
    reasons.push(<Reason key={t.transferId} text={translate('{no} numaralı transferde {miktar} hâlâ yolda görünüyor. Mal geldiyse teslim alın.', { no: t.documentNo, miktar: q(t.quantity) })} to={`${STOCK2_PATHS.transfers}${stockQs({ ara: t.documentNo })}`} action={translate('Transfere git')} />);
  if (hints.equal.length > 1)
    reasons.push(<Reason key="twice" text={translate('Farkla aynı miktarda {n} kayıt var. Biri iki kez yazılmış olabilir.', { n: hints.equal.length })} to={whyMovementsPath(w, [...new Set(hints.equal.map((m) => m.type))], from, day)} action={translate('Kayıtlara bak')} />);
  else if (hints.equal[0])
    reasons.push(<Reason key="equal" text={translate('{tarih} tarihli kayıt farka eşit: {tur}, {miktar} ({kisi}). Yanlış yazılmış ya da mal gerçekte gelip gitmemiş olabilir.', movement(hints.equal[0]))} to={see(hints.equal[0])} action={translate('Kayda bak')} />);
  for (const m of hints.sameDay)
    reasons.push(<Reason key={m.id} text={translate('Aynı gün, sayımdan sonra yazılmış: {tur}, {miktar} ({kisi}). Mal sayımdan önce geldiyse fark buradandır.', movement(m))} to={see(m)} action={translate('Kayda bak')} />);
  if (diff !== null && diff < 0 && sold < 0 && pastShort >= 2)
    reasons.push(<Reason key="recipe" text={translate('Bu malzeme üst üste eksik çıkıyor. Reçetede gerçekte kullanılandan az yazılmış olabilir. Fark, satıştan düşen miktarın {oran} kadarı.', { oran: fmtPct(Math.round((diff / sold) * 1000) / 10) })} to={STOCK2_PATHS.recipes} action={translate('Reçetelere git')} />);

  return (
    <Stack spacing={2.5}>
      {diff === null ? (
        <Alert severity="info">{translate('Bu malzeme henüz sayılmadı. Aşağıda defterdeki miktarın nasıl oluştuğu yazar.')}</Alert>
      ) : (
        <Box>
          <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums', color: diff < 0 ? 'error.main' : diff > 0 ? 'success.main' : undefined }}>
            {diff === 0 ? translate('Fark yok') : short(diff, unit)}
          </Typography>
          {!!w.diffAmount && <Typography color="text.secondary">{stockAmount(w.diffAmount)}</Typography>}
        </Box>
      )}
      <Box component="section" aria-label={translate('Miktar nasıl oluştu')}>
        {w.since ? (
          <Row label={translate('Önceki sayım, {tarih}', { tarih: fmtDate(w.since.countDate) })} value={q(w.start)} to={countPath(w.since.countId)} />
        ) : (
          <Typography variant="body2" color="text.secondary">{translate('Bu depoda ilk kez sayılıyor. Hareketler ilk kayıttan başlar.')}</Typography>
        )}
        {w.groups.map((g) => (
          <Row key={g.key} label={translate(GROUP_LABEL[g.key])} note={g.records ? translate('{n} kayıt', { n: g.records }) : undefined} value={signed(g.quantity, unit)} to={g.records ? whyMovementsPath(w, g.types, from, day) : undefined} />
        ))}
        <Row strong label={translate('Olması gereken')} value={q(w.expected)} />
        {w.counted !== null && <Row label={translate('Sayılan')} value={q(w.counted)} />}
      </Box>
      {w.late.items.length > 0 && (
        <Box component="section" aria-label={translate('Sayımdan sonra yazılanlar')}>
          <Typography variant="subtitle2">{translate('Sayımdan sonra yazılanlar')}</Typography>
          <Typography variant="body2" color="text.secondary">{translate('Tarihi sayımdan önce, ama sayım yapılırken defterde yoktu.')}</Typography>
          {w.late.items.map((m) => (
            <Row key={m.id} label={`${m.typeLabel}, ${fmtDate(m.businessDate)}`} note={translate('{kisi}, {zaman} yazdı', { kisi: m.createdByName, zaman: fmtDateTime(m.createdAt) })} value={signed(m.quantity, unit)} to={see(m)} />
          ))}
          {w.unexplained !== null && <Row strong label={translate('Açıklanamayan')} value={w.unexplained === 0 ? q(0) : signed(w.unexplained, unit)} tone={w.unexplained < 0 ? 'error.main' : undefined} />}
          {w.status === 'APPROVED' && <Alert severity="warning" sx={{ mt: 1 }}>{translate('Bu sayım onaylandı. Sonradan yazılan miktar stoğa ikinci kez işlenmiş olabilir; depodaki miktarı yeniden sayın.')}</Alert>}
        </Box>
      )}
      {!!w.unexplained && (
        <Box component="section" aria-label={translate('Olası nedenler')}>
          <Typography variant="subtitle2" gutterBottom>{translate('Olası nedenler')}</Typography>
          {reasons.length ? <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5 }}>{reasons}</Box> : <Typography color="text.secondary">{translate('Kayıtlarda bu farkı açıklayan bir şey bulunamadı. Yazılmamış zayi, ikram ya da fazla porsiyon olabilir.')}</Typography>}
        </Box>
      )}
      {past.length > 0 && (
        <Box component="section" aria-label={translate('Önceki sayımlar')}>
          <Typography variant="subtitle2">{translate('Önceki sayımlar')}</Typography>
          {past.map((h) => (
            <Row key={h.countId} label={fmtDate(h.countDate)} value={h.diff === 0 ? translate('Fark yok') : short(h.diff!, unit)} to={`${countPath(h.countId)}?neden=${w.productId}`} />
          ))}
        </Box>
      )}
    </Stack>
  );
}

export function CountWhyDialog({ countId, productId, productName, onClose }: { countId: string; productId: string; productName: string; onClose(): void }) {
  const why = useCountWhy(countId, productId);
  const fullScreen = useMediaQuery((t: Theme) => t.breakpoints.down('sm'));
  const w = why.data?.productId === productId && why.data.countId === countId ? why.data : undefined;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={fullScreen} aria-labelledby="fark-baslik">
      <DialogTitle id="fark-baslik">{translate('{urun}: fark nereden geldi?', { urun: productName })}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={why.error} onRetry={() => void why.refetch()} />
        {w ? <Body w={w} /> : !why.error && <Loading />}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
