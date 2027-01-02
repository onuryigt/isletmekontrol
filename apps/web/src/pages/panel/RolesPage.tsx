import AddIcon from '@mui/icons-material/Add';
import LockIcon from '@mui/icons-material/LockOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  LinearProgress,
  Link,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { Fragment, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { MyAccess, PermissionDef, Role, Scope } from '../../api/types';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can, SCOPE_LABEL, SCOPE_ORDER } from '../../lib/permissions';
import { useAccountMutation, useMembers, usePermissionCatalog, useRoles } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { overrideCountByMember, useAccountOverrides } from '../../lib/phase54';
import type { AccountOverride } from '../../api/phase54';
import { POS_PIN_STATUS_INVALIDATE } from '../../lib/posD1b';
import { posRolePresets } from '../pos/rolePresets';
import { copyPermissions, groupKeyOf, groupState, matchesPermission, membersOfRole, permissionMatrix, SCOPE_SHORT, sensitiveOf, subgroupsOf, toggleGroup } from './roleInsights';
import { retryIfBusy } from '../../lib/pinBusy';
import { RoleTwoFactorSection } from './RoleTwoFactorSection';
import { t, currentLocale, plainText } from '../../i18n';

/** Bir izin için seçilebilecek kapsamlar: katalogun izin verdikleri ve (sahip değilse) kişinin kendi kapsamından geniş olmayanlar. */
export function scopeOptions(def: PermissionDef, access: Pick<MyAccess, 'permissions' | 'role'> | undefined): Scope[] {
  const allowed = SCOPE_ORDER.filter((s) => def.scopes.includes(s));
  if (!access || access.role.isOwner) return allowed;
  const mine = access.permissions[def.key];
  if (!mine) return [];
  const myRank = SCOPE_ORDER.indexOf(mine);
  return allowed.filter((s) => SCOPE_ORDER.indexOf(s) >= myRank);
}

/**
 * Rolün izinleri kişininkinden geniş mi? Sunucu böyle bir rolü değiştirtmez
 * (403 ROLE_WIDER_RIGHTS). Kapalı modülün izinleri kişinin listesinde hiç
 * yoktur: kapalı modül varken eksik izin kanıt sayılmaz, kararı sunucu verir.
 */
export function roleIsWider(role: Pick<Role, 'permissions'>, access: Pick<MyAccess, 'permissions' | 'role' | 'modules'>): boolean {
  if (access.role.isOwner) return false;
  const someClosed = Object.values(access.modules ?? {}).some((on) => !on);
  return role.permissions.some((p) => {
    const mine = access.permissions[p.permission];
    return mine ? SCOPE_ORDER.indexOf(mine) > SCOPE_ORDER.indexOf(p.scope) : !someClosed;
  });
}

function groupCatalog(catalog: PermissionDef[]) {
  const groups = new Map<string, PermissionDef[]>();
  for (const def of catalog) {
    const key = groupKeyOf(def);
    const list = groups.get(key) ?? [];
    list.push(def);
    groups.set(key, list);
  }
  return [...groups.entries()];
}

export function RolesPage() {
  const query = useAccess();
  if (query.isPending) return <Loading />;
  if (query.isError) return <ErrorAlert error={query.error} />;
  if (!can(query.data, 'ROLE_VIEW')) return <Alert severity="warning">{t('Bu işlem için yetkiniz yok.')}</Alert>;
  return <RoleList access={query.data} />;
}

