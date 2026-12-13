import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { ApprovalItem, ApprovalTab, BulkApprovalResult } from '../../api/types';
import { fmtDateTime } from '../../lib/format';
import { APPROVAL_TAB_ORDER, approvalWhen, reasonError } from '../../lib/manager';
import { useAccountMutation, useApprovals, useApprovalSummary } from '../../lib/queries';
import { Banner, Button, Card, Empty, ErrorBanner, Field, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { ChoiceChips } from './TeamTasksScreen';

type Decision = 'APPROVED' | 'REJECTED';
const INVALIDATE = ['approvals', 'approvals-summary', 'mobile-home', 'leaves', 'shift-requests', 'open-shifts'];

/** Toplu sonucun cümlesi. */
export function bulkText(r: BulkApprovalResult): string {
  const verb = r.decision === 'APPROVED' ? 'onaylandı' : 'reddedildi';
  const head = `${r.done} kayıt ${verb}.`;
  if (!r.failed) return head;
  const first = r.results.find((x) => !x.ok)?.message;
  return `${head} ${r.failed} kayıt yapılamadı${first ? `: ${first}` : '.'}`;
}

function Item({
  item,
  selected,
  onToggle,
  onDone,
}: {
  item: ApprovalItem;
  selected: boolean;
  onToggle?: () => void;
  onDone: (text: string) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState<string | null>(null);
  const decide = useAccountMutation(
    (api, body: { decision: Decision; note?: string }) =>
      api.post('/approvals/decide', { tab: item.tab, id: item.id, decision: body.decision, note: body.note, openShiftId: item.openShiftId ?? undefined }),
    INVALIDATE,
  );
  const when = approvalWhen(item);
  const isOpenShift = item.tab === 'open-shifts';

  function send(decision: Decision) {
    if (decision === 'REJECTED') {
      const err = reasonError(reason);
      setReasonErr(err);
      if (err) return;
    }
    decide.mutate(
      { decision, note: reason.trim() || undefined },
      { onSuccess: () => onDone(decision === 'APPROVED' ? `${item.personName}: ${isOpenShift ? 'seçildi' : 'onaylandı'}.` : `${item.personName}: reddedildi.`) },
    );
  }

  return (
    <Card accessibilityLabel={`${item.personName}, ${item.kindLabel}`} style={{ marginBottom: space(1.5) }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        {onToggle ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={`${item.personName} seç`}
            onPress={onToggle}
            hitSlop={8}
            style={{ width: 24, height: 24, borderRadius: 6, borderWidth: 2, borderColor: colors.primary, backgroundColor: selected ? colors.primary : '#fff', marginRight: space(1.5), marginTop: 2 }}
          />
        ) : null}
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', color: colors.text }}>{item.personName}</Text>
          <Text style={{ color: colors.text, marginTop: 2 }}>
            {item.kindLabel}: {item.detail}
          </Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>
            {[when, item.branchName, `istek ${fmtDateTime(item.createdAt)}`].filter(Boolean).join(' · ')}
          </Text>
          {item.note ? <Text style={{ color: colors.muted, fontSize: 13, marginTop: 2 }}>Not: {item.note}</Text> : null}
          {item.warning ? <Text style={{ color: colors.warning, fontSize: 13, marginTop: 2 }}>Uyarı: {item.warning}</Text> : null}
        </View>
      </View>
      <ErrorBanner error={decide.error} />
      {!item.canDecide ? (
        <Text style={{ color: colors.muted, fontSize: 13, marginTop: space(1) }}>Bu kayda siz karar veremezsiniz.</Text>
      ) : rejecting ? (
        <View style={{ marginTop: space(1) }}>
          <Field label="Ret gerekçesi" value={reason} onChangeText={setReason} maxLength={300} error={reasonErr} placeholder="Personel bu notu görür" />
          <View style={{ flexDirection: 'row' }}>
            <Button tone="danger" title="Reddi gönder" onPress={() => send('REJECTED')} loading={decide.isPending} />
            <Button tone="plain" title="Vazgeç" onPress={() => setRejecting(false)} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', marginTop: space(1) }}>
          <Button tone="success" title={isOpenShift ? 'Bu kişiyi seç' : 'Onayla'} onPress={() => send('APPROVED')} loading={decide.isPending} />
          {isOpenShift ? null : <Button tone="plain" title="Reddet" onPress={() => setRejecting(true)} />}
        </View>
      )}
    </Card>
  );
}

/** Birleşik onay kutusu: izin, vardiya talebi, açık vardiya, fazla mesai, düzeltme, gün içi talep. */
export function ApprovalsScreen({ initialTab }: { initialTab?: ApprovalTab }) {
  const summary = useApprovalSummary();
  const tabs = (summary.data?.tabs ?? []).filter((t) => t.available).sort((a, b) => APPROVAL_TAB_ORDER.indexOf(a.key) - APPROVAL_TAB_ORDER.indexOf(b.key));
  const [picked, setPicked] = useState<ApprovalTab | undefined>(initialTab);
  const firstWithItems = tabs.find((t) => t.count > 0)?.key ?? tabs[0]?.key;
  const tab = picked && tabs.some((t) => t.key === picked) ? picked : firstWithItems;
  const current = tabs.find((t) => t.key === tab);
  const list = useApprovals(tab);
  const items = list.data?.items ?? [];
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [noteErr, setNoteErr] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const bulk = useAccountMutation((api, body: { decision: Decision }) => api.post<BulkApprovalResult>('/approvals/bulk', { tab, ids: selected, decision: body.decision, note: note.trim() || undefined }), INVALIDATE);

  useEffect(() => {
    setSelected([]);
    setNote('');
    setNoteErr(null);
  }, [tab]);

  const bulkable = !!current?.bulkable;
  const decidable = items.filter((i) => i.canDecide);

  function runBulk(decision: Decision) {
    if (decision === 'REJECTED') {
      const err = reasonError(note);
      setNoteErr(err);
      if (err) return;
    }
    bulk.mutate(
      { decision },
      {
        onSuccess: (r) => {
          setMessage(bulkText(r));
          setSelected([]);
          setNote('');
        },
      },
    );
  }

  if (summary.isPending) return <Loading />;
  if (!tabs.length) {
    return (
      <Screen>
        <ErrorBanner error={summary.error} />
        <Empty title="Onay yetkiniz yok" text="Rolünüzde talepleri onaylama yetkisi bulunmuyor." />
      </Screen>
    );
  }

  return (
    <Screen
      refreshing={list.isRefetching}
      onRefresh={() => {
        void summary.refetch();
        void list.refetch();
      }}
    >
      <ChoiceChips
        label="Onay türü"
        value={tab ?? ''}
        onChange={(v) => {
          setPicked(v as ApprovalTab);
          setMessage(null);
        }}
        items={tabs.map((t) => ({ key: t.key, label: t.count ? `${t.label} (${t.count})` : t.label }))}
      />
      {message ? <Banner tone="success">{message}</Banner> : null}
      <ErrorBanner error={list.error ?? bulk.error} />
      {bulkable && decidable.length > 1 ? (
        <View style={{ flexDirection: 'row', marginBottom: space(1) }}>
          <Button
            tone="plain"
            title={selected.length === decidable.length ? 'Seçimi kaldır' : 'Hepsini seç'}
            onPress={() => setSelected(selected.length === decidable.length ? [] : decidable.map((i) => i.id))}
          />
        </View>
      ) : null}
      {selected.length > 0 ? (
        <Card style={{ marginBottom: space(1.5) }}>
          <Text style={{ fontWeight: '700', color: colors.text, marginBottom: space(1) }}>{selected.length} kayıt seçildi</Text>
          <Field label="Not (reddederken zorunlu)" value={note} onChangeText={setNote} maxLength={300} error={noteErr} />
          <View style={{ flexDirection: 'row' }}>
            <Button tone="success" title={`Seçilenleri onayla (${selected.length})`} onPress={() => runBulk('APPROVED')} loading={bulk.isPending} />
            <Button tone="plain" title="Seçilenleri reddet" onPress={() => runBulk('REJECTED')} disabled={bulk.isPending} />
          </View>
        </Card>
      ) : null}
      {list.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        <Empty title="Bekleyen yok" text="Bu türde kararınızı bekleyen bir kayıt yok." />
      ) : (
        items.map((i) => (
          <Item
            key={`${i.tab}:${i.id}`}
            item={i}
            selected={selected.includes(i.id)}
            onToggle={bulkable && i.canDecide && i.bulkable ? () => setSelected((s) => (s.includes(i.id) ? s.filter((x) => x !== i.id) : [...s, i.id])) : undefined}
            onDone={(t) => {
              setMessage(t);
              setSelected((s) => s.filter((x) => x !== i.id));
            }}
          />
        ))
      )}
    </Screen>
  );
}
