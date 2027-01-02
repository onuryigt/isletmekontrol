/**
 * Kişiler: ekip (şu anki durum ve ayın saatleriyle), ayrılanlar arşivi,
 * bekleyen davetler ve onay bekleyen özlük düzeltmeleri. Arama, şube ve rol
 * süzgeci, durum çipleri; satıra basınca personel kartı açılır.
 *
 * Liste `GET /members` ile kurulur. Şu anki durum ve ay özeti
 * `GET /members/overview`, kıdem, belge özeti ve bekleyen düzeltme
 * `GET /personnel/people` yanıtından eklenir; biri gelmezse sayfa o bilgi
 * olmadan çalışmaya devam eder.
 */
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1';
import {
  Avatar,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  IconButton,
  Link,
  List,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { Branch, CurrentPayRate, Member, MemberOverviewRow, PersonListItem, PersonState, ProfileChangeRow } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { FilterRow, KEEP_VISIBLE, NOT_A_FILTER, StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDay } from '../../lib/format';
import { can } from '../../lib/permissions';
import { DEPARTURE_REASON_LABEL, initialsOf, usePeople, useProfileChanges } from '../../lib/personnel';
import { regionLabels, unitLabel, useAccountMutation, useBranches, useBusinesses, useInvitations, useMembers, useMembersOverview, useRoles } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { InviteDialog, MemberDialog, PendingInvitations } from './PeopleDialogs';
import { PeopleBulkBar } from './PeopleBulk';
import { TillStaffEntry } from './TillStaff';
import { IdleAccess } from './person/IdleAccess';
import { StarterDecisions } from './person/StarterDecisions';
import { Turnover } from './person/Turnover';
import { hoursText, NowBadge } from './personShared';
import { rateText, WageDialog } from './WageDialog';
import { t as translate, tx } from '../../i18n';

export { inviteLink, MemberDialog } from './PeopleDialogs';

type TabKey = 'team' | 'departed' | 'invitations' | 'changes';
const TAB_SLUG: Record<TabKey, string> = { team: 'ekip', departed: 'ayrilanlar', invitations: 'davetler', changes: 'onay' };

/** Durum çipleri. `shiftOff` ve `docs` personel dosyasından gelir (39. aşama). */
export type PeopleStateFilter = 'all' | 'working' | 'leave' | 'disabled' | 'shiftOff' | 'docs';

export interface PeopleFilter {
  query: string;
  branchId: string;
  /** Çoklu rol süzgeci: boşsa bütün roller; doluysa kişinin rolü bunlardan biri olmalı. */
  roleIds: string[];
  state: PeopleStateFilter;
}

/** Adres çubuğundaki rol süzgeci (`?rol=id1,id2`). */
export const ROLE_PARAM = 'rol';
export function rolesFromParams(params: URLSearchParams): string[] {
  return [...new Set((params.get(ROLE_PARAM) ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
}
export function withRoles(params: URLSearchParams, roleIds: string[]): URLSearchParams {
  const next = new URLSearchParams(params);
  if (roleIds.length) next.set(ROLE_PARAM, roleIds.join(','));
  else next.delete(ROLE_PARAM);
  return next;
}

export function memberState(m: Pick<Member, 'status' | 'leftOn'>): PersonState {
  if (m.status === 'ACTIVE') return 'ACTIVE';
  return m.leftOn ? 'DEPARTED' : 'PASSIVE';
}

/** Kişinin çalıştığı şubeler; birimi olmayan kişi bütün hesapta çalışır (`null`). */
export function memberBranchIds(m: Pick<Member, 'units'>, branches: Branch[]): string[] | null {
  if (m.units.length === 0) return null;
  const ids = new Set<string>();
  for (const u of m.units) {
    if (u.branchId) ids.add(u.branchId);
    else if (u.businessId) branches.filter((b) => b.businessId === u.businessId).forEach((b) => ids.add(b.id));
  }
  return [...ids];
}

const fold = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Hızlı arama: ad, e-posta ve telefon; büyük-küçük harf ve Türkçe karakter ayrımı yapmaz. */
export function matchesSearch(m: Pick<Member, 'user' | 'loginType'>, q: string): boolean {
  const needle = fold(q.trim());
  if (!needle) return true;
  const digits = needle.replace(/\D/g, '');
  return (
    fold(m.user.fullName).includes(needle) ||
    fold(m.user.email ?? '').includes(needle) ||
    (m.loginType === 'TILL' && fold(translate('Kasa personeli')).includes(needle)) ||
    (digits.length >= 3 && (m.user.phone ?? '').replace(/\D/g, '').includes(digits))
  );
}

/** Belge uyarısı: eksik zorunlu belge, süresi dolmuş ya da dolmak üzere belge. */
const docIssueCount = (p: PersonListItem | undefined) => (p?.documents ? p.documents.expired + p.documents.expiring + p.documents.missing : 0);

/** Kişi listesini arama, şube, rol ve duruma göre süzer (saf mantık). */
export function filterMembers(
  members: Member[],
  f: PeopleFilter,
  overview: Map<string, MemberOverviewRow>,
  branches: Branch[] = [],
  extra: Map<string, PersonListItem> = new Map(),
): Member[] {
  return members.filter((m) => {
    if (!matchesSearch(m, f.query)) return false;
    if (f.branchId) {
      const ids = memberBranchIds(m, branches);
      if (ids && !ids.includes(f.branchId)) return false;
    }
    if (f.roleIds.length && !f.roleIds.includes(m.role.id)) return false;
    const now = overview.get(m.id)?.now.state;
    if (f.state === 'working' && now !== 'WORKING' && now !== 'ON_BREAK') return false;
    if (f.state === 'leave' && now !== 'ON_LEAVE') return false;
    if (f.state === 'disabled' && m.status !== 'DISABLED') return false;
    if (f.state === 'shiftOff' && !(m.status === 'ACTIVE' && m.shiftEnabled === false)) return false;
    if (f.state === 'docs' && !(m.status === 'ACTIVE' && docIssueCount(extra.get(m.id)) > 0)) return false;
    return true;
  });
}

/** Liste sıralaması; "default" sunucunun verdiği sırayı korur. */
export type PeopleSort = 'default' | 'name' | 'nameDesc' | 'role' | 'hiredNew' | 'hiredOld';
export const PEOPLE_SORT_LABEL: Record<PeopleSort, string> = {
  default: tx('Varsayılan'),
  name: tx('Ad (A–Z)'),
  nameDesc: tx('Ad (Z–A)'),
  role: tx('Rol'),
  hiredNew: tx('İşe giriş (yeni önce)'),
  hiredOld: tx('İşe giriş (eski önce)'),
};

/** Kişileri seçilen ölçüte göre sıralar (saf mantık); işe giriş tarihi olmayanlar sona kalır. */
export function sortMembers(list: Member[], by: PeopleSort): Member[] {
  if (by === 'default') return list;
  const name = (a: Member, b: Member) => a.user.fullName.localeCompare(b.user.fullName, 'tr');
  const hired = (m: Member) => (m.hiredOn ? String(m.hiredOn).slice(0, 10) : null);
  return [...list].sort((a, b) => {
    if (by === 'name') return name(a, b);
    if (by === 'nameDesc') return name(b, a);
    if (by === 'role') return a.role.name.localeCompare(b.role.name, 'tr') || name(a, b);
    const ha = hired(a);
    const hb = hired(b);
    if (ha === hb) return name(a, b);
    if (!ha) return 1;
    if (!hb) return -1;
    return by === 'hiredNew' ? hb.localeCompare(ha) : ha.localeCompare(hb);
  });
}

/** Satırın ay özeti: "Bu ay 112 sa / 120 sa planlı · 2 geç · 1 gelmedi". */
export function monthLine(r: MemberOverviewRow | undefined): string | null {
  if (!r) return null;
  if (!r.workedMinutes && !r.plannedMinutes) return translate('Bu ay kayıt yok');
  const parts = [r.plannedMinutes ? translate('Bu ay {calisilan} / {planli} planlı', { calisilan: hoursText(r.workedMinutes), planli: hoursText(r.plannedMinutes) }) : translate('Bu ay {calisilan}', { calisilan: hoursText(r.workedMinutes) })];
  if (r.late) parts.push(translate('{n} geç', { n: r.late }));
  if (r.absent) parts.push(translate('{n} gelmedi', { n: r.absent }));
  return parts.join(' · ');
}

function csvCell(v: string) {
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const EMPTY_FILTER: Omit<PeopleFilter, 'roleIds'> = { query: '', branchId: '', state: 'all' };

export function PeoplePage() {
  const { data: access } = useAccess();
  const canManage = can(access, 'MEMBER_MANAGE');
  const canFile = can(access, 'PERSONNEL_MANAGE');
  const members = useMembers();
  const people = usePeople(can(access, 'MEMBER_VIEW'));
  const invitations = useInvitations(canManage);
  const roles = useRoles(can(access, 'ROLE_VIEW'));
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const changes = useProfileChanges({ status: 'PENDING' }, canFile);
  const overview = useMembersOverview(undefined, can(access, 'ATTENDANCE_VIEW'));
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [localFilter, setFilter] = useState<Omit<PeopleFilter, 'roleIds'>>(EMPTY_FILTER);
  const urlRoleIds = useMemo(() => rolesFromParams(params), [params]);
  const [sortBy, setSortBy] = useState<PeopleSort>('default');
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  /** Toplu işlem için seçilenler; null iken seçim kapalıdır. */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [wage, setWage] = useState<Member | null>(null);
  const { api, accountId, user } = useSession();
  const canPay = can(access, 'PAYROLL_VIEW');
  const rates = useQuery({
    queryKey: ['payroll', accountId, 'current'],
    queryFn: () => api.get<CurrentPayRate[]>('/payroll/rates'),
    enabled: !!accountId && canPay,
  });
  const rateOf = new Map((rates.data ?? []).map((r) => [r.membershipId, r]));
  const ov = useMemo(() => new Map((overview.data?.people ?? []).map((r) => [r.membershipId, r])), [overview.data]);
  const extraOf = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p])), [people.data]);
  const remove = useAccountMutation<string>((api, id) => api.delete(`/members/${id}`), ['members', 'personnel-people']);

  const all = useMemo(() => members.data ?? [], [members.data]);
  // Ekip: çalışanlar ve pasifler. İşten ayrılanlar ayrı sekmede arşivlenir.
  const team = useMemo(() => all.filter((m) => memberState(m) !== 'DEPARTED'), [all]);
  const departed = useMemo(() => all.filter((m) => memberState(m) === 'DEPARTED'), [all]);
  const pendingInvites = invitations.data?.length ?? 0;
  const pendingChanges = changes.data?.changes ?? [];
  // Rol süzgeci: yetki varsa rol listesinden, yoksa listede görünen rollerden.
  const roleOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of roles.data ?? []) seen.set(r.id, r.name);
    for (const m of all) if (!seen.has(m.role.id)) seen.set(m.role.id, m.role.name);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [roles.data, all]);
  const roleName = useMemo(() => new Map(roleOptions.map((r) => [r.id, r.name])), [roleOptions]);
  // Adresteki tanınmayan rol (silinmiş ya da başka hesabın) süzgece girmez.
  const roleIds = roleOptions.length ? urlRoleIds.filter((id) => roleName.has(id)) : urlRoleIds;
  const setRoleIds = (ids: string[]) => setParams(withRoles(params, ids), { replace: true });
  const clearFilters = () => {
    setFilter(EMPTY_FILTER);
    setRoleIds([]);
  };
  const filter: PeopleFilter = { ...localFilter, roleIds };

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'team', label: translate('Ekip ({n})', { n: team.length }) },
    ...(departed.length > 0 || params.get('sekme') === TAB_SLUG.departed ? [{ key: 'departed' as const, label: translate('Ayrılanlar ({n})', { n: departed.length }) }] : []),
    ...(canManage ? [{ key: 'invitations' as const, label: translate('Bekleyen davetler ({n})', { n: pendingInvites }) }] : []),
    ...(canFile ? [{ key: 'changes' as const, label: translate('Onay bekleyenler ({n})', { n: pendingChanges.length }) }] : []),
  ];
  const wanted = (Object.keys(TAB_SLUG) as TabKey[]).find((k) => TAB_SLUG[k] === params.get('sekme'));
  const tab: TabKey = wanted && tabs.some((t) => t.key === wanted) ? wanted : 'team';
  const setTab = (key: TabKey) => {
    const next = new URLSearchParams(params);
    if (key === 'team') next.delete('sekme');
    else next.set('sekme', TAB_SLUG[key]);
    setParams(next, { replace: true });
  };

  const listing = tab === 'team' || tab === 'departed';
  const base = tab === 'departed' ? departed : team;
  // Durum çipleri yalnızca ekipte anlamlıdır; arşivde arama, şube ve rol kalır.
  const shown = listing ? sortMembers(filterMembers(base, tab === 'team' ? filter : { ...filter, state: 'all' }, ov, branches.data, extraOf), sortBy) : [];
  const filtering = !!filter.query.trim() || filter.roleIds.length > 0 || !!filter.branchId || (tab === 'team' && filter.state !== 'all');
  const counts = {
    working: team.filter((m) => ['WORKING', 'ON_BREAK'].includes(ov.get(m.id)?.now.state ?? '')).length,
    leave: team.filter((m) => ov.get(m.id)?.now.state === 'ON_LEAVE').length,
    disabled: team.filter((m) => m.status === 'DISABLED').length,
    shiftOff: team.filter((m) => m.status === 'ACTIVE' && m.shiftEnabled === false).length,
    docs: team.filter((m) => m.status === 'ACTIVE' && docIssueCount(extraOf.get(m.id)) > 0).length,
  };
  const stateChip = (key: PeopleStateFilter, label: string) => (
    <Chip
      key={key}
      label={label}
      clickable
      color={filter.state === key ? 'primary' : 'default'}
      variant={filter.state === key ? 'filled' : 'outlined'}
      onClick={() => setFilter((f) => ({ ...f, state: f.state === key && key !== 'all' ? 'all' : key }))}
    />
  );

  // Kişi kendini, yönetemediği kişiyi ve hesap sahibini toplu işleme katamaz; sürümsüz satır eski sunucudandır.
  const pickable = (m: Member) => canManage && m.manageable !== false && m.id !== access?.membershipId && !!m.version && !m.role.isOwner;
  const selecting = tab === 'team' && !!picked;
  const toggle = (id: string) => setPicked((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next; });

  const label = (u: Member['units'][number]) => unitLabel(u, businesses.data, branches.data);
  const places = (m: Member) => (m.units.length ? [...m.units.map(label), ...regionLabels(m.regions)].join(', ') : '');

  function exportCsv() {
    const header = [translate('Ad soyad'), translate('E-posta'), translate('Telefon'), translate('Rol'), translate('Çalıştığı yerler'), translate('İşe giriş'), translate('Durum'), translate('Mesai'), translate('Bu ay çalışılan (dk)'), translate('Bu ay planlanan (dk)'), translate('Ayrılış tarihi'), translate('Ayrılış nedeni')];
    const rows = shown.map((m) => {
      const state = memberState(m);
      const month = ov.get(m.id);
      return [
        m.user.fullName,
        m.user.email ?? '',
        m.user.phone ?? '',
        m.role.name,
        places(m) || translate('Bütün hesap'),
        m.hiredOn ? fmtDate(m.hiredOn) : '',
        state === 'ACTIVE' ? translate('Çalışıyor') : state === 'PASSIVE' ? translate('Pasif') : translate('Ayrıldı'),
        m.shiftEnabled === false ? translate('Kapalı|anahtar') : translate('Aktif'),
        month ? String(month.workedMinutes) : '',
        month ? String(month.plannedMinutes) : '',
        m.leftOn ? fmtDate(m.leftOn) : '',
        m.leaveReason ? translate(DEPARTURE_REASON_LABEL[m.leaveReason]) : '',
      ];
    });
    const text = [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
    saveBlob(new Blob([`\ufeff${text}`], { type: 'text/csv;charset=utf-8' }), `kisiler-${TAB_SLUG[tab]}.csv`);
  }

  return (
    <>
      <PageHeader
        title={translate('Kişiler')}
        subtitle={translate('Ekibinizi davet edin; her kişinin rolü ve çalıştığı şubeler ne görebileceğini belirler. Satıra basınca personel kartı açılır.')}
        action={
          canManage && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              {access?.modules?.POS !== false && can(access, 'POS_MANAGE') && (
                <TillStaffEntry key={JSON.stringify([accountId, user?.id])} />
              )}
              <Button variant="contained" startIcon={<PersonAddIcon />} onClick={() => setInviting(true)}>
                {translate('Kişi davet et')}
              </Button>
            </Stack>
          )
        }
      />
      {tabs.length > 1 && (
        <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
          {tabs.map((t) => (
            <Tab key={t.key} value={t.key} label={t.label} />
          ))}
        </Tabs>
      )}
      <ErrorAlert error={members.error ?? remove.error} />
      {tab === 'team' && can(access, 'PERSONNEL_VIEW') && <StarterDecisions branchId={filter.branchId || undefined} />}
      {tab === 'team' && canManage && <IdleAccess />}
      {tab === 'departed' && can(access, 'PERSONNEL_VIEW') && <Turnover branchId={filter.branchId || undefined} />}

      {listing &&
        (members.isPending ? (
          <Loading />
        ) : (
          <>
            <FilterRow sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 218px), 1fr))', gap: 1.5, mb: 1.5, '& > .MuiFormControl-root': { width: '100%', maxWidth: 'none', minWidth: 0 } }} role="group" aria-label={translate('Süzgeçler')}>
              <TextField
                {...KEEP_VISIBLE}
                size="small"
                label={translate('Ara')}
                placeholder={translate('İsim, e-posta ya da telefon')}
                value={filter.query}
                onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
              />
              {(branches.data?.length ?? 0) > 1 && (
                <BranchSelect
                  fullWidth
                  branches={branches.data ?? []}
                  businesses={businesses.data ?? []}
                  value={filter.branchId}
                  onChange={(branchId) => setFilter((f) => ({ ...f, branchId }))}
                  allLabel={translate('Bütün şubeler')}
                />
              )}
              {roleOptions.length > 0 && (
                <TextField
                  select
                  size="small"
                  label={translate('Rol')}
                  value={roleIds}
                  onChange={(e) => {
                    const v = e.target.value as unknown as string[] | string;
                    setRoleIds(typeof v === 'string' ? v.split(',').filter(Boolean) : v);
                  }}
                  slotProps={{
                    select: {
                      multiple: true,
                      displayEmpty: true,
                      renderValue: (v) => {
                        const ids = v as string[];
                        if (ids.length === 0) return translate('Bütün roller');
                        if (ids.length === 1) return roleName.get(ids[0]) ?? translate('1 rol');
                        return translate('{n} rol seçili', { n: ids.length });
                      },
                    },
                    inputLabel: { shrink: true },
                  }}
                >
                  {roleOptions.map((r) => (
                    <MenuItem key={r.id} value={r.id} dense>
                      <Checkbox size="small" checked={roleIds.includes(r.id)} sx={{ p: 0.5, mr: 1 }} />
                      <ListItemText primary={r.name} />
                    </MenuItem>
                  ))}
                </TextField>
              )}
              <TextField select {...NOT_A_FILTER} size="small" label={translate('Sırala')} value={sortBy} onChange={(e) => setSortBy(e.target.value as PeopleSort)}>
                {(Object.keys(PEOPLE_SORT_LABEL) as PeopleSort[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {translate(PEOPLE_SORT_LABEL[k])}
                  </MenuItem>
                ))}
              </TextField>
            </FilterRow>
            {filtering && (
              <Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ flexWrap: 'wrap', mb: 1.5 }} role="group" aria-label={translate('Etkin süzgeçler')}>
                {filter.query.trim() && <Chip size="small" label={translate('Arama: {arama}', { arama: filter.query.trim() })} onDelete={() => setFilter((f) => ({ ...f, query: '' }))} />}
                {filter.branchId && (
                  <Chip
                    size="small"
                    label={translate('Şube: {sube}', { sube: branches.data?.find((b) => b.id === filter.branchId)?.name ?? translate('seçili') })}
                    onDelete={() => setFilter((f) => ({ ...f, branchId: '' }))}
                  />
                )}
                {roleIds.map((id) => (
                  <Chip key={id} size="small" label={translate('Rol: {rol}', { rol: roleName.get(id) ?? translate('bilinmeyen') })} onDelete={() => setRoleIds(roleIds.filter((x) => x !== id))} />
                ))}
                <Button size="small" onClick={clearFilters}>
                  {translate('Temizle')}
                </Button>
              </Stack>
            )}
            <Stack direction="row" spacing={1} useFlexGap alignItems="center" sx={{ flexWrap: 'wrap', mb: 2 }}>
              {tab === 'team' && (
                <>
                  {stateChip('all', translate('Hepsi {n}', { n: team.length }))}
                  {overview.data && stateChip('working', translate('Şu an işte {n}', { n: counts.working }))}
                  {overview.data && stateChip('leave', translate('Bugün izinde {n}', { n: counts.leave }))}
                  {counts.disabled > 0 && stateChip('disabled', translate('Pasif {n}', { n: counts.disabled }))}
                  {counts.shiftOff > 0 && stateChip('shiftOff', translate('Mesai kapalı {n}', { n: counts.shiftOff }))}
                  {counts.docs > 0 && stateChip('docs', translate('Belge uyarısı {n}', { n: counts.docs }))}
                </>
              )}
              <Box sx={{ flex: 1 }} />
              <Typography variant="body2" color="text.secondary" aria-live="polite">
                {filtering ? translate('{n} / {toplam} kişi', { n: shown.length, toplam: base.length }) : translate('{n} kişi', { n: shown.length })}
              </Typography>
              {tab === 'team' && !picked && shown.some(pickable) && (
                <Button size="small" onClick={() => setPicked(new Set())}>
                  {translate('Toplu işlem')}
                </Button>
              )}
              <Button size="small" startIcon={<DownloadIcon />} onClick={exportCsv} disabled={shown.length === 0}>
                {translate('CSV indir')}
              </Button>
            </Stack>
            {selecting && (
              <PeopleBulkBar
                selected={team.filter((m) => picked.has(m.id) && pickable(m))}
                roles={(roles.data ?? []).filter((r) => !r.isOwner)}
                onAll={() => setPicked(new Set(shown.filter(pickable).map((m) => m.id)))}
                onDone={() => setPicked(null)}
                onCancel={() => setPicked(null)}
              />
            )}
            {shown.length === 0 ? (
              base.length ? (
                <EmptyState
                  title={translate('Bu süzgece uyan kişi yok')}
                  text={translate('Aramayı ya da seçimleri değiştirerek tekrar bakabilirsiniz.')}
                  action={<Button onClick={clearFilters}>{translate('Süzgeçleri temizle')}</Button>}
                />
              ) : tab === 'departed' ? (
                <EmptyState title={translate('Ayrılan kişi yok')} text={translate('İşten ayrılan kişiler, ayrılış tarihi ve nedeniyle burada arşivlenir.')} />
              ) : (
                <EmptyState title={translate('Henüz ekipte kimse yok')} text={translate('Kişi davet ederek ekibinizi kurabilirsiniz.')} />
              )
            ) : tab === 'departed' ? (
              <Card>
                <TableContainer>
                  <Table size="small" aria-label={translate('Ayrılanlar')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Kişi')}</TableCell>
                        <TableCell>{translate('Rol ve çalıştığı yer')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Ayrılış')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Durum')}</TableCell>
                        <TableCell align="right" aria-label={translate('İşlemler|eylem')} />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {shown.map((m) => {
                        const self = m.id === access?.membershipId;
                        const editable = canManage && m.manageable !== false && !self && (!m.role.isOwner || access?.role.isOwner);
                        return (
                          <PersonRow
                            key={m.id}
                            member={m}
                            extra={extraOf.get(m.id)}
                            self={self}
                            units={places(m)}
                            payText={null}
                            onRemove={editable ? () => setRemoving(m) : undefined}
                          />
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Card>
            ) : (
              <Card>
                <List disablePadding aria-label={translate('Ekip')}>
                  {shown.map((m, i) => {
                    const self = m.id === access?.membershipId;
                    const editable = canManage && m.manageable !== false && (!self || access?.role.isOwner) && (!m.role.isOwner || access?.role.isOwner);
                    const pay = rateOf.get(m.id);
                    const row = ov.get(m.id);
                    const line = monthLine(row);
                    const extra = extraOf.get(m.id);
                    const docs = m.status === 'ACTIVE' ? extra?.documents : undefined;
                    const docIssues = docs ? docs.expired + docs.missing : 0;
                    return (
                      <ListItem
                        key={m.id}
                        disablePadding
                        divider={i < shown.length - 1}
                        sx={{ '@media (max-width: 480px)': { flexDirection: 'column', alignItems: 'stretch' } }}
                      >
                        <ListItemButton
                          {...(selecting
                            ? { role: 'checkbox', 'aria-checked': picked.has(m.id), 'aria-label': m.user.fullName, disabled: !pickable(m), onClick: () => toggle(m.id) }
                            : { onClick: () => navigate(`/panel/kisiler/${m.id}`), 'aria-label': translate('{fullName} kartını aç', { fullName: m.user.fullName }) })}
                          sx={{ minWidth: 0, py: 1.25, overflowWrap: 'anywhere', '& .MuiChip-root': { maxWidth: '100%' } }}
                        >
                          {selecting && <Checkbox checked={picked.has(m.id)} tabIndex={-1} disableRipple inputProps={{ 'aria-hidden': true }} />}
                          <ListItemAvatar>
                            <Avatar
                              sx={(t) => ({
                                bgcolor: m.status === 'ACTIVE' ? dsOf(t).accentSoft : dsOf(t).surface2,
                                color: m.status === 'ACTIVE' ? dsOf(t).accent : dsOf(t).ink3,
                                fontSize: 14,
                                fontWeight: 600,
                              })}
                            >
                              {initialsOf(m.user.fullName)}
                            </Avatar>
                          </ListItemAvatar>
                          <ListItemText
                            primary={
                              <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
                                <span>{m.user.fullName}</span>
                                {self && <Chip size="small" label={translate('Siz')} />}
                                {m.status === 'DISABLED' && <StatusBadge status="locked" label={translate('Pasif')} />}
                                <NowBadge now={row?.now} />
                                {m.status === 'ACTIVE' && m.shiftEnabled === false && <StatusBadge status="info" label={translate('Mesai kapalı')} />}
                                {docIssues > 0 && <StatusBadge status="critical" label={translate('{docIssues} belge eksik ya da süresi dolmuş', { docIssues })} />}
                                {docs && docs.expiring > 0 && <StatusBadge status="behind" label={translate('{expiring} belgenin süresi yaklaşıyor', { expiring: docs.expiring })} />}
                                {extra?.pendingChange && <StatusBadge status="behind" label={translate('Düzeltme onay bekliyor')} />}
                              </Stack>
                            }
                            secondary={
                              <>
                                <span>{m.loginType === 'TILL' ? translate('Kasa personeli') : m.user.email || '—'}</span>
                                <br />
                                <strong>{m.role.name}</strong>
                                {m.units.length > 0 && ` · ${places(m)}`}
                                {m.hiredOn && (
                                  <>
                                    <br />
                                    {translate('İşe giriş {tarih}', { tarih: fmtDate(m.hiredOn) }) + (extra?.seniority ? ' · ' + translate('kıdem {sure}', { sure: extra.seniority.text }) : '')}
                                  </>
                                )}
                                {line && (
                                  <>
                                    <br />
                                    {line}
                                  </>
                                )}
                                {pay && (
                                  <>
                                    <br />
                                    {pay.current ? rateText(pay.current) : translate('Ücret girilmemiş')}
                                    {pay.upcoming && ' · ' + translate('{tarih} gününden yeni ücret', { tarih: fmtDate(pay.upcoming.effectiveFrom) })}
                                  </>
                                )}
                              </>
                            }
                            secondaryTypographyProps={{ component: 'div' }}
                          />
                        </ListItemButton>
                        {!selecting && (editable || pay) && (
                          <Stack direction="row" sx={{ flexShrink: 0, justifyContent: 'flex-end', px: 1, '& .MuiIconButton-root': { minWidth: 44, minHeight: 44 } }}>
                            {pay && (
                              <Tooltip title={translate('Ücret')}>
                                <IconButton onClick={() => setWage(m)} aria-label={translate('{fullName} ücreti', { fullName: m.user.fullName })}>
                                  <PaymentsIcon />
                                </IconButton>
                              </Tooltip>
                            )}
                            {editable && (
                              <Tooltip title={translate('Düzenle')}>
                                <IconButton onClick={() => setEditing(m)} aria-label={translate('{fullName} düzenle', { fullName: m.user.fullName })}>
                                  <EditIcon />
                                </IconButton>
                              </Tooltip>
                            )}
                            {editable && !self && (
                              <Tooltip title={translate('Hesaptan çıkar')}>
                                <IconButton onClick={() => setRemoving(m)} aria-label={translate('{fullName} çıkar', { fullName: m.user.fullName })}>
                                  <DeleteIcon />
                                </IconButton>
                              </Tooltip>
                            )}
                          </Stack>
                        )}
                      </ListItem>
                    );
                  })}
                </List>
              </Card>
            )}
          </>
        ))}
      {tab === 'invitations' && canManage && <PendingInvitations invitations={invitations.data} loading={invitations.isPending} roles={roles.data ?? []} label={label} />}
      {tab === 'changes' && canFile && <PendingChanges changes={pendingChanges} loading={changes.isPending} />}

      {inviting && <InviteDialog roles={roles.data ?? []} onClose={() => setInviting(false)} />}
      {wage && <WageDialog membershipId={wage.id} personName={wage.user.fullName} onClose={() => setWage(null)} />}
      {editing && <MemberDialog member={editing} roles={roles.data ?? []} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title={translate('Hesaptan çıkarılsın mı?')}
        text={translate('{kisi} artık bu hesaba giremeyecek ve özlük dosyası silinecek. Kişi işten ayrıldıysa silmek yerine kartından ayrılışını kaydedin; geçmişi arşivde kalır. Kişinin kendi kullanıcı hesabı ve başka hesaplardaki üyelikleri silinmez.', { kisi: removing?.user.fullName ?? '' })}
        confirmLabel={translate('Çıkar')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          setRemoving(null);
          remove.reset();
        }}
        onConfirm={() => remove.mutate(removing!.id, { onSuccess: () => setRemoving(null) })}
      />
    </>
  );
}

