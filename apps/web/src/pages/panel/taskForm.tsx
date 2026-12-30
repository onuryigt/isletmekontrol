/**
 * Görev ve tekrarlı görev formlarının ortak parçaları (43. aşama): hedef
 * seçimi (ekip, bireysel, rol tabanlı), kontrol listesi düzenleyicisi
 * (madde başına fotoğraf, havuzdan ekleme, şablondan doldurma) ve bayraklar.
 */
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActiveOutlined';
import NotificationsOffIcon from '@mui/icons-material/NotificationsOffOutlined';
import PhotoCameraIcon from '@mui/icons-material/PhotoCameraOutlined';
import {
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { memo, useMemo, useState } from 'react';

import type { StaffPerson, TaskItemDef, TaskRoleOption, TaskTargetKind, TaskTemplate } from '../../api/types';
import { useTaskPoolItems, useTaskTemplates } from '../../lib/queries';
import { t as translate } from '../../i18n';

// ---------------------------------------------------------------------------
// Hedef
// ---------------------------------------------------------------------------

export interface TargetValue {
  kind: TaskTargetKind;
  /** Seçilen kişiler; değer: bildirim gitsin mi. */
  people: Record<string, boolean>;
  /** Seçilen roller; değer: bildirim gitsin mi. */
  roles: Record<string, boolean>;
}

export const emptyTarget = (): TargetValue => ({ kind: 'TEAM', people: {}, roles: {} });

export function targetFrom(src: {
  targetKind?: TaskTargetKind;
  assigneeId?: string | null;
  assignees?: { membershipId: string; notify: boolean }[];
  roles?: { roleId: string; notify: boolean }[];
  roleIds?: string[];
}): TargetValue {
  const people: Record<string, boolean> = {};
  for (const a of src.assignees ?? []) people[a.membershipId] = a.notify;
  if (!src.assignees?.length && src.assigneeId) people[src.assigneeId] = true;
  const roles: Record<string, boolean> = {};
  for (const r of src.roles ?? []) roles[r.roleId] = r.notify;
  if (!src.roles?.length) for (const id of src.roleIds ?? []) roles[id] = true;
  const kind = src.targetKind ?? (Object.keys(people).length ? 'PERSON' : Object.keys(roles).length ? 'ROLE' : 'TEAM');
  return { kind, people, roles };
}

/** İstek gövdesine eklenecek hedef alanları. Ekip görevi alan göndermez (sunucunun varsayılanı). */
export function targetBody(v: TargetValue): Record<string, unknown> {
  if (v.kind === 'PERSON') return { targetKind: 'PERSON', assignees: Object.entries(v.people).map(([membershipId, notify]) => ({ membershipId, notify })) };
  if (v.kind === 'ROLE') return { targetKind: 'ROLE', roles: Object.entries(v.roles).map(([roleId, notify]) => ({ roleId, notify })) };
  return {};
}

export function targetInvalid(v: TargetValue): boolean {
  return (v.kind === 'PERSON' && Object.keys(v.people).length === 0) || (v.kind === 'ROLE' && Object.keys(v.roles).length === 0);
}

function PickRow(props: { label: string; caption?: string; checked: boolean; notify: boolean; urgent: boolean; onToggle(): void; onNotify(): void }) {
  return (
    <Stack direction="row" alignItems="center" sx={{ px: 0.5 }}>
      <FormControlLabel
        sx={{ flex: 1, mr: 0 }}
        control={<Checkbox size="small" checked={props.checked} onChange={props.onToggle} />}
        label={
          <span>
            {props.label}
            {props.caption && (
              <Typography component="span" variant="caption" color="text.secondary">
                {` · ${props.caption}`}
              </Typography>
            )}
          </span>
        }
      />
      {props.checked && (
        <Tooltip title={props.urgent ? translate('Acil görev herkese bildirilir') : props.notify ? translate('Bildirim gidecek') : translate('Bildirim gitmeyecek')}>
          <span>
            <IconButton
              size="small"
              disabled={props.urgent}
              aria-label={translate('{label} bildirim', { label: props.label })}
              aria-pressed={props.notify || props.urgent}
              onClick={props.onNotify}
            >
              {props.notify || props.urgent ? <NotificationsActiveIcon fontSize="small" color="primary" /> : <NotificationsOffIcon fontSize="small" />}
            </IconButton>
          </span>
        </Tooltip>
      )}
    </Stack>
  );
}

/** Hedef seçimi: ekip görevi, bireysel (kişi başına bildirim seçimi) ya da rol tabanlı. */
export const TargetFields = memo(function TargetFields(props: {
  value: TargetValue;
  onChange(v: TargetValue): void;
  staff: StaffPerson[];
  roles: TaskRoleOption[];
  urgent: boolean;
  /** Seçilebilecek hedef türleri (düzenlemede kısıtlanır). Verilmezse hepsi. */
  kinds?: TaskTargetKind[];
}) {
  const { value, onChange, staff } = props;
  const kinds = props.kinds ?? ['TEAM', 'PERSON', 'ROLE'];
  // Rol listesi gelmediyse şubede çalışanların rollerinden çıkarılır.
  const roles = useMemo(() => {
    const map = new Map<string, string>(props.roles.map((r) => [r.id, r.name]));
    for (const p of staff) if (p.roleId && !map.has(p.roleId)) map.set(p.roleId, p.roleName);
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }, [props.roles, staff]);
  const toggle = (key: 'people' | 'roles', id: string) => {
    const next = { ...value[key] };
    if (id in next) delete next[id];
    else next[id] = true;
    onChange({ ...value, [key]: next });
  };
  const notify = (key: 'people' | 'roles', id: string) => onChange({ ...value, [key]: { ...value[key], [id]: !value[key][id] } });
  const selectedPeople = Object.keys(value.people).length;
  const reached = staff.filter((p) => p.roleId && p.roleId in value.roles).length;

  return (
    <div>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
        {translate('Kim yapacak?')}
      </Typography>
      <ToggleButtonGroup exclusive size="small" value={value.kind} onChange={(_, v) => v && onChange({ ...value, kind: v })} aria-label={translate('Hedef')}>
        {kinds.includes('TEAM') && <ToggleButton value="TEAM">{translate('Ekip görevi')}</ToggleButton>}
        {kinds.includes('PERSON') && <ToggleButton value="PERSON">{translate('Bireysel')}</ToggleButton>}
        {kinds.includes('ROLE') && <ToggleButton value="ROLE">{translate('Rol tabanlı')}</ToggleButton>}
      </ToggleButtonGroup>
      {value.kind === 'TEAM' && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
          {translate('Şubede çalışan herkes görür; biri tamamlayınca görev kapanır.')}{props.urgent ? translate(' Acil olduğu için herkese bildirim gider.') : translate(' Bildirim gönderilmez.')}
        </Typography>
      )}
      {value.kind === 'PERSON' && (
        <Box role="group" aria-label={translate('Kişiler')} sx={{ mt: 1, border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 220, overflowY: 'auto', py: 0.5 }}>
          {staff.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
              {translate('Bu şubede çalışan kişi yok.')}
            </Typography>
          ) : (
            staff.map((p) => (
              <PickRow
                key={p.membershipId}
                label={p.fullName}
                caption={p.roleName}
                checked={p.membershipId in value.people}
                notify={value.people[p.membershipId] ?? true}
                urgent={props.urgent}
                onToggle={() => toggle('people', p.membershipId)}
                onNotify={() => notify('people', p.membershipId)}
              />
            ))
          )}
        </Box>
      )}
      {value.kind === 'PERSON' && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
            {selectedPeople > 1 ? translate('{selectedPeople} kişinin her birine ayrı görev açılır.', { selectedPeople }) : translate('Zil simgesiyle kişi başına bildirim seçilir.')}
          </Typography>
          {staff.length > 1 && (
            <Button
              size="small"
              onClick={() =>
                onChange({ ...value, people: selectedPeople === staff.length ? {} : Object.fromEntries(staff.map((p) => [p.membershipId, value.people[p.membershipId] ?? true])) })
              }
            >
              {selectedPeople === staff.length ? translate('Seçimi kaldır') : translate('Tümünü seç')}
            </Button>
          )}
        </Stack>
      )}
      {value.kind === 'ROLE' && (
        <>
          <Box role="group" aria-label={translate('Roller')} sx={{ mt: 1, border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 220, overflowY: 'auto', py: 0.5 }}>
            {roles.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
                {translate('Rol bulunamadı.')}
              </Typography>
            ) : (
              roles.map((r) => {
                const count = staff.filter((p) => p.roleId === r.id).length;
                return (
                  <PickRow
                    key={r.id}
                    label={r.name}
                    caption={translate('bu şubede {count} kişi', { count })}
                    checked={r.id in value.roles}
                    notify={value.roles[r.id] ?? true}
                    urgent={props.urgent}
                    onToggle={() => toggle('roles', r.id)}
                    onNotify={() => notify('roles', r.id)}
                  />
                );
              })
            )}
          </Box>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            {Object.keys(value.roles).length ? translate('Seçilen rolleri taşıyan, bu şubede çalışan herkes görür (şu an {reached} kişi). Role sonradan giren kişi de görür.', { reached }) : translate('Seçilen rolleri taşıyan, bu şubede çalışan herkes görür. Role sonradan giren kişi de görür.')}
          </Typography>
        </>
      )}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Kontrol listesi
