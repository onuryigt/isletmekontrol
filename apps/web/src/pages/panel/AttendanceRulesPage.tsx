import AddIcon from '@mui/icons-material/Add';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import RestoreIcon from '@mui/icons-material/RestoreOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import type { AttendancePolicy, BreakAllowanceRow, BreakRule } from '../../api/phase41';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { SectionCard, StatTile } from '../../components/ui';
import { minutesLabel, useAttendancePolicy, useBreakAllowances, useBreakRules } from '../../lib/phase41';
import { can } from '../../lib/permissions';
import { useAccountMutation, useBusinesses, useMembers, useRoles } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { DepartmentsSection } from './DepartmentsSection';
import { t, t as translate } from '../../i18n';

const num = (v: string) => (v.trim() === '' ? null : Number(v));
const isInt = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max;
const hoursOf = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100).replace('.', ',');
const toMinutes = (hours: string) => Math.round(Number(hours.replace(',', '.')) * 60);
const validHours = (v: string, min: number, max: number) => /^\d+([.,]\d{1,2})?$/.test(v.trim()) && toMinutes(v) >= min && toMinutes(v) <= max;

/**
 * Mola ve mesai kuralları (41. aşama): vardiya uzunluğuna göre mola hakkı,
 * işletme / rol / kişi düzeyinde günlük toplam mola hakkı ve giriş-çıkış
 * kuralları (ikinci onay eşikleri, sayısal kod, mola uyarıları).
 */
/** Kuralın geçerli olduğu vardiya uzunluğu, ekranın dilinde. */
const rangeText = (r: Pick<BreakRule, 'minShiftMinutes' | 'maxShiftMinutes'>) =>
  r.maxShiftMinutes === null
    ? t('{ilk} ve üzeri vardiya', { ilk: minutesLabel(r.minShiftMinutes) })
    : t('{ilk} – {son} arası vardiya', { ilk: minutesLabel(r.minShiftMinutes), son: minutesLabel(r.maxShiftMinutes) });

