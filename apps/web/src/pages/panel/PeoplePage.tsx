/**
 * Kişiler (39. aşama): çalışanlar, pasifler, ayrılanlar, bekleyen davetler ve
 * onay bekleyen özlük düzeltmeleri. Hızlı arama, rol ve şube süzgeci; her
 * satır kişinin kartını açar.
 *
 * Liste `GET /members` ile kurulur; belge özeti, kıdem ve bekleyen düzeltme
 * `GET /personnel/people` yanıtından eklenir. O yanıt gelmezse sayfa sade
 * haliyle çalışmaya devam eder.
 */
import ClearIcon from '@mui/icons-material/Clear';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import DownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1';
import SearchIcon from '@mui/icons-material/Search';
import {
  Avatar,
  Box,
  Button,
  Card,
  Chip,
  Grid,
  IconButton,
  InputAdornment,
  Link,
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
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { Branch, CurrentPayRate, Member, PersonListItem, PersonState, ProfileChangeRow } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatTile, StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { saveBlob } from '../../lib/download';
import { fmtDate, fmtDay } from '../../lib/format';
import { can } from '../../lib/permissions';
import { DEPARTURE_REASON_LABEL, initialsOf, usePeople, useProfileChanges } from '../../lib/personnel';
import { unitLabel, useAccountMutation, useBranches, useBusinesses, useInvitations, useMembers, useRoles } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { BranchSelect } from './BranchFilter';
import { InviteDialog, MemberDialog, PendingInvitations } from './PeopleDialogs';
import { rateText, WageDialog } from './WageDialog';

export { inviteLink } from './PeopleDialogs';

type TabKey = 'active' | 'passive' | 'departed' | 'invitations' | 'changes';
const TAB_SLUG: Record<TabKey, string> = { active: 'calisanlar', passive: 'pasif', departed: 'ayrilanlar', invitations: 'davetler', changes: 'onay' };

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
    .replace(/[̀-ͯ]/g, '');

/** Hızlı arama: ad, e-posta ve telefon; büyük-küçük harf ve Türkçe karakter ayrımı yapmaz. */
export function matchesSearch(m: Pick<Member, 'user'>, q: string): boolean {
  const needle = fold(q.trim());
  if (!needle) return true;
  const digits = needle.replace(/\D/g, '');
  return (
    fold(m.user.fullName).includes(needle) ||
    fold(m.user.email).includes(needle) ||
    (digits.length >= 3 && (m.user.phone ?? '').replace(/\D/g, '').includes(digits))
  );
}

function csvCell(v: string) {
  return /[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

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
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [roleId, setRoleId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [inviting, setInviting] = useState(false);
  const [editing, setEditing] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [wage, setWage] = useState<Member | null>(null);
  const { api, accountId } = useSession();
  const canPay = can(access, 'PAYROLL_VIEW');
  const rates = useQuery({
    queryKey: ['payroll', accountId, 'current'],
    queryFn: () => api.get<CurrentPayRate[]>('/payroll/rates'),
    enabled: !!accountId && canPay,
  });
  const rateOf = new Map((rates.data ?? []).map((r) => [r.membershipId, r]));
  const extraOf = useMemo(() => new Map((people.data?.people ?? []).map((p) => [p.id, p])), [people.data]);
  const remove = useAccountMutation<string>((api, id) => api.delete(`/members/${id}`), ['members', 'personnel-people']);

  const all = useMemo(() => members.data ?? [], [members.data]);
  const byState = (s: PersonState) => all.filter((m) => memberState(m) === s);
  const counts = { active: byState('ACTIVE').length, passive: byState('PASSIVE').length, departed: byState('DEPARTED').length };
  const pendingInvites = invitations.data?.length ?? 0;
  const pendingChanges = changes.data?.changes ?? [];

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'active', label: `Çalışanlar (${counts.active})` },
    ...(counts.passive > 0 ? [{ key: 'passive' as const, label: `Pasif (${counts.passive})` }] : []),
    { key: 'departed', label: `Ayrılanlar (${counts.departed})` },
    ...(canManage ? [{ key: 'invitations' as const, label: `Bekleyen davetler (${pendingInvites})` }] : []),
    ...(canFile ? [{ key: 'changes' as const, label: `Onay bekleyenler (${pendingChanges.length})` }] : []),
  ];
  const wanted = (Object.keys(TAB_SLUG) as TabKey[]).find((k) => TAB_SLUG[k] === params.get('sekme'));
  const tab: TabKey = wanted && tabs.some((t) => t.key === wanted) ? wanted : 'active';
  const setTab = (key: TabKey) => {
    const next = new URLSearchParams(params);
    if (key === 'active') next.delete('sekme');
    else next.set('sekme', TAB_SLUG[key]);
    setParams(next, { replace: true });
  };

  const listState: PersonState | null = tab === 'active' ? 'ACTIVE' : tab === 'passive' ? 'PASSIVE' : tab === 'departed' ? 'DEPARTED' : null;
  const filtered = listState
    ? byState(listState).filter((m) => {
        if (!matchesSearch(m, q)) return false;
        if (roleId && m.role.id !== roleId) return false;
        if (branchId) {
          const ids = memberBranchIds(m, branches.data ?? []);
          if (ids && !ids.includes(branchId)) return false;
        }
        return true;
      })
    : [];
  const filtering = !!q.trim() || !!roleId || !!branchId;
  const clearFilters = () => {
    setQ('');
    setRoleId('');
    setBranchId('');
  };
  // Rol süzgeci: yetki varsa rol listesinden, yoksa listede görünen rollerden.
  const roleOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of roles.data ?? []) seen.set(r.id, r.name);
    for (const m of all) if (!seen.has(m.role.id)) seen.set(m.role.id, m.role.name);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [roles.data, all]);

  const label = (u: Member['units'][number]) => unitLabel(u, businesses.data, branches.data);
  const docAlerts = (people.data?.people ?? []).filter((p) => p.state === 'ACTIVE' && p.documents && p.documents.expired + p.documents.expiring + p.documents.missing > 0).length;
  const shiftOff = byState('ACTIVE').filter((m) => m.shiftEnabled === false).length;

  function exportCsv() {
    const header = ['Ad soyad', 'E-posta', 'Telefon', 'Rol', 'Çalıştığı yerler', 'İşe giriş', 'Durum', 'Ayrılış tarihi', 'Ayrılış nedeni'];
    const rows = filtered.map((m) => [
      m.user.fullName,
      m.user.email,
      m.user.phone ?? '',
      m.role.name,
      m.units.length ? m.units.map(label).join(', ') : 'Bütün hesap',
      m.hiredOn ? fmtDate(m.hiredOn) : '',
      listState === 'ACTIVE' ? 'Çalışıyor' : listState === 'PASSIVE' ? 'Pasif' : 'Ayrıldı',
      m.leftOn ? fmtDate(m.leftOn) : '',
      m.leaveReason ? DEPARTURE_REASON_LABEL[m.leaveReason] : '',
    ]);
    const text = [header, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
    saveBlob(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }), `kisiler-${TAB_SLUG[tab]}.csv`);
  }

  return (
    <>
      <PageHeader
        title="Kişiler"
        subtitle="Ekibinizi davet edin; her kişinin rolü ve çalıştığı şubeler ne görebileceğini belirler. Kişinin adına dokununca kartı açılır."
        action={
          canManage && (
            <Button variant="contained" startIcon={<PersonAddIcon />} onClick={() => setInviting(true)}>
              Kişi davet et
            </Button>
          )
        }
      />
      {members.data && all.length > 0 && (
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Çalışan" value={String(counts.active)} note={shiftOff > 0 ? `${shiftOff} kişinin mesaisi kapalı` : undefined} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label="Ayrılan" value={String(counts.departed)} note={counts.passive > 0 ? `${counts.passive} kişi pasif` : undefined} />
          </Grid>
          {canManage && (
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bekleyen davet" value={String(pendingInvites)} />
            </Grid>
          )}
          {people.data && can(access, 'PERSONNEL_VIEW') && (
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile
                label="Belge uyarısı olan kişi"
                value={String(docAlerts)}
                note={
                  <Link component={RouterLink} to="/panel/belgeler" underline="hover" color="inherit">
                    Belge takibi
                  </Link>
                }
              />
            </Grid>
          )}
        </Grid>
      )}
      <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        {tabs.map((t) => (
          <Tab key={t.key} value={t.key} label={t.label} />
        ))}
      </Tabs>
      <ErrorAlert error={members.error ?? remove.error} />

      {listState && (
        <>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ md: 'center' }}>
            <TextField
              label="Kişi ara"
              placeholder="Ad, e-posta ya da telefon"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              sx={{ minWidth: { md: 280 }, flex: { md: '0 1 320px' } }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                  endAdornment: q ? (
                    <InputAdornment position="end">
                      <IconButton size="small" aria-label="Aramayı temizle" onClick={() => setQ('')}>
                        <ClearIcon fontSize="small" />
                      </IconButton>
                    </InputAdornment>
                  ) : undefined,
                },
              }}
            />
            <TextField select label="Rol" value={roleId} onChange={(e) => setRoleId(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">Tüm roller</MenuItem>
              {roleOptions.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
            {(branches.data?.length ?? 0) > 1 && (
              <BranchSelect branches={branches.data ?? []} businesses={businesses.data ?? []} value={branchId} onChange={setBranchId} allLabel="Tüm şubeler" />
            )}
            <Box sx={{ flex: 1 }} />
            <Typography variant="body2" color="text.secondary" aria-live="polite">
              {filtering ? `${filtered.length} / ${byState(listState).length} kişi` : `${filtered.length} kişi`}
            </Typography>
            <Button startIcon={<DownloadIcon />} onClick={exportCsv} disabled={filtered.length === 0}>
              CSV indir
            </Button>
          </Stack>
          {members.isPending ? (
            <Loading />
          ) : filtered.length === 0 ? (
            <Card>
              {filtering ? (
                <EmptyState title="Aramanıza uyan kişi yok" text="Süzgeçleri değiştirin ya da temizleyin." action={<Button onClick={clearFilters}>Süzgeçleri temizle</Button>} />
              ) : listState === 'DEPARTED' ? (
                <EmptyState title="Ayrılan kişi yok" text="İşten ayrılan kişiler, ayrılış tarihi ve nedeniyle burada arşivlenir." />
              ) : listState === 'PASSIVE' ? (
                <EmptyState title="Pasif kişi yok" />
              ) : (
                <EmptyState title="Henüz kişi yok" text="Ekibinizi davet ederek başlayın." />
              )}
            </Card>
          ) : (
            <Card>
              <TableContainer>
                <Table size="small" aria-label={listState === 'DEPARTED' ? 'Ayrılanlar' : listState === 'PASSIVE' ? 'Pasif kişiler' : 'Çalışanlar'}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Kişi</TableCell>
                      <TableCell>Rol ve çalıştığı yer</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{listState === 'DEPARTED' ? 'Ayrılış' : 'İşe giriş'}</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Durum</TableCell>
                      <TableCell align="right" aria-label="İşlemler" />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filtered.map((m) => {
                      const self = m.id === access?.membershipId;
                      const editable = canManage && (!self || access?.role.isOwner) && (!m.role.isOwner || access?.role.isOwner);
                      const pay = rateOf.get(m.id);
                      return (
                        <PersonRow
                          key={m.id}
                          member={m}
                          extra={extraOf.get(m.id)}
                          self={self}
                          units={m.units.length ? m.units.map(label).join(', ') : ''}
                          payText={pay ? `${pay.current ? rateText(pay.current) : 'Ücret girilmemiş'}${pay.upcoming ? ` · ${fmtDate(pay.upcoming.effectiveFrom)} gününden yeni ücret` : ''}` : null}
                          onWage={pay ? () => setWage(m) : undefined}
                          onEdit={editable ? () => setEditing(m) : undefined}
                          onRemove={editable && !self ? () => setRemoving(m) : undefined}
                        />
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Card>
          )}
        </>
      )}
      {tab === 'invitations' && canManage && <PendingInvitations invitations={invitations.data} loading={invitations.isPending} roles={roles.data ?? []} label={label} />}
      {tab === 'changes' && canFile && <PendingChanges changes={pendingChanges} loading={changes.isPending} />}

      {inviting && <InviteDialog roles={roles.data ?? []} onClose={() => setInviting(false)} />}
      {wage && <WageDialog membershipId={wage.id} personName={wage.user.fullName} onClose={() => setWage(null)} />}
      {editing && <MemberDialog member={editing} roles={roles.data ?? []} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title="Hesaptan çıkarılsın mı?"
        text={`${removing?.user.fullName} artık bu hesaba giremeyecek ve özlük dosyası silinecek. Kişi işten ayrıldıysa silmek yerine kartından ayrılışını kaydedin; geçmişi arşivde kalır. Kişinin kendi kullanıcı hesabı ve başka hesaplardaki üyelikleri silinmez.`}
        confirmLabel="Çıkar"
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
              <Link component={RouterLink} to={`/panel/kisiler/${m.id}`} underline="hover" color="inherit" sx={{ fontWeight: 600 }}>
                {m.user.fullName}
              </Link>
              {props.self && <Chip size="small" label="Siz" />}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
              {m.user.email}
              {m.user.phone ? ` · ${m.user.phone}` : ''}
            </Typography>
          </Box>
        </Stack>
      </TableCell>
      <TableCell>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {m.role.name}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {props.units || 'Bütün hesap'}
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
              {m.leaveReason ? DEPARTURE_REASON_LABEL[m.leaveReason] : ''}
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
            Girilmemiş
          </Typography>
        )}
      </TableCell>
      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
        <Stack direction="row" spacing={0.75} sx={{ flexWrap: 'wrap', rowGap: 0.5 }}>
          {state === 'PASSIVE' && <StatusBadge status="locked" label="Pasif" />}
          {state === 'DEPARTED' && <StatusBadge status="locked" label="Ayrıldı" />}
          {state === 'ACTIVE' && m.shiftEnabled === false && <StatusBadge status="info" label="Mesai kapalı" />}
          {state === 'ACTIVE' && docIssues > 0 && <StatusBadge status="critical" label={`${docIssues} belge eksik ya da süresi dolmuş`} />}
          {state === 'ACTIVE' && docs && docs.expiring > 0 && <StatusBadge status="behind" label={`${docs.expiring} belgenin süresi yaklaşıyor`} />}
          {extra?.pendingChange && <StatusBadge status="behind" label="Düzeltme onay bekliyor" />}
        </Stack>
      </TableCell>
      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
        {props.onWage && (
          <Tooltip title="Ücret">
            <IconButton onClick={props.onWage} aria-label={`${m.user.fullName} ücreti`}>
              <PaymentsIcon />
            </IconButton>
          </Tooltip>
        )}
        {props.onEdit && (
          <Tooltip title="Rol ve birimleri düzenle">
            <IconButton onClick={props.onEdit} aria-label={`${m.user.fullName} düzenle`}>
              <EditIcon />
            </IconButton>
          </Tooltip>
        )}
        {props.onRemove && (
          <Tooltip title="Hesaptan çıkar">
            <IconButton onClick={props.onRemove} aria-label={`${m.user.fullName} çıkar`}>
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
        <EmptyState title="Onay bekleyen düzeltme yok" text="Çalışanların kendi dosyalarından gönderdiği bilgi düzeltmeleri ve davetle gelen bilgiler burada listelenir." />
      </Card>
    );
  }
  return (
    <Card>
      <TableContainer>
        <Table size="small" aria-label="Onay bekleyen düzeltmeler">
          <TableHead>
            <TableRow>
              <TableCell>Kişi</TableCell>
              <TableCell>Değişen alanlar</TableCell>
              <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Gönderim</TableCell>
              <TableCell align="right" aria-label="İşlemler" />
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
                      Davet kabul edilirken girildi
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{fmtDay(c.updatedAt)}</TableCell>
                <TableCell align="right">
                  <Button component={RouterLink} to={`/panel/kisiler/${c.membershipId}?sekme=ozluk`} size="small">
                    İncele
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
