/**
 * Belge okuma ve okundu onayı (45. aşama).
 *
 * Kişi metni sonuna kadar kaydırmadan ve (varsa) ek resmi açmadan onay alanı
 * açılmaz; onayda hesap parolası yeniden istenir. Bu, uygulama içi bir okundu
 * onayı kaydıdır; elektronik imza değildir (metin sunucudan gelir).
 *
 * PDF eki olan belgeler telefondaki uygulamada açılamaz (ek paket
 * gerektirir); kişi web uygulamasındaki Belgelerim ekranına yönlendirilir.
 */
import { useEffect, useState } from 'react';
import { Image, Modal, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

import { ApiError } from '../api/client';
import type { AckConfirmationRef, AckResponseKind, MyAckDocumentDetail } from '../api/types';
import { ACK_IMAGE_MIMES, ACK_TONE, fmtBytes, MY_ACK_STATE, parseBody, reachedEnd } from '../lib/ackDocuments';
import { fmtDate, fmtDateTime } from '../lib/format';
import { useAccountMutation, useMyAckDocument } from '../lib/queries';
import { useSession } from '../lib/session';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Field, Loading } from '../ui/components';
import { colors, space } from '../ui/theme';

const REFRESH = ['ack-mine', 'ack-mine-detail', 'notifications', 'notifications-unread'];
const PADDING = space(2);

export function DocumentScreen({ id }: { id?: string }) {
  const doc = useMyAckDocument(id);
  if (!id) return <Empty title="Belge bulunamadı" text="Belgelerim ekranından bir belge seçin." />;
  if (doc.isPending) return <Loading />;
  if (!doc.data) {
    return (
      <View style={{ padding: PADDING }}>
        <ErrorBanner error={doc.error} />
      </View>
    );
  }
  return <Reader key={doc.data.version.id} doc={doc.data} refreshing={doc.isRefetching} onRefresh={() => void doc.refetch()} />;
}