export function AttendanceRulesPage() {
  const { data: access } = useAccess();
  const businesses = useBusinesses();
  const [params, setParams] = useSearchParams();
  const list = businesses.data ?? [];
  const businessId = params.get('isletme') && list.some((b) => b.id === params.get('isletme')) ? params.get('isletme')! : (list[0]?.id ?? '');
  const canEdit = can(access, 'BUSINESS_UPDATE');

  if (businesses.isPending) return <Loading />;
  if (businesses.error) return <ErrorAlert error={businesses.error} />;
  return (
    <>
      <PageHeader
        title={t('Mola ve mesai kuralları')}
        subtitle={t('Vardiya uzunluğuna göre mola hakkı, günlük toplam mola hakkı ve giriş-çıkışta sorulacak onaylar. Kişiye özel hak rolün, rol hakkı işletmenin önüne geçer.')}
        action={
          list.length > 1 && (
            <TextField select size="small" label={t('İşletme')} value={businessId} onChange={(e) => setParams({ isletme: e.target.value }, { replace: true })} sx={{ minWidth: 220 }}>
              {list.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )
        }
      />
      {!businessId ? (
        <EmptyState title={t('Henüz işletme yok')} text={t('Kuralları tanımlamak için önce bir işletme ekleyin.')} />
      ) : (
        <Stack spacing={3}>
          <RulesSection businessId={businessId} canEdit={canEdit} />
          <AllowancesSection businessId={businessId} canEdit={canEdit} canPerson={canEdit || can(access, 'ATTENDANCE_MANAGE')} />
          <DepartmentsSection key={`bolum-${businessId}`} businessId={businessId} canEdit={canEdit} />
          <PolicySection key={businessId} businessId={businessId} />
        </Stack>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Mola hakkı kuralları
// ---------------------------------------------------------------------------

function RulesSection({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const [archived, setArchived] = useState(false);
  const rules = useBreakRules(businessId, archived);
  const [editing, setEditing] = useState<BreakRule | 'new' | null>(null);
  const [toArchive, setToArchive] = useState<BreakRule | null>(null);
  const move = useAccountMutation((api, v: { id: string; to: 'archive' | 'restore' }) => api.post(`/break-rules/${v.id}/${v.to}`), ['break-rules', 'break-allowances']);
  const rows = rules.data ?? [];
  return (
    <SectionCard
      title={t('Mola hakkı kuralları')}
      subtitle={t('O günkü planlı vardiyanın toplam uzunluğu hangi aralığa düşüyorsa o kuralın süresi ve mola adedi geçerli olur. Alt sınır dahil, üst sınır hariçtir.')}
      action={
        <Stack direction="row" spacing={1}>
          <Button size="small" onClick={() => setArchived((v) => !v)} aria-pressed={archived}>
            {archived ? translate('Etkin kurallar') : t('Arşiv')}
          </Button>
          {canEdit && !archived && (
            <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {t('Kural ekle')}
            </Button>
          )}
        </Stack>
      }
    >
      <ErrorAlert error={rules.error ?? move.error} />
      {rules.isPending ? (
        <Loading rows={2} />
      ) : rows.length === 0 ? (
        <EmptyState
          title={archived ? t('Arşivde kural yok') : t('Henüz mola hakkı kuralı yok')}
          text={archived ? t('Arşivlenen kurallar burada durur ve geri alınabilir.') : t('Örnek: 4 – 8 saat arası vardiyada 30 dk, 8 saat ve üzerinde 60 dk mola. Kural yoksa işletmenin genel günlük hakkı geçerli olur.')}
        />
      ) : (
        <TableContainer>
          <Table size="small" aria-label={t('Mola hakkı kuralları')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Vardiya uzunluğu')}</TableCell>
                <TableCell align="right">{t('Alt sınır')}</TableCell>
                <TableCell align="right">{t('Üst sınır')}</TableCell>
                <TableCell align="right">{t('Mola süresi')}</TableCell>
                <TableCell align="right">{t('Mola adedi')}</TableCell>
                {canEdit && <TableCell align="right">{t('İşlem|eylem')}</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{rangeText(r)}</TableCell>
                  <TableCell align="right">{minutesLabel(r.minShiftMinutes)}</TableCell>
                  <TableCell align="right">{r.maxShiftMinutes === null ? t('ve üzeri') : minutesLabel(r.maxShiftMinutes)}</TableCell>
                  <TableCell align="right">{r.breakMinutes === 0 ? translate('Mola yok') : minutesLabel(r.breakMinutes)}</TableCell>
                  <TableCell align="right">{r.maxBreaks === null ? t('Sınırsız') : t('En çok {maxBreaks}', { maxBreaks: r.maxBreaks })}</TableCell>
                  {canEdit && (
                    <TableCell align="right">
                      {r.archived ? (
                        <IconButton size="small" aria-label={t('{rangeLabel} kuralını geri al', { rangeLabel: rangeText(r) })} onClick={() => move.mutate({ id: r.id, to: 'restore' })} disabled={move.isPending}>
                          <RestoreIcon fontSize="small" />
                        </IconButton>
                      ) : (
                        <>
                          <IconButton size="small" aria-label={t('{rangeLabel} kuralını düzenle', { rangeLabel: rangeText(r) })} onClick={() => setEditing(r)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                          <IconButton size="small" aria-label={t('{rangeLabel} kuralını arşivle', { rangeLabel: rangeText(r) })} onClick={() => setToArchive(r)}>
                            <ArchiveIcon fontSize="small" />
                          </IconButton>
                        </>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {editing && <RuleDialog businessId={businessId} current={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!toArchive}
        title={t('Kuralı arşivle')}
        text={toArchive ? t('{rangeLabel} kuralı arşivlensin mi? Bu uzunluktaki vardiyalarda işletmenin genel mola hakkı geçerli olur. Arşivden geri alabilirsiniz.', { rangeLabel: rangeText(toArchive) }) : ''}
        confirmLabel={t('Arşivle')}
        busy={move.isPending}
        error={move.error}
        onClose={() => setToArchive(null)}
        onConfirm={() => toArchive && move.mutate({ id: toArchive.id, to: 'archive' }, { onSuccess: () => setToArchive(null) })}
      />
    </SectionCard>
  );
}

function RuleDialog({ businessId, current, onClose }: { businessId: string; current: BreakRule | null; onClose(): void }) {
  const [min, setMin] = useState(current ? hoursOf(current.minShiftMinutes) : '');
  const [max, setMax] = useState(current?.maxShiftMinutes != null ? hoursOf(current.maxShiftMinutes) : '');
  const [minutes, setMinutes] = useState(current ? String(current.breakMinutes) : '');
  const [count, setCount] = useState(current?.maxBreaks != null ? String(current.maxBreaks) : '');
  const save = useAccountMutation(
    (api, body: object) => (current ? api.patch(`/break-rules/${current.id}`, body) : api.post('/break-rules', { ...body, businessId })),
    ['break-rules', 'break-allowances'],
  );
  const minOk = validHours(min, 0, 1440);
  const maxOk = max.trim() === '' || (validHours(max, 1, 1440) && minOk && toMinutes(max) > toMinutes(min));
  const minutesOk = isInt(minutes, 0, 600);
  const countOk = count.trim() === '' || isInt(count, 1, 20);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate({ minShiftMinutes: toMinutes(min), maxShiftMinutes: max.trim() ? toMinutes(max) : null, breakMinutes: Number(minutes), maxBreaks: num(count) }, { onSuccess: onClose });
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{current ? t('Mola hakkı kuralını düzenle') : t('Mola hakkı kuralı ekle')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Stack direction="row" spacing={2}>
              <TextField fullWidth required label={t('Alt sınır (saat)')} value={min} onChange={(e) => setMin(e.target.value)} error={min !== '' && !minOk} helperText={t('Bu süre dahil.')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField
                fullWidth
                label={t('Üst sınır (saat)')}
                value={max}
                onChange={(e) => setMax(e.target.value)}
                error={!maxOk}
                helperText={!maxOk ? t('Alt sınırdan büyük olmalı.') : t('Boşsa "ve üzeri".')}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              />
            </Stack>
            <TextField required label={t('Mola süresi (dk)')} value={minutes} onChange={(e) => setMinutes(e.target.value)} error={minutes !== '' && !minutesOk} helperText={t('Günlük toplam. 0 yazarsanız bu vardiyada mola hakkı olmaz.')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            <TextField label={t('Mola adedi (en çok)')} value={count} onChange={(e) => setCount(e.target.value)} error={!countOk} helperText={countOk ? t('Boşsa adet sınırı yok.') : t('1 ile 20 arasında bir sayı girin.')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !minOk || !maxOk || !minutesOk || !countOk}>
            {t('Kuralı kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Günlük toplam mola hakkı: işletme, rol, kişi
// ---------------------------------------------------------------------------

type AllowanceTarget = { target: 'BUSINESS' } | { target: 'ROLE'; roleId?: string } | { target: 'MEMBER'; membershipId?: string };

function AllowancesSection({ businessId, canEdit, canPerson }: { businessId: string; canEdit: boolean; canPerson: boolean }) {
  const data = useBreakAllowances(businessId);
  const [editing, setEditing] = useState<(AllowanceTarget & { current?: BreakAllowanceRow; label?: string }) | null>(null);
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/break-allowances/${id}`), ['break-allowances', 'attendance-me']);
  const d = data.data;
  const text = (r: { dailyMinutes: number; maxBreaks: number | null }) => `${r.dailyMinutes === 0 ? t('Mola hakkı yok') : minutesLabel(r.dailyMinutes)}${r.maxBreaks ? ` · ${t('en çok {n} mola', { n: r.maxBreaks })}` : ''}`;
  const actions = (row: BreakAllowanceRow, label: string, target: AllowanceTarget, allowed: boolean) =>
    allowed && (
      <>
        <IconButton size="small" aria-label={t('{label} hakkını düzenle', { label })} onClick={() => setEditing({ ...target, current: row, label })}>
          <EditIcon fontSize="small" />
        </IconButton>
        <IconButton size="small" aria-label={t('{label} hakkını kaldır', { label })} onClick={() => setRemoving({ id: row.id, label })}>
          <DeleteIcon fontSize="small" />
        </IconButton>
      </>
    );
  return (
    <SectionCard
      title={t('Günlük toplam mola hakkı')}
      subtitle={t('Bir kişinin gün içindeki bütün molalarının toplamı için üst sınır. Öncelik: kişiye özel, sonra rol, sonra vardiya kuralı, en son işletme geneli.')}
      action={
        canPerson && (
          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing(canEdit ? { target: 'ROLE' } : { target: 'MEMBER' })}>
            {t('Hak tanımla')}
          </Button>
        )
      }
    >
      <ErrorAlert error={data.error ?? remove.error} />
      {data.isPending || !d ? (
        <Loading rows={2} />
      ) : (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={t('İşletme geneli')} value={d.business ? text(d.business) : translate('Tanımsız')} note={d.business ? t('Kural ve özel hak yoksa geçerli') : t('Yalnızca tek mola sınırı uygulanır')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={t('Role özel')} value={d.counts.role} note={t('rol için ayrı hak')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={t('Kişiye özel')} value={d.counts.member} note={t('kişi için ayrı hak')} />
            </Grid>
          </Grid>
          {canEdit && (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                {t('İşletme geneli:')}
              </Typography>
              <Button size="small" onClick={() => setEditing({ target: 'BUSINESS', current: d.business ?? undefined, label: t('İşletme geneli') })}>
                {d.business ? t('Değiştir') : t('Tanımla')}
              </Button>
              {d.business && (
                <Button size="small" color="error" onClick={() => setRemoving({ id: d.business!.id, label: t('İşletme geneli') })}>
                  {t('Kaldır')}
                </Button>
              )}
            </Stack>
          )}
          {d.roles.length + d.members.length === 0 ? (
            <Typography color="text.secondary">{t('Role ya da kişiye özel hak tanımlanmamış; herkes vardiya kuralına ya da işletme geneline bağlı.')}</Typography>
          ) : (
            <TableContainer>
              <Table size="small" aria-label={t('Role ve kişiye özel mola hakları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Düzey')}</TableCell>
                    <TableCell>{t('Kime')}</TableCell>
                    <TableCell>{t('Günlük hak')}</TableCell>
                    <TableCell align="right">{t('İşlem|eylem')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {d.roles.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Chip size="small" label={t('Rol')} />
                      </TableCell>
                      <TableCell>{r.roleName}</TableCell>
                      <TableCell>{text(r)}</TableCell>
                      <TableCell align="right">{actions(r, r.roleName, { target: 'ROLE', roleId: r.roleId }, canEdit)}</TableCell>
                    </TableRow>
                  ))}
                  {d.members.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell>
                        <Chip size="small" color="primary" variant="outlined" label={t('Kişi')} />
                      </TableCell>
                      <TableCell>
                        {m.personName}
                        {m.roleName && (
                          <Typography component="span" variant="body2" color="text.secondary">
                            {' '}
                            · {m.roleName}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell>{text(m)}</TableCell>
                      <TableCell align="right">{actions(m, m.personName, { target: 'MEMBER', membershipId: m.membershipId }, canPerson)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
      {editing && <AllowanceDialog businessId={businessId} initial={editing} canEdit={canEdit} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!removing}
        title={t('Mola hakkını kaldır')}
        text={removing ? t('{label} için tanımlı günlük mola hakkı kaldırılsın mı? Bir alt düzeydeki hak geçerli olur.', { label: removing.label }) : ''}
        confirmLabel={t('Kaldır')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </SectionCard>
  );
}

function AllowanceDialog(props: { businessId: string; initial: AllowanceTarget & { current?: BreakAllowanceRow; label?: string }; canEdit: boolean; onClose(): void }) {
  const { initial } = props;
  const roles = useRoles(props.canEdit);
  const members = useMembers();
  const [target, setTarget] = useState(initial.target);
  const [roleId, setRoleId] = useState(initial.target === 'ROLE' ? (initial.roleId ?? '') : '');
  const [membershipId, setMember] = useState(initial.target === 'MEMBER' ? (initial.membershipId ?? '') : '');
  const [minutes, setMinutes] = useState(initial.current ? String(initial.current.dailyMinutes) : '');
  const [count, setCount] = useState(initial.current?.maxBreaks != null ? String(initial.current.maxBreaks) : '');
  const save = useAccountMutation((api, body: object) => api.put('/break-allowances', body), ['break-allowances', 'attendance-me']);
  const minutesOk = isInt(minutes, 0, 600);
  const countOk = count.trim() === '' || isInt(count, 1, 20);
  const fixed = !!initial.current;
  const ready = minutesOk && countOk && (target === 'BUSINESS' || (target === 'ROLE' ? !!roleId : !!membershipId));

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(
      { businessId: props.businessId, target, roleId: target === 'ROLE' ? roleId : undefined, membershipId: target === 'MEMBER' ? membershipId : undefined, dailyMinutes: Number(minutes), maxBreaks: num(count) },
      { onSuccess: props.onClose },
    );
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit} noValidate>
        <DialogTitle>{fixed ? t('{label} · günlük mola hakkı', { label: initial.label ?? '' }) : t('Günlük mola hakkı tanımla')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error ?? roles.error ?? members.error} />
          <Stack spacing={2} sx={{ mt: 1 }}>
            {!fixed && (
              <TextField select label={t('Düzey')} value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
                {props.canEdit && <MenuItem value="BUSINESS">{t('İşletme geneli')}</MenuItem>}
                {props.canEdit && <MenuItem value="ROLE">{t('Rol')}</MenuItem>}
                <MenuItem value="MEMBER">{t('Kişi')}</MenuItem>
              </TextField>
            )}
            {!fixed && target === 'ROLE' && (
              <TextField select required label={t('Rol')} value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                {(roles.data ?? []).map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {!fixed && target === 'MEMBER' && (
              <TextField select required label={t('Kişi')} value={membershipId} onChange={(e) => setMember(e.target.value)}>
                {(members.data ?? [])
                  .filter((m) => m.status === 'ACTIVE')
                  .map((m) => (
                    <MenuItem key={m.id} value={m.id}>
                      {m.user.fullName} · {m.role.name}
                    </MenuItem>
                  ))}
              </TextField>
            )}
            <TextField required label={t('Günlük toplam mola (dk)')} value={minutes} onChange={(e) => setMinutes(e.target.value)} error={minutes !== '' && !minutesOk} helperText={t('0 ile 600 arası. 0: mola hakkı yok.')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            <TextField label={t('Mola adedi (en çok)')} value={count} onChange={(e) => setCount(e.target.value)} error={!countOk} helperText={countOk ? t('Boşsa adet sınırı yok.') : t('1 ile 20 arasında bir sayı girin.')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !ready}>
            {t('Hakkı kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Giriş-çıkış kuralları
// ---------------------------------------------------------------------------

type PolicyForm = Pick<
  AttendancePolicy,
  'breaksEnabled' | 'breakNotifyEnabled' | 'breakBlockOnExhausted' | 'secondConfirmEnabled' | 'codeEntryEnabled'
> & { forgottenBreakMinutes: string; earlyCheckInMinutes: string; lateCheckOutMinutes: string; earlyCheckOutMinutes: string; codeMaxAttempts: string; codeLockSeconds: string };

const formOf = (p: AttendancePolicy): PolicyForm => ({
  breaksEnabled: p.breaksEnabled ?? true,
  breakNotifyEnabled: p.breakNotifyEnabled,
  breakBlockOnExhausted: p.breakBlockOnExhausted,
  secondConfirmEnabled: p.secondConfirmEnabled,
  codeEntryEnabled: p.codeEntryEnabled,
  forgottenBreakMinutes: String(p.forgottenBreakMinutes),
  earlyCheckInMinutes: String(p.earlyCheckInMinutes),
  lateCheckOutMinutes: String(p.lateCheckOutMinutes),
  earlyCheckOutMinutes: String(p.earlyCheckOutMinutes),
  codeMaxAttempts: String(p.codeMaxAttempts),
  codeLockSeconds: String(p.codeLockSeconds),
});

function PolicySection({ businessId }: { businessId: string }) {
  const policy = useAttendancePolicy(businessId);
  const [form, setForm] = useState<PolicyForm | null>(null);
  const [savedAt, setSavedAt] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put<AttendancePolicy>('/attendance-policy', body), ['attendance-policy', 'attendance-me']);
  useEffect(() => {
    if (policy.data) setForm(formOf(policy.data));
  }, [policy.data]);
  if (policy.isPending || !form || !policy.data) return <SectionCard title={t('Giriş-çıkış kuralları')}>{policy.error ? <ErrorAlert error={policy.error} /> : <Loading rows={3} />}</SectionCard>;
  const p = policy.data;
  const set = <K extends keyof PolicyForm>(k: K, v: PolicyForm[K]) => {
    setSavedAt(false);
    setForm({ ...form, [k]: v });
  };
  const ranges: Record<string, [number, number]> = { forgottenBreakMinutes: [30, 720], earlyCheckInMinutes: [5, 240], lateCheckOutMinutes: [5, 240], earlyCheckOutMinutes: [5, 240], codeMaxAttempts: [3, 10], codeLockSeconds: [30, 900] };
  const bad = (k: keyof typeof ranges) => !isInt(form[k as keyof PolicyForm] as string, ranges[k][0], ranges[k][1]);
  const invalid = Object.keys(ranges).some((k) => bad(k));
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(p));
  const numField = (k: keyof typeof ranges, label: string, disabled = false) => (
    <TextField
      size="small"
      label={label}
      value={form[k as keyof PolicyForm] as string}
      onChange={(e) => set(k as keyof PolicyForm, e.target.value as never)}
      disabled={!p.canManage || disabled}
      error={bad(k)}
      helperText={t('{en_az} ile {en_cok} arası', { en_az: ranges[k][0], en_cok: ranges[k][1] })}
      slotProps={{ htmlInput: { inputMode: 'numeric' } }}
      sx={{ width: 210 }}
    />
  );
  const toggle = (k: 'breaksEnabled' | 'breakNotifyEnabled' | 'breakBlockOnExhausted' | 'secondConfirmEnabled' | 'codeEntryEnabled', label: string) => (
    <FormControlLabel control={<Switch checked={form[k]} onChange={(e) => set(k, e.target.checked)} disabled={!p.canManage} />} label={label} />
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(
      {
        businessId,
        breaksEnabled: form!.breaksEnabled,
        breakNotifyEnabled: form!.breakNotifyEnabled,
        breakBlockOnExhausted: form!.breakBlockOnExhausted,
        secondConfirmEnabled: form!.secondConfirmEnabled,
        codeEntryEnabled: form!.codeEntryEnabled,
        ...Object.fromEntries(Object.keys(ranges).map((k) => [k, Number(form![k as keyof PolicyForm])])),
      },
      { onSuccess: () => setSavedAt(true) },
    );
  }
  return (
    <SectionCard title={t('Giriş-çıkış kuralları')} subtitle={t('Kurallar bu işletmenin bütün şubelerinde geçerlidir.')}>
      <Box component="form" onSubmit={submit} noValidate>
        <ErrorAlert error={save.error} />
        {!p.canManage && (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t('Bu kuralları yalnızca işletme ayarlarını düzenleyebilenler değiştirir.')}
          </Alert>
        )}
        <Stack spacing={2.5}>
          <Box>
            <Typography variant="subtitle2">{t('Mola uyarıları')}</Typography>
            <Stack spacing={1} sx={{ mt: 1 }}>
              {toggle('breaksEnabled', t('Mola kullanımını aç'))}
              {!form.breaksEnabled && <Alert severity="info">{t('Yeni mola başlatılamaz. Açık molalar bitirilebilir, tanımlı haklar korunur.')}</Alert>}
              {toggle('breakNotifyEnabled', t('Mola hakkı aşılınca çalışana ve yöneticisine bildirim gönder'))}
              {toggle('breakBlockOnExhausted', t('Mola hakkı bitince yeni mola için yönetici onayı iste (ek mola talebi)'))}
              {numField('forgottenBreakMinutes', t('Unutulan mola uyarısı (dk)'))}
            </Stack>
          </Box>
          <Box>
            <Typography variant="subtitle2">{t('İkinci onay')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('Vardiyasına göre erken giren, geç ya da erken çıkan çalışana onay sorulur. Geç çıkışta süre fazla mesai olarak bildirilebilir.')}
            </Typography>
            <Stack spacing={1.5} sx={{ mt: 1 }}>
              {toggle('secondConfirmEnabled', t('Erken giriş, geç çıkış ve erken çıkışta ikinci onay iste'))}
              <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2}>
                {numField('earlyCheckInMinutes', t('Erken giriş eşiği (dk)'), !form.secondConfirmEnabled)}
                {numField('lateCheckOutMinutes', t('Geç çıkış eşiği (dk)'), !form.secondConfirmEnabled)}
                {numField('earlyCheckOutMinutes', t('Erken çıkış eşiği (dk)'), !form.secondConfirmEnabled)}
              </Stack>
            </Stack>
          </Box>
          <Box>
            <Typography variant="subtitle2">{t('Sayısal kod')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('Kamerası olmayan telefonlar için kiosk ekranında dört haneli, QR ile birlikte yenilenen bir kod gösterilir.')}
            </Typography>
            <Stack spacing={1.5} sx={{ mt: 1 }}>
              {toggle('codeEntryEnabled', t('Kioskta sayısal kod göster ve kodla giriş-çıkışa izin ver'))}
              <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
                {numField('codeMaxAttempts', t('Yanlış deneme sınırı'), !form.codeEntryEnabled)}
                {numField('codeLockSeconds', t('Kilit süresi (sn)'), !form.codeEntryEnabled)}
              </Stack>
            </Stack>
          </Box>
          {p.canManage && (
            <Stack direction="row" spacing={2} alignItems="center">
              <Button type="submit" variant="contained" disabled={save.isPending || invalid || !dirty}>
                {t('Kuralları kaydet')}
              </Button>
              {dirty && (
                <Button onClick={() => setForm(formOf(p))} disabled={save.isPending}>
                  {t('Değişiklikleri geri al')}
                </Button>
              )}
              {savedAt && !dirty && (
                <Typography variant="body2" color="success.main" role="status">
                  {t('Kurallar kaydedildi.')}
                </Typography>
              )}
            </Stack>
          )}
        </Stack>
      </Box>
    </SectionCard>
  );
}
