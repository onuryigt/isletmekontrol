import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import {
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  IconButton,
  Link,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import type { AttendanceBreak, AttendanceRecord, BreakType } from '../../api/types';
import { ErrorAlert, Loading } from '../../components/common';
import { dayKey, fmtDay, fmtDuration, timeOf, fmtPct } from '../../lib/format';
import { Meter, StatTile } from '../../components/ui';
import { can } from '../../lib/permissions';
import { useAccountMutation, useReportBusy, useBreaks, useBreakTypes } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { breakStats, byHour, byType, hourRange, overLimit } from './breakInsights';
import { t as translate } from '../../i18n';

const BREAK_KEYS = ['attendance', 'breaks', 'attendance-me', 'overview'];

/** ISO zamanı `datetime-local` alanının beklediği yerel biçime çevirir. */
export function toLocalInput(iso: string | Date): string {
  return `${dayKey(new Date(iso))}T${timeOf(iso)}`;
}

export function breakLabel(b: Pick<AttendanceBreak, 'typeName' | 'paid'>): string {
  return b.paid ? translate('{tur} (ücretli)', { tur: b.typeName ?? translate('Genel mola') }) : b.typeName ?? translate('Genel mola');
}

/** Seçili aralıktaki molaların kişi bazında özeti; uzun molalar işaretlenir. */
export function BreaksSection(props: { params: { from: string; to: string; branchId?: string }; enabled: boolean }) {
  const breaks = useBreaks(props.params, props.enabled);
  const { data: access } = useAccess();
  const navigate = useNavigate();
  const rows = breaks.data?.rows ?? [];
  const stats = useMemo(() => breakStats(rows), [rows]);
  const types = useMemo(() => byType(rows), [rows]);
  const hours = useMemo(() => byHour(rows), [rows]);
  if (breaks.isPending) return <Loading />;
  if (breaks.error) return <ErrorAlert error={breaks.error} />;
  const { people } = breaks.data;
  if (rows.length === 0) return null;
  const long = rows.filter((r) => r.long);
  const peak = hours.reduce<{ hour: number; count: number } | null>((b, h) => (!b || h.count > b.count ? h : b), null);
  const maxHour = Math.max(1, ...hours.map((h) => h.count));
  const personLink = (id: string, name: string) =>
    can(access, 'MEMBER_VIEW') ? (
      <Link component="button" type="button" onClick={() => navigate(`/panel/kisiler/${id}`)} sx={{ textAlign: 'left' }}>
        {name}
      </Link>
    ) : (
      name
    );
  return (
    <Box sx={{ mt: 3 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
        {translate('Molalar')}
      </Typography>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Mola sayısı')} value={stats.count} note={translate('{people} kişi', { people: stats.people })} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Ortalama mola')} value={fmtDuration(stats.avgMinutes)} note={translate('Mola başına')} />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile
            label={translate('Sınırı aşan')}
            value={fmtPct(stats.longPct, 2)}
            trend={stats.longCount ? 'bad' : 'good'}
            change={stats.longCount ? translate('{n} uzun mola', { n: stats.longCount }) : translate('Hepsi sınır içinde')}
          />
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <StatTile label={translate('Çalışmadan düşen')} value={fmtDuration(stats.unpaidMinutes)} note={translate('Ücretsiz molaların toplamı')} />
        </Grid>
      </Grid>
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Grid size={{ xs: 12, md: 7 }}>
          <Card>
            <TableContainer>
              <Table size="small" aria-label={translate('Mola türlerine göre')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Tür')}</TableCell>
                    <TableCell align="right">{translate('Adet')}</TableCell>
                    <TableCell align="right">{translate('Ortalama')}</TableCell>
                    <TableCell align="right">{translate('Sınır')}</TableCell>
                    <TableCell align="right">{translate('Uzun')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {types.map((t) => (
                    <TableRow key={`${t.name}|${t.paid}`}>
                      <TableCell>{breakLabel({ typeName: t.name, paid: t.paid })}</TableCell>
                      <TableCell align="right">{t.count}</TableCell>
                      <TableCell align="right" sx={{ color: t.avgMinutes > t.limitMinutes ? 'warning.main' : undefined, fontWeight: t.avgMinutes > t.limitMinutes ? 600 : undefined }}>
                        {fmtDuration(t.avgMinutes)}
                      </TableCell>
                      <TableCell align="right">{translate('{n} dk', { n: t.limitMinutes })}</TableCell>
                      <TableCell align="right">{t.longCount || '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Card>
        </Grid>
        <Grid size={{ xs: 12, md: 5 }}>
          <Card component="section" aria-label={translate('Molalar hangi saatte')} sx={{ p: 2 }}>
            <Typography variant="subtitle2">{translate('Molalar hangi saatte')}</Typography>
            {peak && (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {translate('En çok {saat} arası ({n} mola).', { saat: hourRange(peak.hour), n: peak.count })}
              </Typography>
            )}
            <Stack spacing={0.75}>
              {hours.map((h) => (
                <Stack key={h.hour} direction="row" spacing={1} alignItems="center">
                  <Typography variant="caption" sx={{ width: 40, flexShrink: 0 }}>
                    {String(h.hour).padStart(2, '0')}:00
                  </Typography>
                  <Box sx={{ flex: 1 }}>
                    <Meter value={h.count} max={maxHour} label={translate('{hourRange} mola sayısı', { hourRange: hourRange(h.hour) })} height={6} />
                  </Box>
                  <Typography variant="caption" sx={{ width: 24, textAlign: 'right' }}>
                    {h.count}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Card>
        </Grid>
      </Grid>
      <Card>
        <TableContainer>
          <Table size="small" aria-label={translate('Kişi bazında molalar')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell>{translate('Mola')}</TableCell>
                <TableCell>{translate('Toplam')}</TableCell>
                <TableCell>{translate('Ücretsiz')}</TableCell>
                <TableCell>{translate('Ortalama')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {people.map((p) => (
                <TableRow key={p.membershipId}>
                  <TableCell>{personLink(p.membershipId, p.personName)}</TableCell>
                  <TableCell>{p.count}</TableCell>
                  <TableCell>{fmtDuration(p.minutes)}</TableCell>
                  <TableCell>{fmtDuration(p.unpaidMinutes)}</TableCell>
                  <TableCell>{p.count ? fmtDuration(Math.round(p.minutes / p.count)) : '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {p.onBreak && <Chip size="small" color="info" label={translate('Molada')} sx={{ mr: 1 }} />}
                    {p.longCount > 0 && <Chip size="small" color="warning" label={translate('{longCount} uzun mola', { longCount: p.longCount })} />}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>
      {long.length > 0 && (
        <>
          <Typography variant="subtitle1" component="h3" sx={{ mt: 2, mb: 1 }}>
            {translate('Uzun molalar')}
          </Typography>
          <Card>
            <TableContainer>
              <Table size="small" aria-label={translate('Uzun molalar')}>
                <TableBody>
                  {long.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>{r.personName}</TableCell>
                      <TableCell>{r.branchName}</TableCell>
                      <TableCell>
                        {fmtDay(r.startedAt)} {timeOf(r.startedAt)}
                        {r.endedAt ? `–${timeOf(r.endedAt)}` : ` ${translate('(sürüyor)')}`}
                      </TableCell>
                      <TableCell>{breakLabel(r)}</TableCell>
                      <TableCell align="right">
                        <Typography component="span" color="warning.main" fontWeight={600}>
                          {fmtDuration(r.minutes)}
                        </Typography>{' '}
                        <Typography component="span" variant="caption" color="text.secondary">
                          {translate('/ sınır {n} dk', { n: r.limitMinutes })}{overLimit(r) ? ` · ${translate('+{n} dk', { n: overLimit(r) })}` : ''}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Card>
        </>
      )}
    </Box>
  );
}

/** Bir giriş-çıkış kaydının molaları: yönetici ekler, düzeltir, siler. */
export function RecordBreaksDialog(props: { record: AttendanceRecord; businessId?: string; onClose(): void }) {
  const r = props.record;
  const types = useBreakTypes(props.businessId, !!props.businessId);
  const [editing, setEditing] = useState<AttendanceBreak | 'new' | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/attendance/breaks/${id}`), BREAK_KEYS);
  return (
    <Dialog open onClose={remove.isPending ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        {translate('{kisi} · {gun} molaları', { kisi: r.personName, gun: fmtDay(r.clockInAt) })}
      </DialogTitle>
      <DialogContent>
        <ErrorAlert error={remove.error} />
        {r.breaks.length === 0 ? (
          <Typography color="text.secondary">{translate('Bu kayıtta mola yok.')}</Typography>
        ) : (
          <List dense>
            {r.breaks.map((b) => (
              <ListItem
                key={b.id}
                secondaryAction={
                  <>
                    <IconButton size="small" aria-label={translate('{timeOf} molasını düzenle', { timeOf: timeOf(b.startedAt) })} onClick={() => setEditing(b)}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" aria-label={translate('{timeOf} molasını sil', { timeOf: timeOf(b.startedAt) })} onClick={() => remove.mutate(b.id)} disabled={remove.isPending}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </>
                }
              >
                <ListItemText
                  primary={`${timeOf(b.startedAt)}–${b.endedAt ? timeOf(b.endedAt) : translate('sürüyor')} · ${fmtDuration(b.minutes)}`}
                  secondary={
                    <>
                      {breakLabel(b)}
                      {b.long && (
                        <Typography component="span" variant="caption" color="warning.main">
                          {' '}
                          · {translate('uzun mola (sınır {n} dk)', { n: b.limitMinutes })}
                        </Typography>
                      )}
                    </>
                  }
                />
              </ListItem>
            ))}
          </List>
        )}
        {editing && (
          <BreakForm
            record={r}
            current={editing === 'new' ? null : editing}
            types={types.data ?? []}
            onDone={() => setEditing(null)}
          />
        )}
      </DialogContent>
      <DialogActions>
        {!editing && <Button onClick={() => setEditing('new')}>{translate('Mola ekle')}</Button>}
        <Button onClick={props.onClose} disabled={remove.isPending}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

function BreakForm(props: { record: AttendanceRecord; current: AttendanceBreak | null; types: BreakType[]; onDone(): void }) {
  const { record: r, current } = props;
  const [start, setStart] = useState(toLocalInput(current?.startedAt ?? r.clockInAt));
  const [end, setEnd] = useState(current?.endedAt ? toLocalInput(current.endedAt) : '');
  const [typeId, setTypeId] = useState('');
  const save = useAccountMutation(
    (api, body: object) => (current ? api.patch(`/attendance/breaks/${current.id}`, body) : api.post(`/attendance/${r.id}/breaks`, body)),
    BREAK_KEYS,
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = { startedAt: new Date(start).toISOString(), endedAt: new Date(end).toISOString() };
    if (!current && typeId) body.breakTypeId = typeId;
    save.mutate(body, { onSuccess: props.onDone });
  }

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ mt: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 1 }}>
        {current ? translate('Molayı düzelt') : translate('Mola ekle')}
      </Typography>
      <ErrorAlert error={save.error} />
      <Stack spacing={2}>
        {!current && (
          <TextField select label={translate('Mola türü')} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
            <MenuItem value="">{translate('Genel mola')}</MenuItem>
            {props.types.map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {breakLabel({ typeName: t.name, paid: t.paid })}
              </MenuItem>
            ))}
          </TextField>
        )}
        <Stack direction="row" spacing={2}>
          <TextField fullWidth type="datetime-local" label={translate('Başlangıç')} value={start} onChange={(e) => setStart(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField fullWidth type="datetime-local" label={translate('Bitiş')} value={end} onChange={(e) => setEnd(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        </Stack>
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={props.onDone}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !start || !end || end <= start}>
            {translate('Molayı kaydet')}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}

/** İşletmenin mola türleri: ad, ücretli/ücretsiz, uzun mola sınırı. */
export function BreakTypesDialog(props: { businessId: string; businessName: string; onClose(): void }) {
  const types = useBreakTypes(props.businessId);
  const [editing, setEditing] = useState<BreakType | 'new' | null>(null);
  const archive = useAccountMutation((api, id: string) => api.delete(`/break-types/${id}`), ['break-types']);
  const [saving, setSaving] = useState(false);
  const busy = archive.isPending || saving;
  const list = types.data ?? [];
  return (
    <Dialog open onClose={busy ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{translate('{isletme} · mola türleri', { isletme: props.businessName })}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {translate('Tür tanımlamazsanız personel genel mola başlatır. Ücretsiz molalar çalışma süresinden düşülür. Sınırı aşan molalar uzun mola olarak işaretlenir (sınır yoksa 30 dk).')}
        </Typography>
        <ErrorAlert error={types.error ?? archive.error} />
        {types.isPending ? (
          <Loading />
        ) : list.length === 0 ? (
          <Typography color="text.secondary">{translate('Henüz mola türü yok.')}</Typography>
        ) : (
          <List dense>
            {list.map((t) => (
              <ListItem
                key={t.id}
                secondaryAction={
                  <>
                    <IconButton size="small" aria-label={translate('{name} türünü düzenle', { name: t.name })} onClick={() => setEditing(t)}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton size="small" aria-label={translate('{name} türünü kaldır', { name: t.name })} onClick={() => archive.mutate(t.id)} disabled={archive.isPending}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </>
                }
              >
                <ListItemText primary={t.name} secondary={t.paid ? translate('Ücretli · sınır {n} dk', { n: t.limitMinutes }) : translate('Ücretsiz · sınır {n} dk', { n: t.limitMinutes })} />
              </ListItem>
            ))}
          </List>
        )}
        {editing && <BreakTypeForm businessId={props.businessId} current={editing === 'new' ? null : editing} onDone={() => setEditing(null)} onBusy={setSaving} />}
      </DialogContent>
      <DialogActions>
        {!editing && <Button onClick={() => setEditing('new')}>{translate('Tür ekle')}</Button>}
        <Button onClick={props.onClose} disabled={busy}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function breakTypeBody(f: { name: string; paid: boolean; maxMinutes: string }, editing: boolean) {
  const max = f.maxMinutes.trim() ? Number(f.maxMinutes) : null;
  return { name: f.name.trim(), paid: f.paid, maxMinutes: max ?? (editing ? null : undefined) };
}

function BreakTypeForm(props: { businessId: string; current: BreakType | null; onDone(): void; onBusy(busy: boolean): void }) {
  const c = props.current;
  const [name, setName] = useState(c?.name ?? '');
  const [paid, setPaid] = useState(c?.paid ?? false);
  const [maxMinutes, setMax] = useState(c?.maxMinutes != null ? String(c.maxMinutes) : '');
  const save = useAccountMutation(
    (api, body: object) => (c ? api.patch(`/break-types/${c.id}`, body) : api.post('/break-types', { ...body, businessId: props.businessId })),
    ['break-types'],
  );
  useReportBusy(save.isPending, props.onBusy);
  const maxInvalid = maxMinutes.trim() !== '' && !(Number.isInteger(Number(maxMinutes)) && Number(maxMinutes) >= 1 && Number(maxMinutes) <= 600);

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(breakTypeBody({ name, paid, maxMinutes }, !!c), { onSuccess: props.onDone });
  }

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ mt: 2 }}>
      <ErrorAlert error={save.error} />
      <Stack spacing={2}>
        <TextField label={translate('Tür adı')} value={name} onChange={(e) => setName(e.target.value)} placeholder={translate('Örn. Yemek, Çay')} slotProps={{ htmlInput: { maxLength: 40 } }} required />
        <TextField
          label={translate('Uzun mola sınırı (dk)')}
          value={maxMinutes}
          onChange={(e) => setMax(e.target.value)}
          error={maxInvalid}
          helperText={maxInvalid ? translate('1 ile 600 arasında bir sayı girin.') : translate('Boşsa 30 dk.')}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
        />
        <FormControlLabel control={<Checkbox checked={paid} onChange={(e) => setPaid(e.target.checked)} />} label={translate('Ücretli mola (çalışma süresinden düşülmez)')} />
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={props.onDone} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim() || maxInvalid}>
            {translate('Türü kaydet')}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}