/** Belge metni: yalnızca düz yazı olarak basılır. */
export function AckBodyText({ text }: { text: string }) {
  return (
    <View>
      {parseBody(text).map((b, i) =>
        b.kind === 'heading' ? (
          <Text key={i} accessibilityRole="header" style={{ fontWeight: '700', fontSize: 17, color: colors.text, marginTop: i === 0 ? 0 : space(2), marginBottom: space(0.75) }}>
            {b.text}
          </Text>
        ) : b.kind === 'list' ? (
          <View key={i} style={{ marginVertical: space(0.5) }}>
            {b.items.map((item, j) => (
              <View key={j} style={{ flexDirection: 'row', marginBottom: 4 }}>
                <Text style={{ color: colors.text, fontSize: 15, lineHeight: 23, width: 16 }}>•</Text>
                <Text style={{ color: colors.text, fontSize: 15, lineHeight: 23, flex: 1 }}>{item}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Text key={i} style={{ color: colors.text, fontSize: 15, lineHeight: 23, marginVertical: space(0.5) }}>
            {b.text}
          </Text>
        ),
      )}
    </View>
  );
}

function Reader({ doc, refreshing, onRefresh }: { doc: MyAckDocumentDetail; refreshing: boolean; onRefresh: () => void }) {
  const { api } = useSession();
  const v = doc.version;
  const hasBody = v.body.trim().length > 0;
  const file = v.file;
  const fileIsImage = !!file && ACK_IMAGE_MIMES.includes(file.mime);
  const fileUnsupported = !!file && !fileIsImage;

  // Okuma koşulu: metnin sonu ekranda görünmüş, ek resim açılmış olmalı.
  const [viewport, setViewport] = useState(0);
  const [bodyEnd, setBodyEnd] = useState<number | null>(null);
  const [offset, setOffset] = useState(0);
  const [readEnd, setReadEnd] = useState(!hasBody);
  const [fileSeen, setFileSeen] = useState(!file);
  const [viewing, setViewing] = useState(false);
  useEffect(() => {
    if (!readEnd && reachedEnd(offset, viewport, bodyEnd)) setReadEnd(true);
  }, [readEnd, offset, viewport, bodyEnd]);

  // Belgenin açıldığı an sunucuya bildirilir (onayın ön koşulu; kayıtta "ilk açılış").
  const [opened, setOpened] = useState(!!doc.openedAt);
  useEffect(() => {
    if (opened || !doc.inAudience || doc.archived) return;
    let cancelled = false;
    api
      .post(`/ack-documents/my/${doc.id}/open`, { versionId: v.id })
      .then(() => {
        if (!cancelled) setOpened(true);
      })
      .catch((e: unknown) => {
        if (!cancelled && e instanceof ApiError && e.code === 'VERSION_CHANGED') onRefresh();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, v.id]);

  const ready = readEnd && fileSeen && opened;

  return (
    <ScrollView
      testID="ack-scroll"
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: PADDING, paddingBottom: space(5) }}
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={100}
      onLayout={(e) => setViewport(e.nativeEvent.layout.height)}
      onScroll={(e) => {
        setOffset(e.nativeEvent.contentOffset.y);
        setViewport(e.nativeEvent.layoutMeasurement.height);
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        <Text accessibilityRole="header" style={{ fontSize: 20, fontWeight: '700', color: colors.text }}>
          {v.title}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: space(0.75), marginBottom: space(1.5) }}>
          <Chip label={MY_ACK_STATE[doc.state]} color={colors[ACK_TONE[doc.state]]} />
          <Text style={{ color: colors.muted, fontSize: 13, marginLeft: space(1), flexShrink: 1 }}>
            {[doc.type?.name, `Sürüm ${v.number}`, `Yayın: ${fmtDateTime(v.publishedAt)}`].filter(Boolean).join(' · ')}
          </Text>
        </View>

        {doc.archived ? <Banner tone="info">Bu belge arşivlendi. Onay kaydınız saklanıyor.</Banner> : null}
        {doc.updatedSinceConfirm && doc.canConfirm ? (
          <Banner tone="warning">
            Belge güncellendi; önceki onayınız eski sürüme ait. Yeni sürümü okuyup yeniden onaylamanız bekleniyor.
            {v.changeNote ? ` Değişiklik: ${v.changeNote}` : ''}
          </Banner>
        ) : null}
        {!doc.updatedSinceConfirm && v.changeNote && v.number > 1 ? <Banner tone="info">Bu sürümde değişen: {v.changeNote}</Banner> : null}
        {doc.canConfirm && doc.dueDate ? (
          <Banner tone={doc.state === 'OVERDUE' ? 'error' : 'info'}>
            {doc.state === 'OVERDUE' ? `Son onay günü ${fmtDate(doc.dueDate)} idi; süre geçti. Belgeyi yine de onaylayabilirsiniz.` : `Son onay günü: ${fmtDate(doc.dueDate)}`}
          </Banner>
        ) : null}

        {hasBody ? (
          <View
            testID="ack-body"
            accessibilityLabel="Belge metni"
            onLayout={(e) => setBodyEnd(PADDING + e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
            style={{ backgroundColor: colors.card, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: space(2), marginBottom: space(1.5) }}
          >
            <AckBodyText text={v.body} />
          </View>
        ) : null}

        {file ? (
          <Card style={{ marginBottom: space(1.5) }} accessibilityLabel="Ek dosya">
            <Text style={{ fontWeight: '700', color: colors.text }}>{file.name}</Text>
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2, marginBottom: space(1) }}>
              Ek dosya · {file.mime === 'application/pdf' ? 'PDF' : 'Resim'} · {fmtBytes(file.size)}
            </Text>
            {fileIsImage ? (
              <View style={{ alignItems: 'flex-start' }}>
                <Button
                  tone="plain"
                  title={fileSeen ? 'Resmi yeniden aç' : 'Resmi aç'}
                  onPress={() => {
                    setViewing(true);
                    setFileSeen(true);
                  }}
                />
              </View>
            ) : (
              <Banner tone="warning">
                Bu belgenin PDF eki telefondaki uygulamada açılamıyor. Belgeyi okumak ve onaylamak için tarayıcıdan web uygulamasına girip Belgelerim ekranını açın.
              </Banner>
            )}
            {doc.canConfirm && fileIsImage && !fileSeen ? <Text style={{ color: colors.muted, fontSize: 13 }}>Onaylayabilmek için ek resmi açıp okuyun.</Text> : null}
          </Card>
        ) : null}

        {doc.confirmation && doc.state === 'CONFIRMED' ? <ConfirmedCard record={doc.confirmation} /> : null}
        {doc.canConfirm && !fileUnsupported ? <ConfirmForm doc={doc} ready={ready} readEnd={readEnd} onChanged={onRefresh} /> : null}
        {doc.state === 'INFO' && doc.inAudience ? <Banner tone="info">Bu belge bilgilendirme amaçlıdır; onay istenmiyor.</Banner> : null}

        <Responses doc={doc} />

        {doc.history.length > (doc.confirmation && doc.state === 'CONFIRMED' ? 1 : 0) ? (
          <Card style={{ marginBottom: space(1.5) }} accessibilityLabel="Onay geçmişiniz">
            <Text style={{ fontWeight: '700', color: colors.text, marginBottom: space(0.5) }}>Onay geçmişiniz</Text>
            {doc.history.map((h) => (
              <Text key={h.recordNo} style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
                Sürüm {h.versionNumber} · {fmtDateTime(h.confirmedAt)} · Kayıt no {h.recordNo}
              </Text>
            ))}
          </Card>
        ) : null}

        <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>{doc.legalNote}</Text>
      </View>

      <Modal visible={viewing} animationType="fade" onRequestClose={() => setViewing(false)}>
        <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', padding: PADDING }}>
          {viewing && file ? (
            <Image
              accessibilityLabel={file.name}
              source={api.imageSource(`/ack-documents/my/${doc.id}/file`)}
              style={{ width: '100%', height: '82%' }}
              resizeMode="contain"
            />
          ) : null}
          <View style={{ marginTop: space(1.5) }}>
            <Button title="Kapat" onPress={() => setViewing(false)} />
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function ConfirmedCard({ record }: { record: AckConfirmationRef }) {
  return (
    <Card style={{ marginBottom: space(1.5), borderColor: colors.success }} accessibilityLabel="Onay kaydınız">
      <Text style={{ fontWeight: '700', color: colors.success }}>Bu belgeyi onayladınız</Text>
      <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>
        {fmtDateTime(record.confirmedAt)} · Sürüm {record.versionNumber} · Kayıt no {record.recordNo}
      </Text>
    </Card>
  );
}

function ConfirmForm({ doc, ready, readEnd, onChanged }: { doc: MyAckDocumentDetail; ready: boolean; readEnd: boolean; onChanged: () => void }) {
  const [accepted, setAccepted] = useState(false);
  const [password, setPassword] = useState('');
  const confirm = useAccountMutation(
    (api, body: { versionId: string; password: string; accepted: true }) => api.post<AckConfirmationRef>(`/ack-documents/my/${doc.id}/confirm`, body),
    REFRESH,
  );
  const error = confirm.error;
  const code = error instanceof ApiError ? error.code : undefined;
  const wrongPassword = code === 'WRONG_PASSWORD';
  const versionChanged = code === 'VERSION_CHANGED';
  useEffect(() => {
    if (versionChanged) onChanged();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionChanged]);

  return (
    <Card style={{ marginBottom: space(1.5) }} accessibilityLabel="Okundu onayı">
      <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>Okundu onayı</Text>
      {!ready ? (
        <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>
          {!readEnd ? 'Onaylayabilmek için metni sonuna kadar kaydırın.' : 'Onaylayabilmek için belgenin tamamını açıp okuyun.'}
        </Text>
      ) : null}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={doc.statement}
        accessibilityState={{ checked: accepted, disabled: !ready }}
        disabled={!ready}
        onPress={() => setAccepted((a) => !a)}
        style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: space(1.5), marginBottom: space(1.5), opacity: ready ? 1 : 0.5 }}
      >
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 5,
            borderWidth: 2,
            borderColor: accepted ? colors.primary : colors.muted,
            backgroundColor: accepted ? colors.primary : 'transparent',
            marginRight: space(1),
            marginTop: 1,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {accepted ? <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14, lineHeight: 16 }}>✓</Text> : null}
        </View>
        <Text style={{ color: colors.text, flex: 1 }}>{doc.statement}</Text>
      </Pressable>
      <Field
        label="Hesap parolanız"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        textContentType="password"
        editable={ready}
        error={wrongPassword && error ? error.message : null}
      />
      <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(1.5) }}>Onayı sizin verdiğinizi doğrulamak için parolanız yeniden istenir.</Text>
      {error && !wrongPassword && !versionChanged ? <ErrorBanner error={error} /> : null}
      {versionChanged ? <Banner tone="warning">Belge az önce güncellendi. Yeni sürümü okuyup onaylayın.</Banner> : null}
      <Button
        title="Okudum, onaylıyorum"
        loading={confirm.isPending}
        disabled={!ready || !accepted || password.length === 0}
        onPress={() => confirm.mutate({ versionId: doc.version.id, password, accepted: true }, { onSuccess: () => setPassword('') })}
      />
    </Card>
  );
}

