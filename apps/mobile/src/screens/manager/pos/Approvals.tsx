import { PosNotices } from './Notices';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { Banner, Button, Card, Chip, Empty, ErrorBanner, Field, Loading } from '../../../ui/components';
import { Screen } from '../../../ui/Screen';
import { colors, space } from '../../../ui/theme';
import { ChoiceChips } from '../TeamTasksScreen';

const actions: Record<string, string> = {
  TREAT: 'İkram', DISCOUNT: 'İndirim', WASTE: 'Zayi', LINE_VOID: 'Kalem iptali', TICKET_CANCEL: 'Adisyon iptali',
  PRICE_DROP: 'Fiyat düşürme', PRICE_INCREASE: 'Fiyat artırma', PAYMENT_DELETE: 'Ödeme silme', PAYMENT_EDIT: 'Ödeme düzeltme',
  REOPEN: 'Yeniden açma', REFUND: 'İade', MERGE: 'Birleştirme', MOVE_LINES: 'Ürün taşıma', MOVE_TABLE: 'Masa taşıma',
};
const labels: Record<string, string> = {
  PENDING: 'Bekliyor', APPROVED: 'Onaylandı', REJECTED: 'Reddedildi', WITHDRAWN: 'Geri çekildi', CANCELED: 'İptal edildi',
  EXPIRED: 'Süresi doldu', APPLIED: 'Uygulandı', FAILED: 'Uygulanamadı', APP: 'Yönetici uygulaması', PANEL: 'İşletme paneli',
  VENUE_PANEL: 'Şube paneli', POS_PIN: 'Yerinde PIN', TERMINAL: 'Terminal', SMS_LINK: 'SMS',
  already_decided: 'Karar verildi', note_required: 'Not gerekli', expired: 'Süre doldu',
  targets_changed: 'Adisyon değişti', receipt_closed: 'Adisyon kapandı', receipt_locked: 'Adisyon kilitli',
  not_approver: 'Yetki yok', paid_amount_exceeded: 'Ödenen tutar aşılıyor', apply_error: 'İşlem tamamlanamadı',
  price_change_failed: 'Fiyat değişmedi', payment_removal_failed: 'Ödeme silinemedi', refund_device_failed: 'Cihaz iadesini kontrol edin',
};
export const paymentLabels: Record<string, string> = {
  SUCCESS: 'Alındı', FAILED: 'Başarısız', VOIDED: 'Silindi', PENDING: 'Bekliyor', PENDING_DEVICE_VOID: 'Cihazda iptal bekliyor', RETURNED: 'İade edildi',
};
const time = (s: string) => new Date(s).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });

interface Request {
  id: string; branchId: string; createdAt: string; expiresAt: string; action: string; amount: number; summary: string;
  requesterName: string; canDecide: boolean; decision: string; decisionNote?: string; decidedVia?: string;
  decidedAt?: string; decidedName?: string; result?: string; failureCode?: string; scheduled?: boolean;
  snapshot: {
    branchName: string; tableName?: string; terminalName: string; number: number; total: number; version: number;
    discountTotal: number; discountType?: string; discountValue?: number; unitPrice?: number; reason?: string; note?: string;
    paid?: number; pending?: number; refunded?: number; suspicious: boolean; voids: { count: number }; treats: { count: number }; refundable?: number; restock?: boolean;
    targetNumber?: number; targetTable?: string; targetTotal?: number; quantity?: number;
    lines: { id: string; name: string; quantity: number; unitPrice: number; selected: boolean; refundedQuantity?: number; requestedQuantity?: number }[];
    payments: { id: string; name: string; kind?: string; amount: number; status: string; selected: boolean; refunded?: number; requestedRefund?: number; device?: boolean }[];
  };
}