// ---------------------------------------------------------------------------

export interface ChecklistValue {
  /** Her satır bir madde. */
  text: string;
  /** Fotoğraf istenen maddelerin metinleri. */
  photo: string[];
}

export const checklistLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export const checklistFrom = (items: { text: string; photoRequired?: boolean }[]): ChecklistValue => ({
  text: items.map((i) => i.text).join('\n'),
  photo: items.filter((i) => i.photoRequired).map((i) => i.text),
});

/** Maddeler: hiçbiri fotoğraf istemiyorsa düz metin listesi, yoksa nesne listesi. */
export function checklistBody(v: ChecklistValue): string[] | TaskItemDef[] {
  const lines = checklistLines(v.text);
  if (!lines.some((l) => v.photo.includes(l))) return lines;
  return lines.map((text) => ({ text, photoRequired: v.photo.includes(text) }));
}

export interface TemplateFill {
  id: string;
  description: string | null;
  photoRequired: boolean;
  noteRequired: boolean;
  name: string;
}

/**
 * Kontrol listesi düzenleyicisi. Maddeler satır satır yazılır; yazılan her
 * madde altta listelenir ve kamera düğmesiyle "fotoğraf ister" yapılır.
 * Maddeler havuzdan eklenebilir, liste bir şablondan doldurulabilir.
 */
