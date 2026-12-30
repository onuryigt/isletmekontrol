import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import { ApiError } from '../../api/client';
import { fmtDate } from '../../lib/format';
import { useAccountMutation, useStockCount } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { fmtQty, parseQty, qtyError, scanCodes, type ScanHit, type StockCountDetail, type StockCountLine } from '../../lib/stock';
import { BarcodeCamera } from '../../ui/BarcodeCamera';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading, styles } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, radius, space } from '../../ui/theme';

/** Uzun listede bir seferde çizilen satır; gerisi aramayla bulunur. */
const SHOWN = 60;

interface Target {
  productId: string;
  name: string;
  unit: string;
  countedQuantity: number | null;
  onList: boolean;
}
type Entry = { productId: string; quantity?: number; add?: boolean; outOfStock?: boolean };

const fold = (s: string) => s.toLocaleLowerCase('tr');

/**
 * Depo sayımı: barkod okut ya da listeden seç, miktarı yaz, kaydet. Her kayıt
 * hemen sunucuya gider; aynı depoyu birkaç kişi birlikte sayabilir. Beklenen
 * miktar bu ekranda hiç gösterilmez.
 */
export function StockCountScreen({ id }: { id: string | undefined }) {
  const count = useStockCount(id);
  const { api } = useSession();
  const qc = useQueryClient();
  const [camera, setCamera] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);
  const [text, setText] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [onlyLeft, setOnlyLeft] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const save = useAccountMutation((a, entry: Entry) => a.post(`/stock/counts/${id}/entries`, { entries: [entry] }), ['stock-counts']);
  const submit = useAccountMutation((a, _v: void) => a.post<StockCountDetail>(`/stock/counts/${id}/submit`), ['stock-counts']);

  const c = count.data;
  if (!id) return <Empty title="Sayım bulunamadı" />;
  if (count.isPending) return <Loading />;
  if (!c) return <Screen><ErrorBanner error={count.error} /></Screen>;

  const pick = (t: Target) => {
    setTarget(t);
    setText('');
    setFieldError(null);
    setScanError(null);
    setDone(null);
    save.reset();
  };
  const pickLine = (l: StockCountLine) => pick({ productId: l.productId, name: l.productName, unit: l.unit, countedQuantity: l.countedQuantity, onList: true });

  const onCode = async (raw: string) => {
    setLooking(true);
    setScanError(null);
    setDone(null);
    const codes = scanCodes(raw);
    for (const [i, code] of codes.entries()) {
      try {
        pick(await api.get<ScanHit>(`/stock/counts/${id}/scan?code=${encodeURIComponent(code)}`));
        break;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404 && i < codes.length - 1) continue;
        setScanError(`${codes[0]}: ${e instanceof Error ? e.message : 'Ürün bulunamadı.'}`);
        break;
      }
    }
    setLooking(false);
  };

  // Sayılan miktar başkasının kaydıyla da değişir: kartta hep son okunan değer durur.
  const line = target ? c.lines.find((l) => l.productId === target.productId) : undefined;
  const counted = line ? line.countedQuantity : (target?.countedQuantity ?? null);

  const send = (entry: Omit<Entry, 'productId'>, message: string) => {
    if (!target) return;
    save.mutate(
      { productId: target.productId, ...entry },
      {
        onSuccess: () => {
          setTarget(null);
          setText('');
          setDone(message);
        },
        // Yanıt kaybolduysa kayıt yazılmış olabilir: ekleme körlemesine yinelenmesin diye güncel değer okunur.
        onError: () => void qc.invalidateQueries({ queryKey: ['stock-counts'] }),
      },
    );
  };
  const saveQty = (add: boolean) => {
    if (!target) return;
    const quantity = parseQty(text);
    if (quantity === null) return setFieldError(qtyError(text));
    setFieldError(null);
    send(add ? { quantity, add: true } : { quantity }, `${target.name}: ${fmtQty(quantity)} ${target.unit} ${add ? 'eklendi' : 'kaydedildi'}.`);
  };
  const askSubmit = () =>
    Alert.alert(
      'Sayım onaya gönderilsin mi?',
      `${c.total.countedCount} ürün sayıldı, ${c.total.lineCount - c.total.countedCount} ürün sayılmadı. Sayılmayanların stoğuna dokunulmaz. Gönderince sayım değiştirilemez.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Gönder', onPress: () => submit.mutate() },
      ],
    );

  const q = fold(query.trim());
  const rows = c.lines.filter(
    (l) => (!onlyLeft || l.countedQuantity === null) && (!q || fold(l.productName).includes(q) || fold(l.productCode).includes(q) || l.barcodes.includes(query.trim())),
  );
  const lost = save.error instanceof ApiError && save.error.status === 0;

  return (
    <Screen refreshing={count.isRefetching} onRefresh={() => void count.refetch()}>
      <Text accessibilityRole="header" style={styles.title}>{c.warehouseName}</Text>
      <Text style={[styles.muted, { marginBottom: space(1.5) }]}>{`${c.branchName} · ${fmtDate(c.countDate)} · ${c.total.countedCount} / ${c.total.lineCount} ürün sayıldı`}</Text>
      <ErrorBanner error={count.error} />
      {c.reopenReason && c.status === 'OPEN' ? <Banner tone="info">{`Sayım yeniden açıldı: ${c.reopenReason}`}</Banner> : null}
      {c.pendingCountId ? <Banner tone="info">Bu depoda önceki bir sayım onay bekliyor. Miktarları kaydedebilirsiniz; göndermek için önceki sayımın sonuçlanması gerekiyor.</Banner> : null}
      {c.can.count ? null : (
        <Banner tone="info">
          {c.archived ? 'Bu sayım arşivde.' : c.status === 'SUBMITTED' ? 'Sayım onay bekliyor; miktarlar değiştirilemez.' : c.status === 'APPROVED' ? 'Sayım onaylandı.' : 'Bu sayıma miktar girme yetkiniz yok.'}
        </Banner>
      )}
      {done ? <Banner tone="success">{done}</Banner> : null}

      {c.can.count && target ? (
        <Card style={{ marginBottom: space(1.5), borderColor: colors.primary }}>
          <Text style={styles.title}>{target.name}</Text>
          {counted !== null ? <Text style={styles.muted}>{`Şu ana kadar ${fmtQty(counted)} ${target.unit} sayıldı.`}</Text> : null}
          {!target.onList ? <Text style={styles.muted}>Bu ürün sayım listesinde yok; kaydedince eklenir.</Text> : null}
          <View style={{ height: space(1) }} />
          <Field key={target.productId} autoFocus label={`${target.name}: sayılan (${target.unit})`} keyboardType="decimal-pad" value={text} onChangeText={setText} error={fieldError} />
          {lost ? <Banner tone="warning">Kaydın ulaşıp ulaşmadığı bilinmiyor. Yeniden göndermeden önce yukarıdaki sayılan miktara bakın.</Banner> : null}
          <ErrorBanner error={save.error} />
          {counted === null ? (
            <Button title="Kaydet" onPress={() => saveQty(false)} loading={save.isPending} large />
          ) : (
            <>
              <Button title="Üstüne ekle" onPress={() => saveQty(true)} loading={save.isPending} large />
              <View style={{ height: space(1) }} />
              <Button tone="plain" title="Yerine yaz" onPress={() => saveQty(false)} disabled={save.isPending} />
            </>
          )}
          <Button tone="plain" title="Stokta yok" onPress={() => send({ outOfStock: true }, `${target.name}: stokta yok olarak kaydedildi.`)} disabled={save.isPending} />
          <Button tone="plain" title="Vazgeç" onPress={() => setTarget(null)} disabled={save.isPending} />
        </Card>
      ) : null}

      {c.can.count && !target ? (
        <>
          {camera ? (
            looking ? (
              <Loading />
            ) : scanError ? (
              <>
                <Banner tone="error">{scanError}</Banner>
                <Button title="Yeniden okut" onPress={() => setScanError(null)} />
              </>
            ) : (
              <BarcodeCamera onCode={(code) => void onCode(code)} />
            )
          ) : null}
          <Button tone={camera ? 'plain' : 'primary'} title={camera ? 'Kamerayı kapat' : 'Barkod okut'} onPress={() => { setCamera(!camera); setScanError(null); }} large={!camera} />
          <View style={{ height: space(1.5) }} />
        </>
      ) : null}

      {target ? null : (
        <>
          <Field label="Ürün ara" value={query} onChangeText={setQuery} autoCorrect={false} />
          <Button tone="plain" title={onlyLeft ? 'Bütün ürünleri göster' : 'Yalnız sayılmayanlar'} onPress={() => setOnlyLeft(!onlyLeft)} />
          {rows.length ? null : <Empty title={q ? 'Aramaya uyan ürün yok' : 'Bütün ürünler sayıldı'} />}
          {rows.slice(0, SHOWN).map((l) => {
            const body = (
              <>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontWeight: '600' }}>{l.productName}</Text>
                  <Text style={{ color: colors.muted, fontSize: 13 }}>{l.countedByName ? `${l.categoryName} · ${l.countedByName}` : l.categoryName}</Text>
                </View>
                <Text style={{ color: l.countedQuantity === null ? colors.muted : colors.text, fontWeight: '600', marginLeft: space(1) }}>
                  {l.outOfStock ? 'Stokta yok' : l.countedQuantity === null ? 'Sayılmadı' : `${fmtQty(l.countedQuantity)} ${l.unit}`}
                </Text>
              </>
            );
            const row = { flexDirection: 'row' as const, alignItems: 'center' as const, minHeight: 56, paddingHorizontal: space(1.5), paddingVertical: space(1), marginTop: space(1), backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.control };
            return c.can.count ? (
              <Pressable key={l.id} accessibilityRole="button" accessibilityLabel={`Say: ${l.productName}`} onPress={() => pickLine(l)} style={row}>{body}</Pressable>
            ) : (
              <View key={l.id} style={row}>{body}</View>
            );
          })}
          {rows.length > SHOWN ? <Text style={[styles.muted, { marginTop: space(1.5), textAlign: 'center' }]}>{`${rows.length - SHOWN} ürün daha var; adıyla arayın ya da barkodunu okutun.`}</Text> : null}
          {c.can.submit ? (
            <View style={{ marginTop: space(3) }}>
              <ErrorBanner error={submit.error} />
              <Button title="Onaya gönder" onPress={askSubmit} disabled={!c.total.countedCount} loading={submit.isPending} large />
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}
