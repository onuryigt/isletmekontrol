import { useEffect, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { ApiError } from '../../api/client';
import { fmtDate } from '../../lib/format';
import { useAccountMutation, usePurchaseOrder } from '../../lib/queries';
import { fmtQty, purchaseBody, REJECT_CHOICES, VIEW_ONLY, type PurchaseBody, type PurchaseDraft, type PurchaseOrderLine, type RejectReason } from '../../lib/stock';
import { Choice } from '../../ui/Choice';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading, styles } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { space } from '../../ui/theme';

const inputQty = (n: number) => String(n).replace('.', ',');
const CONFIRM: Record<string, 'confirmQuantityDeviation' | 'confirmPriceDeviation'> = { QUANTITY_DEVIATION: 'confirmQuantityDeviation', PRICE_DEVIATION: 'confirmPriceDeviation' };

/** Satın alma teslimi: gelen miktarlar kalanla dolu gelir, farklı olan düzeltilir. Fiyat gösterilmez, siparişteki geçerlidir. */
export function PurchaseReceiveScreen({ id }: { id: string | undefined }) {
  const order = usePurchaseOrder(id);
  const [drafts, setDrafts] = useState<Record<string, PurchaseDraft>>({});
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [lost, setLost] = useState(false);
  const [changed, setChanged] = useState(false);
  const seen = useRef<string | undefined>(undefined);
  const sending = useRef(false);
  const receive = useAccountMutation((api, body: PurchaseBody) => api.post(`/purchasing/orders/${id}/receipts`, body), ['purchase-orders']);

  const o = order.data;
  // Ekran açıkken teslim kaydedildiyse (yanıtı kaybolan kendi kaydımız ya da başkası) kutudaki sayı
  // aynı malı ikinci kez yazdırabilir: hepsi sıfırlanır, yalnız yeniden yazılan gider.
  const state = o && [o.receipts.length, ...o.lines.map((l) => l.receivedQuantity)].join('|');
  const { isPending: busy, reset } = receive;
  useEffect(() => {
    if (!o || busy || seen.current === state) return;
    const first = seen.current === undefined;
    seen.current = state;
    if (first || !o.can.receive) return;
    setDrafts(Object.fromEntries(o.lines.map((l) => [l.id, { received: '0', rejected: '' }])));
    setChanged(true);
    setLost(false);
    setDone(false);
    setError(null);
    reset();
  }, [o, busy, state, reset]);
  if (!id) return <Empty title="Sipariş bulunamadı" />;
  if (order.isPending) return <Loading />;
  if (!o) return <Screen><ErrorBanner error={order.error} /></Screen>;

  const send = (body: PurchaseBody) => {
    if (sending.current) return;
    sending.current = true;
    setLost(false);
    setDone(false);
    receive.mutate(body, {
      onSuccess: () => { setDrafts({}); setNote(''); setChanged(false); setDone(true); seen.current = undefined; },
      onError: (e) => {
        const flag = e instanceof ApiError && e.code ? CONFIRM[e.code] : undefined;
        if (flag) {
          receive.reset();
          Alert.alert('Kontrol edin', e.message, [
            { text: 'Vazgeç', style: 'cancel' },
            { text: 'Yine de teslim al', onPress: () => send({ ...body, [flag]: true }) },
          ]);
          return;
        }
        if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) setLost(true);
        void order.refetch();
      },
      onSettled: () => { sending.current = false; },
    });
  };
  const waiting = o.lines.filter((l) => l.remaining > 0);
  const lots = waiting.some((l) => l.product.trackLots);
  const submit = (from: Record<string, PurchaseDraft>) => {
    const r = purchaseBody(o.lines, from, o.receipts.length, note);
    setError(r.error ?? null);
    return r.body;
  };
  const all = () => {
    const body = submit({});
    if (body) Alert.alert('Hepsi tam mı geldi?', `${waiting.length} ürün beklenen miktarla stoğa girer.`, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Teslim al', onPress: () => send(body) },
    ]);
  };
  const setDraft = (l: PurchaseOrderLine, patch: Partial<PurchaseDraft>) =>
    setDrafts((d) => ({ ...d, [l.id]: { ...(d[l.id] ?? { received: inputQty(l.remaining), rejected: '' }), ...patch } }));

  return (
    <Screen refreshing={order.isRefetching} onRefresh={() => void order.refetch()}>
      <Text accessibilityRole="header" style={styles.title}>{o.supplier.name}</Text>
      <Text style={[styles.muted, { marginBottom: space(1.5) }]}>{`${o.branch.name} · ${o.warehouse.name} deposuna · ${o.no}${o.expectedDate ? ` · ${fmtDate(o.expectedDate)}` : ''}`}</Text>
      {o.note ? <Banner tone="info">{o.note}</Banner> : null}
      {done ? <Banner tone="success">Teslim kaydedildi.</Banner> : null}
      {lost ? <Banner tone="warning">Kaydın ulaşıp ulaşmadığı bilinmiyor. Yeniden göndermeden önce aşağıdaki kalan miktarlara bakın.</Banner> : null}
      {changed ? <Banner tone="warning">Bu siparişe bu arada teslim kaydedildi. Miktarları sıfırladık: aşağıda alınan ve kalana bakın, yalnız henüz kaydedilmemiş geleni yazın.</Banner> : null}
      {o.can.receive ? null : <Banner tone="info">{`Durum: ${o.statusLabel}${waiting.length && ['APPROVED', 'SENT', 'PARTIAL'].includes(o.status) ? `. ${VIEW_ONLY}` : ''}`}</Banner>}
      {o.can.receive && !lots ? (
        <>
          <Button title="Hepsi tam geldi" onPress={all} loading={receive.isPending} large />
          <Text style={[styles.muted, { marginVertical: space(1.5) }]}>Eksik, fazla ya da geri çevirdiğiniz ürün varsa miktarını düzeltin. Gelmeyen ürüne 0 yazın.</Text>
        </>
      ) : null}
      {o.lines.map((l) => {
        const d = drafts[l.id];
        const { name } = l.product;
        return (
          <Card key={l.id} style={{ marginBottom: space(1.5) }}>
            <Text style={styles.title}>{name}</Text>
            <Text style={[styles.muted, { marginBottom: space(1) }]}>
              {`Sipariş: ${fmtQty(l.quantity)} ${l.unit.abbreviation}${l.receivedQuantity > 0 ? ` · alınan ${fmtQty(l.receivedQuantity)} · kalan ${fmtQty(l.remaining)}` : ''}`}
            </Text>
            {l.note ? <Text style={[styles.muted, { marginBottom: space(1) }]}>{l.note}</Text> : null}
            {o.can.receive ? (
              <>
                <View style={{ flexDirection: 'row' }}>
                  <View style={{ flex: 1 }}>
                    <Field label={`${name}: gelen (${l.unit.abbreviation})`} keyboardType="decimal-pad" selectTextOnFocus value={d?.received ?? inputQty(l.remaining)} onChangeText={(received) => setDraft(l, { received })} />
                  </View>
                  <View style={{ width: space(1) }} />
                  <View style={{ flex: 1 }}>
                    <Field label={`${name}: geri çevrilen`} keyboardType="decimal-pad" value={d?.rejected ?? ''} onChangeText={(rejected) => setDraft(l, { rejected })} />
                  </View>
                </View>
                {d?.rejected.trim() ? <Choice label="Geri çevirme nedeni" options={REJECT_CHOICES} value={(d.reason ?? '') as RejectReason} onChange={(reason) => setDraft(l, { reason })} /> : null}
                {l.product.trackLots ? (
                  <>
                    <Field label={`${name}: parti numarası`} value={d?.lotNo ?? ''} onChangeText={(lotNo) => setDraft(l, { lotNo })} maxLength={60} autoCapitalize="characters" />
                    <Field label={`${name}: son kullanma tarihi (gün.ay.yıl)`} keyboardType="numbers-and-punctuation" value={d?.expiry ?? ''} onChangeText={(expiry) => setDraft(l, { expiry })} maxLength={10} />
                  </>
                ) : null}
              </>
            ) : null}
          </Card>
        );
      })}
      {o.can.receive ? (
        <>
          <Field label="Teslim notu (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={500} multiline />
          {error ? <Banner tone="error">{error}</Banner> : null}
          {lost ? null : <ErrorBanner error={receive.error} />}
          <Button tone={lots ? undefined : 'plain'} title="Yazdıklarımı teslim al" onPress={() => { const body = submit(drafts); if (body) send(body); }} disabled={receive.isPending} />
        </>
      ) : null}
    </Screen>
  );
}