function RequestCard({ row, now, expanded, toggle, reload }: {
  row: Request; now: number; expanded: boolean; toggle(): void; reload(): Promise<unknown>;
}) {
  const { api, accountId } = useSession();
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);
  const s = row.snapshot;
  const pointsBack = row.action === 'REFUND' && s.payments.some(p => p.kind === 'LOYALTY' && p.requestedRefund);
  const left = Math.ceil((Date.parse(row.expiresAt) - now) / 1000);
  const state = row.decision === 'PENDING' && left <= 0 ? 'EXPIRED' : row.decision;
  const pending = state === 'PENDING';
  const required = row.action === 'WASTE';
  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (sent.current || !accountId || Date.parse(row.expiresAt) <= Date.now()) return;
    sent.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/pos/approvals/' + row.id + '/decision', { decision, channel: 'APP', note: note.trim() }, { accountId });
    } catch (e) {
      setError(e);
      sent.current = false;
    } finally {
      await reload();
      setBusy(false);
      setConfirm(false);
    }
  }
  return <Card style={{ marginBottom: space(1), gap: space(1) }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <Text style={{ fontWeight: '700', fontSize: 18 }}>{actions[row.action]} · {fmtMoney(row.amount)}{pointsBack && ' (puan dahil)'}</Text>
      <Chip label={labels[state] ?? state} color={pending ? colors.warning : state === 'APPROVED' ? colors.success : colors.muted} />
    </View>
    <Text>{s.branchName} · {s.tableName || s.terminalName} · #{s.number}</Text>
    <Text>{row.summary}</Text>
    <Text style={{ color: colors.muted }}>{row.requesterName} · {time(row.createdAt)}</Text>
    {pending && <Text>{row.scheduled ? 'Zamanlanmış onay' : 'Kalan süre'} · {Math.floor(left / 60)} dk {left % 60} sn</Text>}
    {row.result && <Banner tone={row.failureCode ? 'error' : 'success'}>{labels[row.result]} {row.failureCode && (labels[row.failureCode] ?? row.failureCode)}</Banner>}
    {state === 'APPROVED' && row.action === 'REFUND' && !row.failureCode && row.result !== 'FAILED' && <Text>{row.result === 'APPLIED' ? 'İade izni verildi' : 'İade sonucu bekleniyor'}</Text>}
    {state === 'APPROVED' && row.action === 'PAYMENT_DELETE' && !row.result && s.payments.some(p => p.selected && p.device) && <Text>POS'tan iptal bekleniyor</Text>}
    <Button title={expanded ? 'Ayrıntıyı kapat' : 'Talep ayrıntısı'} tone="plain" onPress={toggle} />
    {expanded && <>
      {s.suspicious && <Banner tone="warning">Şüpheli işlem</Banner>}
      <Text>Talep anı · sürüm {s.version} · {fmtMoney(s.total)}</Text>
      {(s.targetTable || s.targetNumber) ? <Text>Hedef · {s.targetTable} {s.targetNumber ? '#' + s.targetNumber : ''} {s.targetTotal != null && fmtMoney(s.targetTotal)}</Text> : null}
      {s.lines.map(l => <Text key={l.id} style={{ fontWeight: l.selected ? '700' : '400' }}>{l.quantity} × {l.name} · {fmtMoney(l.unitPrice)}
        {!!l.refundedQuantity && (' · İade edilen ' + l.refundedQuantity)}
        {l.selected && (' · İstenen ' + (l.requestedQuantity || s.quantity || l.quantity))}</Text>)}
      <Text>Adisyon indirimi {fmtMoney(s.discountTotal)}</Text>
      {s.discountValue != null && <Text>İstenen indirim {s.discountType === 'PERCENT' ? '%' + s.discountValue / 100 : fmtMoney(s.discountValue)}</Text>}
      {s.unitPrice != null && <Text>Yeni fiyat {fmtMoney(s.unitPrice)}</Text>}
      {s.paid != null && <Text>Ödenen {fmtMoney(s.paid)} · Bekleyen {fmtMoney(s.pending ?? 0)}</Text>}
      {s.payments.map(p => <Text key={p.id}>{p.selected && 'Seçilen ödeme · '}{p.name} · {fmtMoney(p.amount)} · {paymentLabels[p.status] ?? p.status}
        {!!p.refunded && ' · İade ' + fmtMoney(p.refunded)}
        {!!p.requestedRefund && (p.kind === 'LOYALTY' ? ' · Puan olarak dönecek ' : ' · İade talebi ') + fmtMoney(p.requestedRefund)}</Text>)}
      {row.action === 'REFUND' && s.refundable != null && <Text>İade edilebilir {fmtMoney(s.refundable)} · Önceki iade {fmtMoney(s.refunded ?? 0)} · {s.restock ? 'Stoğa dönecek' : 'Stoğa dönmeyecek'}</Text>}
      <Text>{[s.reason, s.note].filter(Boolean).join(' · ')}</Text>
      <Text>Bugün {s.voids.count} iptal ve zayi · {s.treats.count} ikram</Text>
      {row.decidedAt && <Text>{row.decidedName} · {labels[row.decidedVia ?? '']} · {time(row.decidedAt)} {row.decisionNote}</Text>}
      {pending && row.canDecide && <>
        <Field label="Karar notu" maxLength={500} value={note} onChangeText={v => setNote(v.slice(0, 500))} editable={!busy} />
        <Text>{note.length} / 500 {required && '· Zayi onayında zorunlu'}</Text>
        {confirm ? <>
          <Banner tone="warning">Talep reddedilsin mi? İşlem satış ekranında uygulanmayacak.</Banner>
          <Button title="Reddetmeyi doğrula" tone="danger" disabled={busy} onPress={() => void decide('REJECTED')} />
          <Button title="Vazgeç" tone="plain" disabled={busy} onPress={() => setConfirm(false)} />
        </> : <>
          <Button title="Onayla" tone="success" disabled={busy || (required && !note.trim())} onPress={() => void decide('APPROVED')} />
          <Button title="Reddet" tone="danger" disabled={busy} onPress={() => setConfirm(true)} />
        </>}
      </>}
      <ErrorBanner error={error} />
    </>}
  </Card>;
}

export function PosApprovals({ initialId }: { initialId?: string }) {
  const { accountId, user, api } = useSession();
  const [branch, setBranch] = useState('');
  const [history, setHistory] = useState(false);
  const [selected, select] = useState(initialId);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const list = useQuery({
    queryKey: ['pos-approvals', accountId, user?.id], enabled: !!accountId, refetchInterval: 15000,
    queryFn: () => api.get<{ rows: Request[]; branches: { id: string; name: string }[] }>('/pos/approvals'),
  });
  const rows = (list.data?.rows ?? []).filter(r => !branch || branch === r.branchId);
  const pending = (r: Request) => r.decision === 'PENDING' && Date.parse(r.expiresAt) > now;
  const visible = rows.filter(r => selected ? r.id === selected : history ? !pending(r) && Date.parse(r.decidedAt ?? r.createdAt) >= now - 30 * 86400000 : pending(r));
  return <Screen refreshing={list.isRefetching} onRefresh={() => void list.refetch()}>
    <ChoiceChips label="Onaylar" value={history ? 'past' : 'pending'} onChange={v => { select(undefined); setHistory(v === 'past'); }}
      items={[{ key: 'pending', label: 'Bekleyenler (' + rows.filter(pending).length + ')' }, { key: 'past', label: 'Geçmiş' }]} />
    {(list.data?.branches.length ?? 0) > 1 && <ChoiceChips label="Şube" value={branch} onChange={v => { setBranch(v); select(undefined); }}
      items={[{ key: '', label: 'Tümü' }, ...list.data!.branches.map(b => ({ key: b.id, label: b.name }))]} />}
    {!selected && <PosNotices branches={list.data?.branches ?? []} branch={branch} />}
    <ErrorBanner error={list.error} />
    {list.isPending ? <Loading /> : !visible.length && !list.error ? <Empty title={selected ? 'Talep bulunamadı' : history ? 'Son 30 günde sonuçlanan talep yok' : 'Bekleyen talep yok'} /> : null}
    {visible.map(r => <RequestCard key={r.id} row={r} expanded={selected === r.id} now={now} reload={list.refetch}
      toggle={() => { setHistory(!pending(r)); select(selected ? undefined : r.id); }} />)}
    <Button title={selected ? 'Listeye dön' : 'Yenile'} tone="plain" onPress={() => {
      if (selected) { setHistory(!!visible.length && !pending(visible[0])); select(undefined); }
      void list.refetch();
    }} />
  </Screen>;
}
