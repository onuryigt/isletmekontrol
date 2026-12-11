import AddIcon from '@mui/icons-material/Add';
import LockIcon from '@mui/icons-material/LockOutlined';
import {
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';

import type { MyAccess, PermissionDef, Role, Scope } from '../../api/types';
import { ConfirmDialog, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can, SCOPE_LABEL, SCOPE_ORDER } from '../../lib/permissions';
import { useAccountMutation, usePermissionCatalog, useRoles } from '../../lib/queries';
import { useAccess } from '../../lib/session';

/** Bir izin için seçilebilecek kapsamlar: katalogun izin verdikleri ve (sahip değilse) kişinin kendi kapsamından geniş olmayanlar. */
export function scopeOptions(def: PermissionDef, access: Pick<MyAccess, 'permissions' | 'role'> | undefined): Scope[] {
  const allowed = SCOPE_ORDER.filter((s) => def.scopes.includes(s));
  if (!access || access.role.isOwner) return allowed;
  const mine = access.permissions[def.key];
  if (!mine) return [];
  const myRank = SCOPE_ORDER.indexOf(mine);
  return allowed.filter((s) => SCOPE_ORDER.indexOf(s) >= myRank);
}

function groupCatalog(catalog: PermissionDef[]) {
  const groups = new Map<string, PermissionDef[]>();
  for (const def of catalog) {
    const list = groups.get(def.group) ?? [];
    list.push(def);
    groups.set(def.group, list);
  }
  return [...groups.entries()];
}

export function RolesPage() {
  const { data: access } = useAccess();
  const canManage = can(access, 'ROLE_MANAGE');
  const roles = useRoles();
  const catalog = usePermissionCatalog();
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);
  const remove = useAccountMutation<string>((api, id) => api.delete(`/roles/${id}`), ['roles']);
  const labelOf = useMemo(() => new Map((catalog.data ?? []).map((d) => [d.key, d.label])), [catalog.data]);

  return (
    <>
      <PageHeader
        title="Roller ve izinler"
        subtitle="Rol, kişinin neleri yapabileceğini; kapsam ise bunu hangi işletme ve şubelerde yapabileceğini belirler."
        action={
          canManage && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')} disabled={!catalog.data}>
              Yeni rol
            </Button>
          )
        }
      />
      <ErrorAlert error={roles.error ?? catalog.error ?? remove.error} />
      {roles.isPending ? (
        <Loading />
      ) : (
        <Grid container spacing={2}>
          {roles.data!.map((role) => {
            const own = role.id === access?.role.id;
            const editable = canManage && !role.isOwner && (!own || access?.role.isOwner);
            const count = role._count?.memberships ?? 0;
            return (
              <Grid key={role.id} size={{ xs: 12, sm: 6, lg: 4 }}>
                <Card sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                  <CardContent sx={{ flexGrow: 1 }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                      <Typography variant="h6" component="h2">
                        {role.name}
                      </Typography>
                      {role.isOwner && <LockIcon fontSize="small" color="action" titleAccess="Değiştirilemez" />}
                    </Stack>
                    {role.description && (
                      <Typography color="text.secondary" variant="body2" sx={{ mb: 1.5 }}>
                        {role.description}
                      </Typography>
                    )}
                    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
                      <Chip size="small" label={`${count} kişi`} />
                      <Chip size="small" variant="outlined" label={role.isOwner ? 'Bütün izinler' : `${role.permissions.length} izin`} />
                    </Stack>
                    {!role.isOwner && role.permissions.length > 0 && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                        {role.permissions
                          .slice(0, 4)
                          .map((p) => labelOf.get(p.permission) ?? p.permission)
                          .join(', ')}
                        {role.permissions.length > 4 && ` ve ${role.permissions.length - 4} izin daha`}
                      </Typography>
                    )}
                  </CardContent>
                  {editable && (
                    <CardActions>
                      <Button onClick={() => setEditing(role)} disabled={!catalog.data}>
                        Düzenle
                      </Button>
                      {count === 0 && (
                        <Button color="error" onClick={() => setDeleting(role)}>
                          Sil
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
      {editing && catalog.data && <RoleDialog role={editing === 'new' ? null : editing} catalog={catalog.data} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Rol silinsin mi?"
        text={`"${deleting?.name}" rolü silinecek. Bu rolde kimse olmadığı için kimse etkilenmez.`}
        confirmLabel="Sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => {
          setDeleting(null);
          remove.reset();
        }}
        onConfirm={() => remove.mutate(deleting!.id, { onSuccess: () => setDeleting(null) })}
      />
    </>
  );
}

export function RoleDialog({ role, catalog, onClose }: { role: Role | null; catalog: PermissionDef[]; onClose(): void }) {
  const { data: access } = useAccess();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [perms, setPerms] = useState<Record<string, Scope | ''>>(() => Object.fromEntries((role?.permissions ?? []).map((p) => [p.permission, p.scope])));
  const payload = () => ({
    name: name.trim(),
    description: description.trim() || undefined,
    permissions: Object.entries(perms)
      .filter(([, scope]) => scope)
      .map(([permission, scope]) => ({ permission, scope })),
  });
  const save = useAccountMutation<void>((api) => (role ? api.patch(`/roles/${role.id}`, payload()) : api.post('/roles', payload())), ['roles', 'access']);
  const chosen = Object.values(perms).filter(Boolean).length;
  const nameOk = name.trim().length >= 2;

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle>{role ? `${role.name} rolünü düzenle` : 'Yeni rol'}</DialogTitle>
      <DialogContent dividers>
        <ErrorAlert error={save.error} />
        <Stack spacing={2}>
          <TextField label="Rol adı" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!role} error={save.isError && !nameOk} />
          <TextField label="Açıklama (isteğe bağlı)" value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} />
          <Typography variant="body2" color="text.secondary">
            Her izin için kapsam seçin. "Yok" seçili izinler bu role verilmez. Kendi sahip olmadığınız bir izni veya kapsamı başkasına veremezsiniz.
          </Typography>
          {groupCatalog(catalog).map(([group, defs]) => (
            <Box key={group}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {group}
              </Typography>
              <Stack spacing={1}>
                {defs.map((def) => {
                  const options = scopeOptions(def, access);
                  const value = perms[def.key] ?? '';
                  const locked = options.length === 0 && !value;
                  return (
                    <Stack key={def.key} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
                      <Typography sx={{ flex: 1 }}>{def.label}</Typography>
                      <TextField
                        select
                        size="small"
                        value={value}
                        onChange={(e) => setPerms((p) => ({ ...p, [def.key]: e.target.value as Scope | '' }))}
                        disabled={locked}
                        sx={{ minWidth: 220 }}
                        slotProps={{ htmlInput: { 'aria-label': def.label } }}
                      >
                        <MenuItem value="">Yok</MenuItem>
                        {(value && !options.includes(value) ? [...options, value] : options).map((s) => (
                          <MenuItem key={s} value={s}>
                            {SCOPE_LABEL[s]}
                          </MenuItem>
                        ))}
                      </TextField>
                    </Stack>
                  );
                })}
              </Stack>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Typography variant="body2" color="text.secondary" sx={{ mr: 'auto', pl: 2 }}>
          {chosen} izin seçili
        </Typography>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={save.isPending || !nameOk} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}
