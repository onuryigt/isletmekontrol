import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { fmtDate } from '../../lib/format';
import { useAccountMutation, useStockTransfer } from '../../lib/queries';
import { DIFFERENCE_CHOICES, fmtQty, isShort, receiveBody, type ReceiveBody, type ReceiveDraft, type ShortageAction } from '../../lib/stock';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading, styles } from '../../ui/components';
import { Choice } from '../../ui/Choice';
import { Screen } from '../../ui/Screen';
import { space } from '../../ui/theme';

const inputQty = (n: number) => String(n).replace('.', ',');

/** Transfer teslim alma: gelen miktarlar gönderilenle dolu gelir, farklı olan düzeltilir. */
export function StockTransferScreen({ id }: { id: string | undefined }) {
  const transfer = useStockTransfer(id);
  const [drafts, setDrafts] = useState<Record<string, ReceiveDraft>>({});
  const [shortage, setShortage] = useState<ShortageAction | ''>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const receive = useAccountMutation((api, body: ReceiveBody) => api.post(`/stock/transfers/${id}/receive`, body), ['stock-transfers']);

  const t = transfer.data;
  if (!id) return <Empty title="Transfer bulunamadı" />;
  if (transfer.isPending) return <Loading />;
  if (!t) return <Screen><ErrorBanner error={transfer.error} /></Screen>;

  const setDraft = (lineId: string, quantity: number, patch: Partial<ReceiveDraft>) =>
    setDrafts((d) => ({ ...d, [lineId]: { ...(d[lineId] ?? { received: inputQty(quantity), damaged: '' }), ...patch } }));
  const anyShort = t.lines.some((l) => isShort(l.quantity, drafts[l.id]));
  const submit = () => {
    const r = receiveBody(t.lines, drafts, { sourceDecides: t.sourceDecides, shortageAction: shortage || undefined, note });
    setError(r.error ?? null);
    if (r.body) receive.mutate(r.body);
  };
  const all = () =>
    Alert.alert('Hepsi tam mı geldi?', `${t.lines.length} ürün gönderildiği miktarla depoya girer.`, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Teslim al', onPress: () => { setError(null); receive.mutate({}); } },
    ]);

  return (
    <Screen refreshing={transfer.isRefetching} onRefresh={() => void transfer.refetch()}>
      <Text accessibilityRole="header" style={styles.title}>{`${t.sourceBranchName} · ${t.sourceWarehouseName}`}</Text>
      <Text style={[styles.muted, { marginBottom: space(1.5) }]}>{`${t.targetBranchName} · ${t.targetWarehouseName} deposuna · ${t.documentNo} · ${fmtDate(t.transferDate)}`}</Text>
      {t.note ? <Banner tone="info">{t.note}</Banner> : null}
      {t.can.receive ? null : (
        <Banner tone={t.status === 'RECEIVED' ? 'success' : 'info'}>
          {t.status === 'RECEIVED' ? `Teslim alındı${t.receivedByName ? `: ${t.receivedByName}` : ''}.` : t.status === 'IN_TRANSIT' ? 'Bu depoda teslim alma yetkiniz yok.' : `Durum: ${t.statusLabel}`}
        </Banner>
      )}
      {t.can.receive ? (
        <>
          <Button title="Hepsi tam geldi" onPress={all} loading={receive.isPending} large />
          <Text style={[styles.muted, { marginVertical: space(1.5) }]}>Eksik, fazla ya da hasarlı gelen varsa miktarını düzeltin.</Text>
        </>
      ) : null}
      {t.lines.map((l) => {
        const d = drafts[l.id];
        return (
          <Card key={l.id} style={{ marginBottom: space(1.5) }}>
            <Text style={styles.title}>{l.productName}</Text>
            <Text style={[styles.muted, { marginBottom: space(1) }]}>{`Gönderilen: ${fmtQty(l.quantity)} ${l.unit}`}</Text>
            {t.can.receive ? (
              <View style={{ flexDirection: 'row' }}>
                <View style={{ flex: 1 }}>
                  <Field label={`${l.productName}: gelen (${l.unit})`} keyboardType="decimal-pad" selectTextOnFocus value={d?.received ?? inputQty(l.quantity)} onChangeText={(received) => setDraft(l.id, l.quantity, { received })} />
                </View>
                <View style={{ width: space(1) }} />
                <View style={{ flex: 1 }}>
                  <Field label={`${l.productName}: hasarlı`} keyboardType="decimal-pad" value={d?.damaged ?? ''} onChangeText={(damaged) => setDraft(l.id, l.quantity, { damaged })} />
                </View>
              </View>
            ) : null}
          </Card>
        );
      })}
      {t.can.receive ? (
        <>
          {anyShort ? (
            <Choice
              label={t.sourceDecides ? 'Eksik için öneriniz (kararı gönderen verir)' : 'Eksik miktar ne olsun?'}
              options={DIFFERENCE_CHOICES.filter((c) => !t.sourceDecides || c.value !== 'SOURCE_DECIDES')}
              value={shortage as ShortageAction}
              onChange={setShortage}
            />
          ) : null}
          <Field label="Teslim notu (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={500} multiline />
          {error ? <Banner tone="error">{error}</Banner> : null}
          <ErrorBanner error={receive.error} />
          <Button tone="plain" title="Sayıma göre teslim al" onPress={submit} disabled={receive.isPending} />
        </>
      ) : null}
    </Screen>
  );
}