function Responses({ doc }: { doc: MyAckDocumentDetail }) {
  const [kind, setKind] = useState<AckResponseKind | null>(null);
  const [note, setNote] = useState('');
  const send = useAccountMutation(
    (api, body: { versionId: string; kind: AckResponseKind; note: string }) => api.post(`/ack-documents/my/${doc.id}/respond`, body),
    REFRESH,
  );
  if (!doc.inAudience && doc.responses.length === 0) return null;
  const waitingAnswer = doc.responses.some((r) => !r.answeredAt);

  return (
    <Card style={{ marginBottom: space(1.5) }} accessibilityLabel="Soru ve itiraz">
      <Text style={{ fontWeight: '700', fontSize: 16, color: colors.text }}>Soru ve itiraz</Text>
      {doc.responses.length === 0 ? (
        <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>Anlamadığınız bir yer varsa yöneticinize sorabilir, katılmadığınız bir madde için itiraz edebilirsiniz.</Text>
      ) : null}
      {doc.responses.map((r) => (
        <View key={r.id} style={{ marginTop: space(1.5), paddingTop: space(1.5), borderTopWidth: 1, borderColor: colors.border }}>
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            {r.kind === 'REJECTION' ? 'İtirazınız' : 'Sorunuz'} · {fmtDateTime(r.createdAt)} · Sürüm {r.versionNumber}
          </Text>
          <Text style={{ color: colors.text, marginTop: 2 }}>{r.note}</Text>
          {r.answeredAt ? (
            <View style={{ marginTop: space(1), paddingLeft: space(1.5), borderLeftWidth: 2, borderColor: colors.border }}>
              <Text style={{ color: colors.muted, fontSize: 13 }}>
                {r.answeredByName} yanıtladı · {fmtDateTime(r.answeredAt)}
              </Text>
              <Text style={{ color: colors.text, marginTop: 2 }}>{r.answer}</Text>
            </View>
          ) : (
            <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4 }}>Yanıt bekleniyor.</Text>
          )}
        </View>
      ))}

      {doc.inAudience && !doc.archived ? (
        kind ? (
          <View style={{ marginTop: space(1.5) }}>
            <Field
              label={kind === 'REJECTION' ? 'İtirazınız' : 'Sorunuz'}
              value={note}
              onChangeText={setNote}
              multiline
              maxLength={1000}
              style={{ minHeight: 88, textAlignVertical: 'top', borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12, fontSize: 16, color: colors.text, backgroundColor: '#fff' }}
            />
            {kind === 'REJECTION' ? (
              <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space(1) }}>
                İtirazınız yöneticinize iletilir; yanıtlanana kadar belge onaylanmamış görünür. Dilerseniz sonradan onaylayabilirsiniz.
              </Text>
            ) : null}
            <ErrorBanner error={send.error} />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
              <Button
                tone="plain"
                title="Vazgeç"
                onPress={() => {
                  setKind(null);
                  setNote('');
                }}
              />
              <Button
                title="Gönder"
                loading={send.isPending}
                disabled={note.trim().length < 3}
                onPress={() =>
                  send.mutate(
                    { versionId: doc.version.id, kind, note: note.trim() },
                    {
                      onSuccess: () => {
                        setKind(null);
                        setNote('');
                      },
                    },
                  )
                }
              />
            </View>
          </View>
        ) : (
          <View style={{ marginTop: space(1.5) }}>
            <View style={{ flexDirection: 'row' }}>
              <Button tone="plain" title="Soru sor" disabled={!doc.canRespond} onPress={() => setKind('QUESTION')} />
              {doc.canReject ? <Button tone="plain" title="İtiraz et" disabled={!doc.canRespond} onPress={() => setKind('REJECTION')} /> : null}
            </View>
            {!doc.canRespond && waitingAnswer ? (
              <Text style={{ color: colors.muted, fontSize: 13 }}>Yanıt bekleyen bir yazınız var; yanıtlanınca yenisini yazabilirsiniz.</Text>
            ) : null}
          </View>
        )
      ) : null}
    </Card>
  );
}