export const ChecklistFields = memo(function ChecklistFields(props: { value: ChecklistValue; onChange(v: ChecklistValue): void; library?: boolean; onTemplate?(t: TemplateFill): void }) {
  const { value, onChange } = props;
  const lines = checklistLines(value.text);
  const [poolOpen, setPoolOpen] = useState(false);
  const templates = useTaskTemplates(false, !!props.library);
  const togglePhoto = (text: string) => onChange({ ...value, photo: value.photo.includes(text) ? value.photo.filter((p) => p !== text) : [...value.photo, text] });

  function applyTemplate(t: TaskTemplate) {
    onChange(checklistFrom(t.items));
    props.onTemplate?.({ id: t.id, description: t.description, photoRequired: t.photoRequired, noteRequired: t.noteRequired, name: t.name });
  }

  return (
    <div>
      <TextField
        label={translate('Kontrol listesi')}
        value={value.text}
        onChange={(e) => onChange({ ...value, text: e.target.value })}
        multiline
        // Sabit yükseklik: uzun listede alan büyümek yerine kayar; maddeler altta ayrıca listelenir.
        rows={4}
        fullWidth
        helperText={translate('Her satır bir madde.')}
      />
      {props.library && (
        <Stack direction="row" spacing={1} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap alignItems="center">
          <Button size="small" onClick={() => setPoolOpen(true)}>
            {translate('Havuzdan ekle')}
          </Button>
          {(templates.data?.length ?? 0) > 0 && (
            <TextField
              select
              size="small"
              label={translate('Şablondan doldur')}
              value=""
              onChange={(e) => {
                const t = templates.data!.find((x) => x.id === e.target.value);
                if (t) applyTemplate(t);
              }}
              sx={{ minWidth: 200 }}
            >
              {templates.data!.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {translate('{ad} ({n} madde)', { ad: t.name, n: t.itemCount })}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
      )}
      {lines.length > 0 && (
        <Box role="group" aria-label={translate('Maddeler')} sx={{ mt: 1 }}>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 0.5 }}>
            {translate('Fotoğraf istenen maddeleri kamera düğmesiyle işaretleyin ({isaretli} / {toplam}).', { isaretli: lines.filter((l) => value.photo.includes(l)).length, toplam: lines.length })}
          </Typography>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            {lines.map((l, i) => {
              const on = value.photo.includes(l);
              return (
                <Chip
                  key={`${l}-${i}`}
                  size="small"
                  variant={on ? 'filled' : 'outlined'}
                  color={on ? 'primary' : 'default'}
                  icon={<PhotoCameraIcon />}
                  label={l}
                  onClick={() => togglePhoto(l)}
                  aria-pressed={on}
                  aria-label={(on ? translate('{madde} fotoğraf isteniyor', { madde: l }) : translate('{madde} fotoğraf istenmiyor', { madde: l }))}
                />
              );
            })}
          </Stack>
        </Box>
      )}
      {poolOpen && (
        <PoolPicker
          existing={lines}
          onClose={() => setPoolOpen(false)}
          onAdd={(items) => {
            const fresh = items.filter((i) => !lines.includes(i.text));
            onChange({
              text: [...lines, ...fresh.map((i) => i.text)].join('\n'),
              photo: [...value.photo, ...fresh.filter((i) => i.photoRequired).map((i) => i.text)],
            });
            setPoolOpen(false);
          }}
        />
      )}
    </div>
  );
});

/** Madde havuzundan seçim penceresi. */
function PoolPicker(props: { existing: string[]; onClose(): void; onAdd(items: TaskItemDef[]): void }) {
  const pool = useTaskPoolItems();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const rows = (pool.data ?? []).filter((i) => !q.trim() || `${i.text} ${i.category ?? ''}`.toLocaleLowerCase('tr').includes(q.trim().toLocaleLowerCase('tr')));
  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Havuzdan madde ekle')}</DialogTitle>
      <DialogContent>
        <TextField size="small" fullWidth placeholder={translate('Madde ara')} value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { 'aria-label': translate('Madde ara') } }} sx={{ mb: 1 }} />
        {pool.isPending ? (
          <Typography color="text.secondary">{translate('Yükleniyor…')}</Typography>
        ) : (pool.data ?? []).length === 0 ? (
          <Typography color="text.secondary">{translate('Madde havuzu boş. Görevler sayfasındaki "Şablonlar ve madde havuzu" bölümünden madde ekleyebilirsiniz.')}</Typography>
        ) : rows.length === 0 ? (
          <Typography color="text.secondary">{translate('Aramaya uyan madde yok.')}</Typography>
        ) : (
          rows.map((i) => {
            const already = props.existing.includes(i.text);
            return (
              <FormControlLabel
                key={i.id}
                sx={{ display: 'flex' }}
                control={
                  <Checkbox
                    size="small"
                    disabled={already}
                    checked={already || picked.includes(i.id)}
                    onChange={() => setPicked((p) => (p.includes(i.id) ? p.filter((x) => x !== i.id) : [...p, i.id]))}
                  />
                }
                label={
                  <span>
                    {i.text}
                    <Typography component="span" variant="caption" color="text.secondary">
                      {[i.category, i.photoRequired && translate('fotoğraf ister'), already && translate('listede')].filter(Boolean).map((x) => ` · ${x}`)}
                    </Typography>
                  </span>
                }
              />
            );
          })
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>{translate('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={picked.length === 0}
          onClick={() => props.onAdd((pool.data ?? []).filter((i) => picked.includes(i.id)).map((i) => ({ text: i.text, photoRequired: i.photoRequired })))}
        >
          {picked.length ? translate('{n} madde ekle', { n: picked.length }) : translate('Ekle')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Bayraklar
// ---------------------------------------------------------------------------

export interface FlagValue {
  photoRequired: boolean;
  noteRequired: boolean;
  urgent: boolean;
}

/** İstek gövdesi: fotoğraf her zaman, diğerleri yalnızca açıksa (ya da düzenlemede) gönderilir. */
export function flagBody(v: FlagValue, editing: boolean): Record<string, boolean> {
  return {
    photoRequired: v.photoRequired,
    ...(editing || v.noteRequired ? { noteRequired: v.noteRequired } : {}),
    ...(editing || v.urgent ? { urgent: v.urgent } : {}),
  };
}

export const FlagFields = memo(function FlagFields({ value, onChange }: { value: FlagValue; onChange(v: FlagValue): void }) {
  return (
    <Stack>
      <FormControlLabel control={<Switch checked={value.photoRequired} onChange={(e) => onChange({ ...value, photoRequired: e.target.checked })} />} label={translate('Tamamlarken fotoğraf iste')} />
      <FormControlLabel control={<Switch checked={value.noteRequired} onChange={(e) => onChange({ ...value, noteRequired: e.target.checked })} />} label={translate('Tamamlarken açıklama iste')} />
      <FormControlLabel
        control={<Switch color="error" checked={value.urgent} onChange={(e) => onChange({ ...value, urgent: e.target.checked })} />}
        label={translate('Acil görev: hedefteki herkese hemen bildir')}
      />
    </Stack>
  );
});

// ---------------------------------------------------------------------------
// Hafif metin alanı
// ---------------------------------------------------------------------------

/**
 * Yalnızca kendi değeri değişince yeniden çizilen metin alanı. Formlar uzun
 * olduğundan her tuşta bütün alanların yeniden çizilmesini önler; `onValue`
 * olarak durum ayarlayıcısı (ör. `setTitle`) verilmelidir.
 */
export const TextInput = memo(function TextInput(props: {
  label: string;
  value: string;
  onValue(v: string): void;
  type?: 'text' | 'time' | 'date' | 'datetime-local';
  multiline?: boolean;
  minRows?: number;
  required?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  helperText?: string;
  error?: boolean;
  flex?: boolean;
}) {
  return (
    <TextField
      label={props.label}
      type={props.type}
      value={props.value}
      onChange={(e) => props.onValue(e.target.value)}
      multiline={props.multiline}
      minRows={props.minRows}
      required={props.required}
      autoFocus={props.autoFocus}
      placeholder={props.placeholder}
      helperText={props.helperText}
      error={props.error}
      slotProps={props.type && props.type !== 'text' ? { inputLabel: { shrink: true } } : undefined}
      sx={props.flex ? { flex: 1 } : undefined}
    />
  );
});