function PersonRow(props: {
  member: Member;
  extra?: PersonListItem;
  self: boolean;
  units: string;
  payText: string | null;
  onWage?: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const { member: m, extra } = props;
  const state = memberState(m);
  const docs = extra?.documents;
  const docIssues = docs ? docs.expired + docs.missing : 0;
  return (
    <TableRow hover>
      <TableCell>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Avatar
            aria-hidden
            sx={(t) => ({
              width: 36,
              height: 36,
              bgcolor: state === 'ACTIVE' ? dsOf(t).accentSoft : dsOf(t).surface2,
              color: state === 'ACTIVE' ? dsOf(t).accent : dsOf(t).ink3,
              fontSize: 13,
              fontWeight: 600,
            })}
          >
            {initialsOf(m.user.fullName)}
          </Avatar>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
              <Link component={RouterLink} to={`/panel/kisiler/${m.id}`} underline="hover" color="inherit" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {m.user.fullName}
              </Link>
              {props.self && <Chip size="small" label={translate('Siz')} />}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
              {[m.loginType === 'TILL' ? translate('Kasa personeli') : m.user.email, m.user.phone].filter(Boolean).join(' · ') || '—'}
            </Typography>
          </Box>
        </Stack>
      </TableCell>
      <TableCell>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {m.role.name}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {props.units || translate('Bütün hesap')}
        </Typography>
        {props.payText && (
          <Typography variant="body2" color="text.secondary">
            {props.payText}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>
        {state === 'DEPARTED' ? (
          <>
            <Typography variant="body2">{m.leftOn ? fmtDate(m.leftOn) : ''}</Typography>
            <Typography variant="body2" color="text.secondary">
              {m.leaveReason ? translate(DEPARTURE_REASON_LABEL[m.leaveReason]) : ''}
            </Typography>
          </>
        ) : m.hiredOn ? (
          <>
            <Typography variant="body2">{fmtDate(m.hiredOn)}</Typography>
            {extra?.seniority && (
              <Typography variant="body2" color="text.secondary">
                {extra.seniority.text}
              </Typography>
            )}
          </>
        ) : (
          <Typography variant="body2" color="text.secondary">
            {translate('Girilmemiş')}
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
        <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
          {state === 'PASSIVE' && <StatusBadge status="locked" label={translate('Pasif')} />}
          {state === 'DEPARTED' && <StatusBadge status="locked" label={translate('Ayrıldı')} />}
          {state === 'ACTIVE' && m.shiftEnabled === false && <StatusBadge status="info" label={translate('Mesai kapalı')} />}
          {state === 'ACTIVE' && docIssues > 0 && <StatusBadge status="critical" label={translate('{docIssues} belge eksik ya da süresi dolmuş', { docIssues })} />}
          {state === 'ACTIVE' && docs && docs.expiring > 0 && <StatusBadge status="behind" label={translate('{expiring} belgenin süresi yaklaşıyor', { expiring: docs.expiring })} />}
          {extra?.pendingChange && <StatusBadge status="behind" label={translate('Düzeltme onay bekliyor')} />}
        </Stack>
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
        {props.onWage && (
          <Tooltip title={translate('Ücret')}>
            <IconButton onClick={props.onWage} aria-label={translate('{fullName} ücreti', { fullName: m.user.fullName })}>
              <PaymentsIcon />
            </IconButton>
          </Tooltip>
        )}
        {props.onEdit && (
          <Tooltip title={translate('Rol ve birimleri düzenle')}>
            <IconButton onClick={props.onEdit} aria-label={translate('{fullName} düzenle', { fullName: m.user.fullName })}>
              <EditIcon />
            </IconButton>
          </Tooltip>
        )}
        {props.onRemove && (
          <Tooltip title={translate('Hesaptan çıkar')}>
            <IconButton onClick={props.onRemove} aria-label={translate('{fullName} çıkar', { fullName: m.user.fullName })}>
              <DeleteIcon />
            </IconButton>
          </Tooltip>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Onay bekleyen özlük düzeltmeleri: karar kişinin kartında, Özlük sekmesinde verilir. */
function PendingChanges({ changes, loading }: { changes: ProfileChangeRow[]; loading: boolean }) {
  if (loading) return <Loading />;
  if (changes.length === 0) {
    return (
      <Card>
        <EmptyState title={translate('Onay bekleyen düzeltme yok')} text={translate('Çalışanların kendi dosyalarından gönderdiği bilgi düzeltmeleri ve davetle gelen bilgiler burada listelenir.')} />
      </Card>
    );
  }
  return (
    <Card>
      <TableContainer>
        <Table size="small" aria-label={translate('Onay bekleyen düzeltmeler')}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Kişi')}</TableCell>
              <TableCell>{translate('Değişen alanlar')}</TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Gönderim')}</TableCell>
              <TableCell align="right" aria-label={translate('İşlemler|eylem')} />
            </TableRow>
          </TableHead>
          <TableBody>
            {changes.map((c) => (
              <TableRow key={c.id} hover>
                <TableCell>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {c.person.fullName}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {c.person.roleName}
                  </Typography>
                </TableCell>
                <TableCell>
                  <Typography variant="body2">{c.fields.map((f) => f.label).join(', ')}</Typography>
                  {c.source === 'INVITATION' && (
                    <Typography variant="body2" color="text.secondary">
                      {translate('Davet kabul edilirken girildi')}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{fmtDay(c.updatedAt)}</TableCell>
                <TableCell align="right">
                  <Button component={RouterLink} to={`/panel/kisiler/${c.membershipId}?sekme=ozluk`} size="small">
                    {translate('İncele')}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Card>
  );
}
