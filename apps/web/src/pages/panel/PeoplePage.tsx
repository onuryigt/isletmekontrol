import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import PaymentsIcon from '@mui/icons-material/PaymentsOutlined';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1';
import ShareIcon from '@mui/icons-material/Share';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  List,
  ListItem,
  ListItemAvatar,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { Branch, CreatedInvitation, CurrentPayRate, Invitation, Member, MemberOverviewRow, Role, Unit } from '../../api/types';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatusBadge } from '../../components/ui';
import { dsOf } from '../../design/ds';
import { fmtDate } from '../../lib/format';
import { UnitPicker } from '../../components/UnitPicker';
import { can } from '../../lib/permissions';
import { unitLabel, useAccountMutation, useBranches, useBusinesses, useInvitations, useMembers, useMembersOverview, useRoles } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { hoursText, NowBadge } from './personShared';
import { rateText, WageDialog } from './WageDialog';

export type PeopleStateFilter = 'all' | 'working' | 'leave' | 'disabled';

export interface PeopleFilter {
  query: string;
  branchId: string;
  roleId: string;
  state: PeopleStateFilter;
}

/** Kişi listesini arama, şube, rol ve duruma göre süzer (saf mantık). */
export function filterMembers(members: Member[], f: PeopleFilter, overview: Map<string, MemberOverviewRow>, branches: Branch[] = []): Member[] {
  const q = f.query.trim().toLocaleLowerCase('tr');
  const branch = branches.find((b) => b.id === f.branchId);
  return members.filter((m) => {
    if (q) {
      const hay = [m.user.fullName, m.user.email, m.user.phone ?? ''].join(' ').toLocaleLowerCase('tr');
      if (!hay.includes(q)) return false;
    }
    if (f.branchId) {
      const works = m.units.length === 0 || m.units.some((u) => u.branchId === f.branchId || (!!branch && u.businessId === branch.businessId));
      if (!works) return false;
    }
    if (f.roleId && m.role.id !== f.roleId) return false;
    const now = overview.get(m.id)?.now.state;
    if (f.state === 'working' && now !== 'WORKING' && now !== 'ON_BREAK') return false;
    if (f.state === 'leave' && now !== 'ON_LEAVE') return false;
    if (f.state === 'disabled' && m.status !== 'DISABLED') return false;
    return true;
  });
}

/** Satırın ay özeti: "Bu ay 112 sa / 120 sa planlı · 2 geç · 1 gelmedi". */
export function monthLine(r: MemberOverviewRow | undefined): string | null {
  if (!r) return null;
  if (!r.workedMinutes && !r.plannedMinutes) return 'Bu ay kayıt yok';
  const parts = [`Bu ay ${hoursText(r.workedMinutes)}${r.plannedMinutes ? ` / ${hoursText(r.plannedMinutes)} planlı` : ''}`];
  if (r.late) parts.push(`${r.late} geç`);
  if (r.absent) parts.push(`${r.absent} gelmedi`);
  return parts.join(' · ');
}

export function inviteLink(token: string, origin = window.location.origin) {
  return `${origin}/davet#${token}`;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toLocaleUpperCase('tr'))
    .join('');
}