function RoleList({ access }: { access: MyAccess }) {
  const canManage = can(access, 'ROLE_MANAGE');
  const roles = useRoles();
  const catalog = usePermissionCatalog();
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [viewing, setViewing] = useState<Role | null>(null);
  const [copyFrom, setCopyFrom] = useState<Role | null>(null);
  const [view, setView] = useState<'cards' | 'matrix'>('cards');
  const members = useMembers(can(access, 'MEMBER_VIEW'));
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<Role | null>(null);
  const remove = useAccountMutation<string>((api, id) => api.delete(`/roles/${id}`), ['roles']);
  const labelOf = useMemo(() => new Map((catalog.data ?? []).map((d) => [d.key, d.label])), [catalog.data]);
  const overrides = useAccountOverrides(can(access, 'ROLE_VIEW'));
  const overrideCounts = useMemo(() => overrideCountByMember(overrides.data), [overrides.data]);

  if (roles.isError || catalog.isError) {
    return (
      <>
        <PageHeader title={t('Roller ve izinler')} />
        <ErrorAlert error={roles.error ?? catalog.error} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t('Roller ve izinler')}
        subtitle={t('Rol, kişinin neleri yapabileceğini; kapsam ise bunu hangi işletme ve şubelerde yapabileceğini belirler.')}
        action={
          canManage && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} disabled={!catalog.data}>
              {t('Yeni rol')}
            </Button>
          )
        }
      />
      <ErrorAlert error={remove.error} />
      {roles.isSuccess && catalog.isSuccess && roles.data.length > 1 && (
        <Tabs value={view} onChange={(_, v: 'cards' | 'matrix') => setView(v)} aria-label={t('Görünüm|liste')} sx={{ mb: 2 }}>
          <Tab value="cards" label={t('Roller')} />
          <Tab value="matrix" label={t('Karşılaştır')} />
        </Tabs>
      )}
      {roles.isPending ? (
        <Loading />
      ) : view === 'matrix' && catalog.data ? (
        <RoleMatrix roles={roles.data} catalog={catalog.data} overrides={overrides.data} onOpen={(id) => navigate(`/panel/kisiler/${id}`)} />
      ) : (
        <Grid container spacing={2}>
          {roles.data.map((role) => {
            const own = role.id === access?.role.id;
            const wider = !own && !role.isOwner && (role.canEdit === undefined ? roleIsWider(role, access) : !role.canEdit);
            const editable = canManage && !role.isOwner && !wider && (!own || access?.role.isOwner);
            const lockNote = !canManage || role.isOwner || editable ? null : own ? t('Kendi rolünüzü değiştiremezsiniz.') : t('Bu rolün izinleri sizinkinden geniş; daha yetkili bir yönetici değiştirebilir.');
            const count = role._count?.memberships ?? 0;
            return (
              <Grid key={role.id} size={{ xs: 12, sm: 6, lg: 4 }}>
                <Card sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                  <CardContent sx={{ flexGrow: 1 }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                      <Typography variant="h6" component="h2">
                        {role.name}
                      </Typography>
                      {(role.isOwner || lockNote) && <LockIcon fontSize="small" color="action" titleAccess={t('Değiştirilemez')} />}
                    </Stack>
                    {role.description && (
                      <Typography color="text.secondary" variant="body2" sx={{ mb: 1.5 }}>
                        {role.description}
                      </Typography>
                    )}
                    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
                      <Chip size="small" label={t('{count} kişi', { count })} />
                      <Chip size="small" variant="outlined" label={role.isOwner ? t('Bütün izinler') : catalog.data ? t('{acik}/{toplam} izin', { acik: role.permissions.length, toplam: catalog.data.length }) : t('{acik} izin', { acik: role.permissions.length })} />
                    </Stack>
                    {!role.isOwner && role.permissions.length > 0 && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                        {role.permissions
                          .slice(0, 4)
                          .map((p) => labelOf.get(p.permission) ?? p.permission)
                          .join(', ')}
                        {role.permissions.length > 4 && t(' ve {n} izin daha', { n: role.permissions.length - 4 })}
                      </Typography>
                    )}
                    {sensitiveOf(role).length > 0 && (
                      <Typography variant="body2" color="warning.main" sx={{ mt: 1 }}>
                        {t('Dikkat: {izinler}.', { izinler: sensitiveOf(role).map((x) => t(x)).join(', ') })}
                      </Typography>
                    )}
                    {lockNote && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                        {lockNote}
                      </Typography>
                    )}
                    {members.data && count > 0 && (
                      <RolePeople people={membersOfRole(members.data, role.id)} onOpen={(id) => navigate(`/panel/kisiler/${id}`)} roleName={role.name} overrideCounts={overrideCounts} />
                    )}
                  </CardContent>
                  {!role.isOwner && (
                    <CardActions>
                      {editable && (
                        <Button onClick={() => setEditing(role)} disabled={!catalog.data}>
                          {t('Düzenle')}
                        </Button>
                      )}
                      {!editable && (
                        <Button onClick={() => setViewing(role)} disabled={!catalog.data} aria-label={t('{name} rolünün izinlerini gör', { name: role.name })}>
                          {t('İzinleri gör')}
                        </Button>
                      )}
                      {canManage && (
                        <Button onClick={() => setCopyFrom(role)} disabled={!catalog.data} aria-label={t('{name} rolünü kopyala', { name: role.name })}>
                          {t('Kopyala')}
                        </Button>
                      )}
                      {editable && count === 0 && (
                        <Button color="error" onClick={() => setDeleting(role)}>
                          {t('Sil')}
                        </Button>
                      )}
                    </CardActions>
                  )}
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      {editing && catalog.data && (
        <RoleDialog role={editing === 'new' ? null : editing} catalog={catalog.data} roles={roles.data ?? []} onClose={() => setEditing(null)} />
      )}
      {viewing && catalog.data && <RolePermissions role={viewing} catalog={catalog.data} onClose={() => setViewing(null)} />}
      {copyFrom && catalog.data && <RoleDialog role={null} catalog={catalog.data} roles={roles.data ?? []} startFrom={copyFrom} onClose={() => setCopyFrom(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title={t('Rol silinsin mi?')}
        text={t('"{name}" rolü silinecek. Bu rolde kimse olmadığı için kimse etkilenmez.', { name: deleting?.name ?? '' })}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
        onConfirm={() => remove.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
      {access?.role.isOwner && (
        <Box sx={{ mt: 3 }}>
          <RoleTwoFactorSection />
        </Box>
      )}
    </>
  );
}

/** Değiştirilemeyen rolün açık izinleri, yalnız okunur. */
function RolePermissions({ role, catalog, onClose }: { role: Role; catalog: PermissionDef[]; onClose(): void }) {
  const scopes = new Map(role.permissions.map((p) => [p.permission, p.scope]));
  const groups = groupCatalog(catalog.filter((d) => scopes.has(d.key)));
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" scroll="paper">
      <DialogTitle>{t('{name} rolünün izinleri', { name: role.name })}</DialogTitle>
      <DialogContent dividers>
        {groups.length === 0 && <Typography color="text.secondary">{t('Bu rolde açık izin yok.')}</Typography>}
        <Stack spacing={2}>
          {groups.map(([key, defs]) => (
            <Box key={key} component="section" aria-label={t('{group} izinleri', { group: defs[0].group })}>
              <Typography variant="subtitle2" component="h3" sx={{ mb: 0.5, pb: 0.5, borderBottom: 1, borderColor: 'divider' }}>
                {defs[0].group}
              </Typography>
              <Stack component="ul" spacing={0.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
                {defs.map((d) => (
                  <Stack key={d.key} component="li" direction="row" spacing={2} justifyContent="space-between">
                    <Typography variant="body2" sx={{ minWidth: 0 }}>
                      {d.label}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'end' }}>
                      {t(SCOPE_LABEL[scopes.get(d.key)!])}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function initialMoves(catalog: PermissionDef[], access?: MyAccess): Record<string, Scope> {
  if (!access) return {};
  const keys = ['POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MERGE_AREAS', 'POS_MOVE_LINES'];
  return Object.fromEntries(catalog.filter((d) => keys.includes(d.key) && scopeOptions(d, access).includes('BRANCH')).map((d) => [d.key, 'BRANCH']));
}

export function RoleDialog({
  role,
  catalog,
  roles = [],
  startFrom,
  onClose,
}: {
  role: Role | null;
  catalog: PermissionDef[];
  /** Yeni rolde "Şu rolden başla" seçeneği için. */
  roles?: Role[];
  startFrom?: Role;
  onClose(): void;
}) {
  const { data: access } = useAccess();
  const copyOf = (source: Role) => copyPermissions(source, catalog, (def) => scopeOptions(def, access));
  const [name, setName] = useState(role?.name ?? (startFrom ? plainText(t('{ad} (kopya)', { ad: startFrom.name })) : ''));
  const [description, setDescription] = useState(role?.description ?? startFrom?.description ?? '');
  const [perms, setPerms] = useState<Record<string, Scope | ''>>(() =>
    startFrom ? copyOf(startFrom).perms : !role ? initialMoves(catalog, access) : Object.fromEntries((role?.permissions ?? []).map((p) => [p.permission, p.scope])),
  );
  const [base, setBase] = useState(startFrom?.id ?? (!role && Object.keys(initialMoves(catalog, access)).length ? 'moves' : ''));
  const [copyNote, setCopyNote] = useState<string | null>(() => (startFrom ? copyNoteOf(copyOf(startFrom)) : null));
  const bases = roles.filter((r) => !r.isOwner);
  if (!role && catalog.some(d => d.key === 'POS_SELL')) {
    bases.push(...posRolePresets.filter(p => !roles.some(r => r.name === p.name || r.name === t(p.name))).map(p => ({ ...p, name: t(p.name) })));
  }
  function startWith(id: string) {
    setBase(id);
    if (id === 'moves') {
      setPerms(initialMoves(catalog, access));
      setCopyNote(null);
      return;
    }
    const source = bases.find((r) => r.id === id);
    if (!source) {
      setPerms({});
      setCopyNote(null);
      return;
    }
    if (posRolePresets.some(p => p.id === source.id)) setName(source.name);
    const c = copyOf(source);
    setPerms(c.perms);
    setCopyNote(copyNoteOf(c));
  }
  const payload = () => ({
    name: name.trim(),
    description: description.trim() || undefined,
    permissions: Object.entries(perms)
      .filter(([, scope]) => scope)
      .map(([permission, scope]) => ({ permission, scope })),
  });
  const save = useAccountMutation<void, { pinRemoved?: number } | undefined>(
    (api) => (role ? api.patch(`/roles/${role.id}`, payload()) : api.post('/roles', payload())),
    ['roles', 'access', ...POS_PIN_STATUS_INVALIDATE],
  );
  const submit = () => save.mutate(undefined, { onSuccess: (r) => !r?.pinRemoved && onClose() });
  const chosen = catalog.filter((d) => perms[d.key]).length;
  const nameOk = name.trim().length >= 2;
  const [query, setQuery] = useState('');
  const optionsOf = (def: PermissionDef) => scopeOptions(def, access);
  const visibleGroups = groupCatalog(catalog)
    .map(([group, defs]) => [group, defs.filter((d) => matchesPermission(d, query))] as const)
    .filter(([, defs]) => defs.length > 0);
  const percent = catalog.length ? Math.round((chosen * 100) / catalog.length) : 0;

  // İzin artınca başkasının verdiği PIN'ler kalkar. Pencerede söylenir: uzun rol listesinde sayfanın başı görünmez.
  if (save.data?.pinRemoved) {
    return (
      <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
        <DialogTitle>{name.trim()}</DialogTitle>
        <DialogContent>
          <Alert severity="info">
            {t("Satış ekranı PIN'i kaldırılan kişi sayısı: {n}. Bu kişiler yeni PIN'lerini Hesabım sayfasından kendileri belirlemeli.", { n: save.data.pinRemoved })}
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onClose} sx={{ minHeight: 48 }} disabled={save.isPending}>
            {t('Tamam')}
          </Button>
        </DialogActions>
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle>{role ? t('{name} rolünü düzenle', { name: role.name }) : t('Yeni rol')}</DialogTitle>
      <Box sx={{ px: 3, pb: 1.5 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.5 }}>
          <Typography variant="body2" color="text.secondary" aria-live="polite" data-testid="role-perm-counter">
            {t('{chosen}/{toplam} izin açık', { chosen, toplam: catalog.length })}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            %{percent}
          </Typography>
        </Stack>
        <LinearProgress variant="determinate" value={percent} aria-label={t('Açık izin oranı: {chosen}/{length}', { chosen, length: catalog.length })} />
        {/* Uzun listede aşağıdayken de görünsün. */}
        {save.error && (
          <Box sx={{ mt: 1.5 }}>
            <ErrorAlert error={save.error} onRetry={retryIfBusy(save.error, submit)} />
          </Box>
        )}
      </Box>
      <DialogContent dividers>
        <Stack spacing={2}>
          {!role && (bases.length > 0 || Object.keys(initialMoves(catalog, access)).length > 0) && (
            <TextField select label={t('Şu rolden başla')} value={base} onChange={(e) => startWith(e.target.value)} helperText={t('İzinleri bir rolden kopyalayıp değiştirin.')}>
              <MenuItem value="">{t('Boş başla')}</MenuItem>
              {!!Object.keys(initialMoves(catalog, access)).length && <MenuItem value="moves">{t('Şubede taşıma ve birleştirme')}</MenuItem>}
              {bases.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          {copyNote && (
            <Typography variant="body2" color="warning.main">
              {copyNote}
            </Typography>
          )}
          <TextField label={t('Rol adı')} value={name} onChange={(e) => setName(e.target.value)} autoFocus={!role} error={save.isError && !nameOk} />
          <TextField label={t('Açıklama (isteğe bağlı)')} value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} />
          <Typography variant="body2" color="text.secondary">
            {t('Her izin için kapsam seçin. "Yok" seçili izinler bu role verilmez. Kendi sahip olmadığınız bir izni veya kapsamı başkasına veremezsiniz. Grup başındaki kutu, gruptaki bütün izinleri verebileceğiniz en geniş kapsamla açar ya da hepsini kapatır.')}
          </Typography>
          <TextField
            size="small"
            label={t('İzin ara')}
            placeholder={t('Ör. indirim, vardiya, stok')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          {visibleGroups.length === 0 && (
            <Typography variant="body2" color="text.secondary" role="status">
              {t('Aramaya uyan izin yok.')}
            </Typography>
          )}
          {visibleGroups.map(([key, defs]) => {
            const group = defs[0].group;
            const st = groupState(defs, perms, optionsOf);
            return (
            <Box key={key} component="section" aria-label={t('{group} izinleri', { group })}>
              <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1, borderBottom: 1, borderColor: 'divider' }}>
                <Typography variant="subtitle2" component="h3">
                  {group}{' '}
                  <Typography component="span" variant="caption" color="text.secondary">
                    {st.on}/{st.total}
                  </Typography>
                </Typography>
                <FormControlLabel
                  labelPlacement="start"
                  label={<Typography variant="body2">{t('Tümünü seç')}</Typography>}
                  disabled={st.editable === 0}
                  control={
                    <Checkbox
                      size="small"
                      checked={st.all}
                      indeterminate={!st.all && st.some}
                      onChange={(e) => setPerms((p) => toggleGroup(defs, p, optionsOf, e.target.checked))}
                      slotProps={{ input: { 'aria-label': t('{group}: tümünü seç', { group }) } }}
                    />
                  }
                />
              </Stack>
              {subgroupsOf(key, defs).map((sub) => (
              <Box key={sub.title ?? 'all'} component={sub.title ? 'section' : 'div'} aria-label={sub.title ? `${group}: ${t(sub.title)}` : undefined} sx={sub.title ? { mb: 1.5 } : undefined}>
              {sub.title && (
                <Typography variant="overline" component="h4" color="text.secondary" sx={{ display: 'block', lineHeight: 2 }}>
                  {t(sub.title)}
                </Typography>
              )}
              <Stack spacing={{ xs: 2, sm: 1 }}>
                {sub.defs.map((def) => {
                  const options = scopeOptions(def, access);
                  const value = perms[def.key] ?? '';
                  const locked = options.length === 0 && !value;
                  return (
                    <Stack key={def.key} direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0.5, sm: 2 }} alignItems={{ sm: 'center' }} justifyContent="space-between">
                      <Typography sx={{ flex: { sm: 1 }, minWidth: 0 }}>{def.label}</Typography>
                      <TextField
                        select
                        size="small"
                        value={value}
                        onChange={(e) => setPerms((p) => ({ ...p, [def.key]: e.target.value as Scope | '' }))}
                        disabled={locked}
                        sx={{ width: { xs: '100%', sm: 240 }, flexShrink: 0 }}
                        slotProps={{ htmlInput: { 'aria-label': def.label } }}
                      >
                        <MenuItem value="">{t('Yok')}</MenuItem>
                        {(value && !options.includes(value) ? [...options, value] : options).map((s) => (
                          <MenuItem key={s} value={s}>
                            {t(SCOPE_LABEL[s])}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Stack>
                  );
                })}
              </Stack>
              </Box>
              ))}
            </Box>
            );
          })}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || !nameOk} onClick={submit}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function copyNoteOf(c: { dropped: number; narrowed: number }): string | null {
  const parts: string[] = [];
  if (c.narrowed) parts.push(t('{narrowed} izin sizin kapsamınıza daraltıldı', { narrowed: c.narrowed }));
  if (c.dropped) parts.push(t('{dropped} izin sizde olmadığı için alınmadı', { dropped: c.dropped }));
  return parts.length ? `${parts.join('; ')}.` : null;
}

/** Roldeki kişiler: ilk dördü bağlantılı, kalanı sayı. */
function RolePeople({
  people,
  onOpen,
  roleName,
  overrideCounts,
}: {
  people: { id: string; name: string }[];
  onOpen(id: string): void;
  roleName: string;
  overrideCounts?: Map<string, number>;
}) {
  if (!people.length) return null;
  const shown = people.slice(0, 4);
  const withOverrides = people.filter((p) => (overrideCounts?.get(p.id) ?? 0) > 0).length;
  return (
    <Box component="p" aria-label={t('{roleName} rolündeki kişiler', { roleName })} sx={{ m: 0, mt: 1, fontSize: 14 }}>
      {shown.map((p, i) => (
        <Fragment key={p.id}>
          {i > 0 && ', '}
          <Link component="button" type="button" onClick={() => onOpen(p.id)} sx={{ verticalAlign: 'baseline' }}>
            {p.name}
          </Link>
          {(overrideCounts?.get(p.id) ?? 0) > 0 && ` (${t('istisna|rol')})`}
        </Fragment>
      ))}
      {people.length > shown.length && t(' ve {kalan} kişi daha', { kalan: people.length - shown.length })}
      {withOverrides > 0 && t('. {withOverrides} kişinin kişiye özel izin istisnası var.', { withOverrides })}
    </Box>
  );
}

/** İzin × rol karşılaştırma tablosu; istenirse yalnız rollere göre değişen izinler. */
function RoleMatrix({
  roles,
  catalog,
  overrides,
  onOpen,
}: {
  roles: Role[];
  catalog: PermissionDef[];
  overrides?: AccountOverride[];
  onOpen(membershipId: string): void;
}) {
  const [onlyDiff, setOnlyDiff] = useState(false);
  const active = (overrides ?? []).filter((o) => !o.expired);
  /** İzin anahtarı → o izinde istisnası olan kişiler. */
  const byPermission = new Map<string, AccountOverride[]>();
  for (const o of active) byPermission.set(o.permission, [...(byPermission.get(o.permission) ?? []), o]);
  const rows = permissionMatrix(roles, catalog).filter((r) => !onlyDiff || r.differs);
  const groups = [...new Map(rows.map((r) => [r.groupKey, r.group]))];
  return (
    <>
      <FormControlLabel control={<Switch checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />} label={t('Yalnız rollere göre değişenler')} sx={{ mb: 1 }} />
      <TableContainer component={Card}>
        <Table size="small" aria-label={t('İzin karşılaştırması')}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ minWidth: 160 }}>{t('İzin|yetki')}</TableCell>
              {roles.map((r) => (
                <TableCell key={r.id} align="center">
                  {r.name}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {groups.map(([key, group]) => (
              <Fragment key={key}>
                <TableRow>
                  <TableCell colSpan={roles.length + 1} sx={{ fontWeight: 600, bgcolor: 'action.hover' }}>
                    {group}
                  </TableCell>
                </TableRow>
                {rows
                  .filter((r) => r.groupKey === key)
                  .map((r) => (
                    <TableRow key={r.key}>
                      <TableCell>
                        {r.label}
                        {byPermission.has(r.key) && (
                          <Typography component="span" variant="caption" color="warning.main" sx={{ ml: 1 }}>
                            {t('{n} kişide istisna', { n: byPermission.get(r.key)!.length })}
                          </Typography>
                        )}
                      </TableCell>
                      {r.cells.map((c, i) => (
                        <TableCell key={roles[i].id} align="center" sx={{ color: c ? 'text.primary' : 'text.disabled' }}>
                          {c ? t(SCOPE_SHORT[c]) : '—'}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t('Hesap: bütün hesap · İşletme: bağlı işletmeleri · Şube: bağlı şubeleri · Kendisi: yalnız kendi kaydı.')}
      </Typography>
      {active.length > 0 && (
        <Card variant="outlined" sx={{ mt: 2 }}>
          <CardContent>
            <Typography variant="subtitle1" component="h2" sx={{ mb: 1 }}>
              {t('Kişiye özel istisnalar')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t('Bu kişilerin izinleri rollerinden farklıdır; tablo yalnız rolleri gösterir.')}
            </Typography>
            <Box component="ul" aria-label={t('İstisnası olan kişiler')} sx={{ m: 0, pl: 2.5 }}>
              {active.map((o) => (
                <li key={o.id}>
                  <Link component="button" type="button" onClick={() => onOpen(o.membershipId)} sx={{ verticalAlign: 'baseline' }}>
                    {o.fullName}
                  </Link>
                  {' '}{o.effect === 'GRANT' ? t('({rol}): {izin} verildi', { rol: roles.find((r) => r.id === o.roleId)?.name ?? t('rol'), izin: o.label }) : t('({rol}): {izin} kaldırıldı', { rol: roles.find((r) => r.id === o.roleId)?.name ?? t('rol'), izin: o.label })}
                  {o.expiresAt && `, ${t('{tarih} tarihine kadar', { tarih: new Date(o.expiresAt).toLocaleDateString(currentLocale()) })}`}
                </li>
              ))}
            </Box>
          </CardContent>
        </Card>
      )}
    </>
  );
}
