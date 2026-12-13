import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';

import type { LiveStatusRow } from '../../api/types';
import { timeOf } from '../../lib/format';
import { avatarPath, LIVE_STATE, LiveFilter, liveFilter, telUrl } from '../../lib/manager';
import { isManager } from '../../lib/permissions';
import { useLiveStatus } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { Avatar } from '../../ui/Avatar';
import { Banner, Empty, ErrorBanner, Loading } from '../../ui/components';
import { Screen } from '../../ui/Screen';
import { colors, space } from '../../ui/theme';
import { BranchPicker } from './ManagerHomeScreen';
import { ChoiceChips } from './TeamTasksScreen';

const TONE: Record<string, string> = { danger: colors.danger, warning: colors.warning, success: colors.success, muted: colors.muted, info: colors.info };

/** Satırın ikinci satırı: vardiya saati, giriş, gecikme. */
export function liveDetail(r: LiveStatusRow): string {
  const parts: string[] = [];
  if (r.startsAt && r.endsAt) parts.push(`Vardiya ${timeOf(r.startsAt)}–${timeOf(r.endsAt)}`);
  else if (r.unplanned) parts.push('Vardiyası yok');
  if (r.firstClockIn) parts.push(`giriş ${timeOf(r.firstClockIn)}`);
  if (r.lastClockOut) parts.push(`çıkış ${timeOf(r.lastClockOut)}`);
  if (r.lateMinutes > 0) parts.push(`${r.lateMinutes} dk geç`);
  return parts.join(' · ');
}

function Row({ r }: { r: LiveStatusRow }) {
  const router = useRouter();
  const st = LIVE_STATE[r.state];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: space(1.5), marginBottom: space(1) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${r.personName}, ${st.label}`}
        onPress={() => router.push(`/kisi?id=${encodeURIComponent(r.membershipId)}`)}
        style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}
      >
        <Avatar name={r.personName} path={avatarPath(r.membershipId, r.avatarUpdatedAt)} />
        <View style={{ flex: 1, marginLeft: space(1.5) }}>
          <Text style={{ fontWeight: '700', color: colors.text }}>{r.personName}</Text>
          <Text style={{ color: TONE[st.tone], fontSize: 13, fontWeight: '600' }}>{st.label}</Text>
          <Text style={{ color: colors.muted, fontSize: 13 }}>
            {liveDetail(r)}
            {r.branchName ? ` · ${r.branchName}` : ''}
          </Text>
        </View>
      </Pressable>
      {r.phone ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${r.personName} kişisini ara`}
          onPress={() => void Linking.openURL(telUrl(r.phone!))}
          hitSlop={8}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: colors.border }}
        >
          <Text style={{ color: colors.primary, fontWeight: '600' }}>Ara</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function LiveStatusBody({ initialFilter = 'ALL' }: { initialFilter?: LiveFilter }) {
  const [branchId, setBranchId] = useState('');
  const [filter, setFilter] = useState<LiveFilter>(initialFilter);
  const status = useLiveStatus(branchId || undefined);
  const data = status.data;
  const rows = data ? liveFilter(data.rows, filter) : [];
  return (
    <Screen refreshing={status.isRefetching} onRefresh={() => void status.refetch()}>
      <ErrorBanner error={status.error} />
      {status.isPending ? <Loading /> : null}
      {data ? (
        <>
          <BranchPicker branches={data.branches} value={branchId} onChange={setBranchId} />
          <ChoiceChips
            label="Süzgeç"
            value={filter}
            onChange={setFilter}
            items={[
              { key: 'ALL', label: `Hepsi (${data.rows.length})` },
              { key: 'INSIDE', label: `İçeride (${liveFilter(data.rows, 'INSIDE').length})` },
              { key: 'LATE', label: `Geç (${liveFilter(data.rows, 'LATE').length})` },
              { key: 'MISSING', label: `Gelmedi (${liveFilter(data.rows, 'MISSING').length})` },
            ]}
          />
          {!data.visible ? <Banner tone="info">Rolünüzde ekibin durumunu görme yetkisi yok.</Banner> : null}
          {data.visible && !data.statusKnown ? <Banner tone="info">Giriş-çıkış görme yetkiniz olmadığı için yalnızca vardiya planı görünüyor.</Banner> : null}
          {data.visible && rows.length === 0 ? <Empty title="Kimse yok" text={filter === 'ALL' ? 'Bugün vardiyası olan ya da giriş yapan kimse yok.' : 'Bu süzgece uyan kimse yok.'} /> : null}
          {rows.map((r) => (
            <Row key={r.key} r={r} />
          ))}
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: space(1) }}>Son güncelleme {timeOf(data.asOf)}. Yenilemek için aşağı çekin.</Text>
        </>
      ) : null}
    </Screen>
  );
}

export function LiveStatusScreen({ filter }: { filter?: LiveFilter }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!isManager(access.data)) {
    return (
      <Screen>
        <Empty title="Bu ekran yöneticiler için" text="Rolünüzde yönetim yetkisi yok." />
      </Screen>
    );
  }
  return <LiveStatusBody initialFilter={filter} />;
}