export function PeoplePage() {
  const { data: access } = useAccess();
  const canManage = can(access, 'MEMBER_MANAGE');
  const members = useMembers();
  const invitations = useInvitations(canManage);
  const roles = useRoles(can(access, 'ROLE_VIEW'));
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const [tab, setTab] = useState(0);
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
  const remove = useAccountMutation<string>((api, id) => api.delete(`/members/${id}`), ['members']);
  const navigate = useNavigate();
  const overview = useMembersOverview(undefined, can(access, 'ATTENDANCE_VIEW'));
  const ov = useMemo(() => new Map((overview.data?.people ?? []).map((r) => [r.membershipId, r])), [overview.data]);
  const [filter, setFilter] = useState<PeopleFilter>({ query: '', branchId: '', roleId: '', state: 'all' });
  const all = members.data ?? [];
  const shown = filterMembers(all, filter, ov, branches.data);
  const counts = {
    working: all.filter((m) => ['WORKING', 'ON_BREAK'].includes(ov.get(m.id)?.now.state ?? '')).length,
    leave: all.filter((m) => ov.get(m.id)?.now.state === 'ON_LEAVE').length,
    disabled: all.filter((m) => m.status === 'DISABLED').length,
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

  const label = (u: Unit) => unitLabel(u, businesses.data, branches.data);
  const pendingCount = invitations.data?.length ?? 0;

  return (
    <>
      <PageHeader
        title="Kişiler"
        subtitle="Ekibinizi davet edin; her kişinin rolü ve çalıştığı şubeler ne görebileceğini belirler."
        action={
          canManage && (
            <Button variant="contained" startIcon={<PersonAddIcon />} onClick={() => setInviting(true)}>
              Kişi davet et
            </Button>
          )
        }
      />
      {canManage && (
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
          <Tab label={`Ekip (${members.data?.length ?? 0})`} />
          <Tab label={`Bekleyen davetler (${pendingCount})`} />
        </Tabs>
      )}
      <ErrorAlert error={members.error ?? remove.error} />
      {tab === 0 &&
        (members.isPending ? (
          <Loading />
        ) : (
          <>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mb: 1.5 }}>
              <TextField
                size="small"
                label="Ara"
                placeholder="İsim, e-posta ya da telefon"
                value={filter.query}
                onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
                sx={{ flex: 1 }}
              />
              {(branches.data?.length ?? 0) > 1 && (
                <TextField select size="small" label="Şube" value={filter.branchId} onChange={(e) => setFilter((f) => ({ ...f, branchId: e.target.value }))} sx={{ minWidth: 180 }}>
                  <MenuItem value="">Bütün şubeler</MenuItem>
                  {(branches.data ?? []).map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
              {(roles.data?.length ?? 0) > 0 && (
                <TextField select size="small" label="Rol" value={filter.roleId} onChange={(e) => setFilter((f) => ({ ...f, roleId: e.target.value }))} sx={{ minWidth: 170 }}>
                  <MenuItem value="">Bütün roller</MenuItem>
                  {(roles.data ?? []).map((r) => (
                    <MenuItem key={r.id} value={r.id}>
                      {r.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </Stack>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mb: 2 }}>
              {stateChip('all', `Hepsi ${all.length}`)}
              {overview.data && stateChip('working', `Şu an işte ${counts.working}`)}
              {overview.data && stateChip('leave', `Bugün izinde ${counts.leave}`)}
              {counts.disabled > 0 && stateChip('disabled', `Pasif ${counts.disabled}`)}
            </Stack>
            {shown.length === 0 ? (
              all.length ? (
                <EmptyState title="Bu süzgece uyan kişi yok" text="Aramayı ya da seçimleri değiştirerek tekrar bakabilirsiniz." />
              ) : (
                <EmptyState title="Henüz ekipte kimse yok" text="Kişi davet ederek ekibinizi kurabilirsiniz." />
              )
            ) : (
          <Card>
            <List disablePadding aria-label="Ekip">
              {shown.map((m, i) => {
                const self = m.id === access?.membershipId;
                const editable = canManage && (!self || access?.role.isOwner) && (!m.role.isOwner || access?.role.isOwner);
                const pay = rateOf.get(m.id);
                const row = ov.get(m.id);
                const line = monthLine(row);
                return (
                  <ListItem
                    key={m.id}
                    disablePadding
                    divider={i < shown.length - 1}
                    secondaryAction={
                      (editable || pay) && (
                        <Stack direction="row">
                          {pay && (
                            <Tooltip title="Ücret">
                              <IconButton onClick={() => setWage(m)} aria-label={`${m.user.fullName} ücreti`}>
                                <PaymentsIcon />
                              </IconButton>
                            </Tooltip>
                          )}
                          {editable && (
                            <Tooltip title="Düzenle">
                              <IconButton onClick={() => setEditing(m)} aria-label={`${m.user.fullName} düzenle`}>
                                <EditIcon />
                              </IconButton>
                            </Tooltip>
                          )}
                          {editable && !self && (
                            <Tooltip title="Hesaptan çıkar">
                              <IconButton onClick={() => setRemoving(m)} aria-label={`${m.user.fullName} çıkar`}>
                                <DeleteIcon />
                              </IconButton>
                            </Tooltip>
                          )}
                        </Stack>
                      )
                    }
                  >
                    <ListItemButton
                      onClick={() => navigate(`/panel/kisiler/${m.id}`)}
                      aria-label={`${m.user.fullName} kartını aç`}
                      sx={{ pr: 2 + 6 * ((pay ? 1 : 0) + (editable ? (self ? 1 : 2) : 0)), py: 1.25 }}
                    >
                    <ListItemAvatar>
                      <Avatar sx={(t) => ({ bgcolor: m.status === 'ACTIVE' ? dsOf(t).accentSoft : dsOf(t).surface2, color: m.status === 'ACTIVE' ? dsOf(t).accent : dsOf(t).ink3, fontSize: 14, fontWeight: 600 })}>{initials(m.user.fullName)}</Avatar>
                    </ListItemAvatar>
                    <ListItemText
                      primary={
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ flexWrap: 'wrap' }}>
                          <span>{m.user.fullName}</span>
                          {self && <Chip size="small" label="Siz" />}
                          {m.status === 'DISABLED' && <StatusBadge status="locked" label="Pasif" />}
                          <NowBadge now={row?.now} />
                        </Stack>
                      }
                      secondary={
                        <>
                          {m.user.email}
                          <br />
                          <strong>{m.role.name}</strong>
                          {m.units.length > 0 && ` · ${m.units.map(label).join(', ')}`}
                          {line && (
                            <>
                              <br />
                              {line}
                            </>
                          )}
                          {pay && (
                            <>
                              <br />
                              {pay.current ? rateText(pay.current) : 'Ücret girilmemiş'}
                              {pay.upcoming && ` · ${fmtDate(pay.upcoming.effectiveFrom)} gününden yeni ücret`}
                            </>
                          )}
                        </>
                      }
                      secondaryTypographyProps={{ component: 'div' }}
                    />
                    </ListItemButton>
                  </ListItem>
                );
              })}
            </List>
          </Card>
            )}
          </>
        ))}
      {tab === 1 && canManage && <PendingInvitations invitations={invitations.data} loading={invitations.isPending} roles={roles.data ?? []} label={label} />}

      {inviting && <InviteDialog roles={roles.data ?? []} onClose={() => setInviting(false)} />}
      {wage && <WageDialog membershipId={wage.id} personName={wage.user.fullName} onClose={() => setWage(null)} />}
      {editing && <MemberDialog member={editing} roles={roles.data ?? []} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title="Hesaptan çıkarılsın mı?"
        text={`${removing?.user.fullName} artık bu hesaba giremeyecek. Kişinin kendi kullanıcı hesabı ve başka hesaplardaki üyelikleri silinmez.`}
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

function PendingInvitations({ invitations, loading, roles, label }: { invitations?: Invitation[]; loading: boolean; roles: Role[]; label(u: Unit): string }) {
  const revoke = useAccountMutation<string>((api, id) => api.delete(`/invitations/${id}`), ['invitations']);
  if (loading) return <Loading />;
  if (!invitations?.length) return <EmptyState title="Bekleyen davet yok" />;
  return (
    <Card>
      <ErrorAlert error={revoke.error} />
      <List disablePadding>
        {invitations.map((inv, i) => (
          <ListItem
            key={inv.id}
            divider={i < invitations.length - 1}
            secondaryAction={
              <Button color="error" onClick={() => revoke.mutate(inv.id)} disabled={revoke.isPending}>
                İptal et
              </Button>
            }
            sx={{ pr: 14 }}
          >
            <ListItemText
              primary={inv.email}
              secondary={`${roles.find((r) => r.id === inv.roleId)?.name ?? 'Rol'} · ${inv.units.map(label).join(', ')} · Son gün ${new Date(inv.expiresAt).toLocaleDateString('tr-TR')}`}
            />
          </ListItem>
        ))}
      </List>
    </Card>
  );
}

function InviteDialog({ roles, onClose }: { roles: Role[]; onClose(): void }) {
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const choosable = roles.filter((r) => !r.isOwner);
  const defaultRole = choosable.find((r) => r.templateKey === 'STAFF') ?? choosable[0];
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState(defaultRole?.id ?? '');
  const [units, setUnits] = useState<Unit[]>(() =>
    access?.units.branchIds.length === 1 ? [{ branchId: access.units.branchIds[0] }] : branches.data?.length === 1 ? [{ branchId: branches.data[0].id }] : [],
  );
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [copied, setCopied] = useState(false);
  const invite = useAccountMutation<void, CreatedInvitation>((api) => api.post('/invitations', { email: email.trim(), roleId, units }), ['invitations']);
  const accountScope = access?.permissions.MEMBER_MANAGE === 'ACCOUNT';
  const unitsMissing = !accountScope && units.length === 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    invite.mutate(undefined, { onSuccess: setCreated });
  }

  if (created) {
    const link = inviteLink(created.token);
    const share = typeof navigator !== 'undefined' && 'share' in navigator;
    return (
      <Dialog open onClose={onClose} fullWidth maxWidth="sm">
        <DialogTitle>Davet hazır</DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>
            {created.emailed ? (
              <>
                Davet e-postası <strong>{created.email}</strong> adresine gönderildi. İsterseniz bağlantıyı kendiniz de iletebilirsiniz. Bağlantı 7 gün geçerli ve bir kez
                kullanılabilir.
              </>
            ) : (
              <>
                Bu bağlantıyı <strong>{created.email}</strong> adresinin sahibine gönderin. Bağlantı 7 gün geçerli ve bir kez kullanılabilir.
              </>
            )}
          </Typography>
          <TextField label="Davet bağlantısı" value={link} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
          <Alert severity="info" variant="outlined" sx={{ mt: 2 }}>
            Bağlantı yalnızca şimdi gösterilir. Kaybolursa daveti iptal edip yenisini oluşturun.
          </Alert>
        </DialogContent>
        <DialogActions>
          {share && (
            <Button startIcon={<ShareIcon />} onClick={() => navigator.share({ title: 'Ekibe katılın', url: link }).catch(() => undefined)}>
              Paylaş
            </Button>
          )}
          <Button
            startIcon={<ContentCopyIcon />}
            onClick={() => {
              void navigator.clipboard?.writeText(link).then(() => setCopied(true));
            }}
          >
            {copied ? 'Kopyalandı' : 'Kopyala'}
          </Button>
          <Button variant="contained" onClick={onClose}>
            Tamam
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>Kişi davet et</DialogTitle>
        <DialogContent>
          <ErrorAlert error={invite.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="E-posta" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            <TextField select label="Rol" value={roleId} onChange={(e) => setRoleId(e.target.value)} helperText={choosable.find((r) => r.id === roleId)?.description ?? undefined}>
              {choosable.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
            <UnitPicker
              value={units}
              onChange={setUnits}
              businesses={businesses.data ?? []}
              branches={branches.data ?? []}
              helperText={unitsMissing ? 'En az bir işletme veya şube seçin.' : 'Kişi yalnızca seçtiğiniz yerlerin bilgilerini görür.'}
              error={unitsMissing && invite.isError}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={invite.isPending || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !roleId || unitsMissing}>
            Davet oluştur
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

export function MemberDialog({ member, roles, onClose }: { member: Member; roles: Role[]; onClose(): void }) {
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const [roleId, setRoleId] = useState(member.role.id);
  const [units, setUnits] = useState<Unit[]>(member.units);
  const [active, setActive] = useState(member.status === 'ACTIVE');
  const choosable = roles.filter((r) => !r.isOwner || access?.role.isOwner);
  const save = useAccountMutation<void>(
    (api) =>
      api.patch(`/members/${member.id}`, {
        roleId: roleId !== member.role.id ? roleId : undefined,
        units: units.map((u) => (u.branchId ? { branchId: u.branchId } : { businessId: u.businessId })),
        status: active ? 'ACTIVE' : 'DISABLED',
      }),
    ['members'],
  );

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{member.user.fullName}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={save.error} />
        <Box sx={{ pt: 1 }}>
          <Stack spacing={2}>
            <TextField select label="Rol" value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={choosable.length === 0}>
              {(choosable.some((r) => r.id === member.role.id) ? choosable : [...choosable, { ...member.role, description: null, templateKey: null, permissions: [] }]).map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
            <UnitPicker value={units} onChange={setUnits} businesses={businesses.data ?? []} branches={branches.data ?? []} />
            <FormControlLabel
              control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />}
              label={active ? 'Etkin: hesaba girebilir' : 'Pasif: hesaba giremez'}
            />
          </Stack>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
