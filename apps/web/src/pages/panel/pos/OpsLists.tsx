/**
 * İşlem kuralları (POS-4) — liste sekmeleri: indirim türleri ve sebepler.
 * Değişiklikler anında kaydedilir (taslak yok); silme yerine arşiv.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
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
  Tooltip,
  Typography,
} from '@mui/material';
import { type FormEvent, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert } from '../../../components/common';
import { ArchiveToggle, type ArchiveView } from '../../../components/table/ArchiveToggle';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import {
  bpInput,
  bpOf,
  DISCOUNT_SCOPE_LABEL,
  type DiscountScope,
  discountValueText,
  kurusInput,
  kurusOf,
  type OpsAdmin,
  type OpsDiscount,
  type OpsDiscountType,
  type OpsReason,
  POS_OPS_INVALIDATE,
  type ReasonKindKey,
} from '../../../lib/posOps';
import { POS_PATHS } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useNarrow } from './common';

const fold = (s: string) => s.trim().toLocaleLowerCase('tr');
const bySort = <T extends { sortOrder: number; name: string }>(a: T, b: T) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'tr');

// ---- İndirim türleri ----

const SCOPE_HINT: Record<DiscountScope, string> = {
  ANY: 'Satış ekranında hem tek kaleme hem adisyonun tamamına uygulanabilir.',
  LINE: 'Yalnız seçilen kaleme uygulanır (ör. "Kusurlu ürün %20").',
  TICKET: 'Yalnız adisyonun tamamına uygulanır (ör. "Personel yemeği %50").',
};

export function DiscountsTab({ data }: { data: OpsAdmin }) {
  const narrow = useNarrow();
  const [view, setView] = useState<ArchiveView>('active');
  const [editing, setEditing] = useState<OpsDiscount | 'new' | null>(null);
  const [archiving, setArchiving] = useState<OpsDiscount | null>(null);
  const archive = useAccountMutation((api, v: { id: string; archived: boolean }) => api.patch(`/pos/ops/discounts/${v.id}`, { archived: v.archived }), POS_OPS_INVALIDATE);
  const all = [...data.discounts].sort(bySort);
  const rows = all.filter((d) => d.archived === (view === 'archived'));

  const actions = (d: OpsDiscount) => (
    <Stack direction="row" spacing={0.5} justifyContent={narrow ? 'flex-start' : 'flex-end'}>
      {d.archived ? (
        <Button size="small" disabled={archive.isPending} onClick={() => archive.mutate({ id: d.id, archived: false })} aria-label={`${d.name} indirimini arşivden geri al`}>
          Geri al
        </Button>
      ) : (
        <>
          <Button size="small" onClick={() => setEditing(d)} aria-label={`${d.name} indirimini düzenle`}>
            Düzenle
          </Button>
          <Button
            size="small"
            color="error"
            onClick={() => {
              archive.reset();
              setArchiving(d);
            }}
            aria-label={`${d.name} indirimini arşivle`}
          >
            Arşivle
          </Button>
        </>
      )}
    </Stack>
  );

  return (
    <SectionCard
      title="İndirim türleri"
      subtitle="Satış ekranında tek dokunuşla uygulanan hazır indirimler. Kapsamla bir indirimin yalnız kaleme ya da yalnız adisyonun tamamına uygulanmasını sağlayabilirsiniz."
      action={
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
          İndirim türü ekle
        </Button>
      }
    >
      {data.policy.onlyDefinedDiscounts && (
        <Alert severity="info" sx={{ mb: 2 }}>
          "Yalnız tanımlı indirimler" açık: satış ekranında elle indirim girilemez, yalnız buradaki etkin türler kullanılır.
        </Alert>
      )}
      <ErrorAlert error={archiving ? null : archive.error} />
      <Box sx={{ mb: 1.5 }}>
        <ArchiveToggle value={view} onChange={setView} counts={{ active: all.filter((d) => !d.archived).length, archived: all.filter((d) => d.archived).length }} />
      </Box>
      {rows.length === 0 ? (
        <EmptyState
          title={view === 'archived' ? 'Arşivde indirim türü yok' : 'Henüz indirim türü yok'}
          text={view === 'archived' ? undefined : 'Örneğin "Öğrenci %10", "Personel yemeği %50" ya da "Kusurlu ürün 20 ₺". Personel indirim yaparken listeden seçer; sebep olarak türün adı yazılır.'}
        />
      ) : narrow ? (
        <Stack component="ul" spacing={1} aria-label="İndirim türleri" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {rows.map((d) => (
            <Card key={d.id} component="li" variant="outlined" aria-label={d.name} sx={{ p: 1.5 }}>
              <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
                <Typography fontWeight={600}>{d.name}</Typography>
                <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {discountValueText(d)}
                </Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {DISCOUNT_SCOPE_LABEL[d.scope]}
              </Typography>
              {actions(d)}
            </Card>
          ))}
        </Stack>
      ) : (
        <TableContainer>
          <Table size="small" aria-label="İndirim türleri">
            <TableHead>
              <TableRow>
                <TableCell>Ad</TableCell>
                <TableCell align="right">Değer</TableCell>
                <TableCell>Kapsam</TableCell>
                <TableCell align="right">İşlemler</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={d.id}>
                  <TableCell sx={{ fontWeight: 600 }}>{d.name}</TableCell>
                  <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {discountValueText(d)}
                  </TableCell>
                  <TableCell>{DISCOUNT_SCOPE_LABEL[d.scope]}</TableCell>
                  <TableCell align="right">{actions(d)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {editing && <DiscountDialog data={data} discount={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title="İndirim türünü arşivle"
        text={archiving ? `${archiving.name} arşivlensin mi? Satış ekranında artık seçilemez; geçmiş adisyonlardaki indirimler değişmez. İstediğiniz zaman arşivden geri alabilirsiniz.` : ''}
        confirmLabel="Arşivle"
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && archive.mutate({ id: archiving.id, archived: true }, { onSuccess: () => setArchiving(null) })}
      />
    </SectionCard>
  );
}

function DiscountDialog({ data, discount, onClose }: { data: OpsAdmin; discount: OpsDiscount | null; onClose(): void }) {
  const [name, setName] = useState(discount?.name ?? '');
  const [type, setType] = useState<OpsDiscountType>(discount?.type ?? 'PERCENT');
  const [value, setValue] = useState(discount ? (discount.type === 'PERCENT' ? bpInput(discount.value) : kurusInput(discount.value)) : '');
  const [scope, setScope] = useState<DiscountScope>(discount?.scope ?? 'ANY');
  const [tried, setTried] = useState(false);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (discount ? api.patch(`/pos/ops/discounts/${discount.id}`, body) : api.post('/pos/ops/discounts', { businessId: data.business.id, ...body })),
    POS_OPS_INVALIDATE,
  );
  const parsed = type === 'PERCENT' ? bpOf(value) : kurusOf(value);
  const amount = parsed && parsed > 0 ? parsed : null;
  const clash = data.discounts.some((d) => !d.archived && d.id !== discount?.id && fold(d.name) === fold(name));
  const problem = !name.trim()
    ? 'İndirimin adını yazın.'
    : clash
      ? `"${name.trim()}" adında bir indirim türü zaten var.`
      : amount === null
        ? type === 'PERCENT'
          ? 'Yüzdeyi yazın (ör. 10 ya da 12,5; en çok 100).'
          : 'Tutarı TL olarak yazın (ör. 20 ya da 17,50).'
        : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem || amount === null) return;
    const body: Record<string, unknown> = { name: name.trim(), type, value: amount, scope };
    if (discount) {
      // Yalnız değişen alanlar.
      if (body.name === discount.name) delete body.name;
      if (type === discount.type && amount === discount.value) {
        delete body.type;
        delete body.value;
      }
      if (scope === discount.scope) delete body.scope;
      if (!Object.keys(body).length) return onClose();
    }
    save.mutate(body, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-discount-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-discount-title">{discount ? 'İndirim türünü düzenle' : 'İndirim türü ekle'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField autoFocus label="Ad" value={name} onChange={(e) => setName(e.target.value)} required helperText="Satış ekranındaki düğmede ve raporlarda yazar. Ör. Öğrenci, Personel yemeği." slotProps={{ htmlInput: { maxLength: 80 } }} />
            <Stack direction="row" spacing={1.5}>
              <TextField
                select
                label="Tür"
                value={type}
                onChange={(e) => {
                  setType(e.target.value as OpsDiscountType);
                  setValue('');
                }}
                sx={{ flex: 1 }}
              >
                <MenuItem value="PERCENT">Yüzde</MenuItem>
                <MenuItem value="AMOUNT">Tutar</MenuItem>
              </TextField>
              <TextField
                label={type === 'PERCENT' ? 'Oran' : 'Tutar'}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                required
                error={tried && amount === null}
                slotProps={{
                  htmlInput: { inputMode: 'decimal', maxLength: 12 },
                  input: type === 'PERCENT' ? { startAdornment: <InputAdornment position="start">%</InputAdornment> } : { endAdornment: <InputAdornment position="end">₺</InputAdornment> },
                }}
                sx={{ flex: 1 }}
              />
            </Stack>
            <TextField select label="Kapsam" value={scope} onChange={(e) => setScope(e.target.value as DiscountScope)} helperText={SCOPE_HINT[scope]}>
              {(Object.keys(DISCOUNT_SCOPE_LABEL) as DiscountScope[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {DISCOUNT_SCOPE_LABEL[k]}
                </MenuItem>
              ))}
            </TextField>
            {tried && problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {discount ? 'Kaydet' : 'Ekle'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---- Sebepler ----

export function ReasonsTab({ data }: { data: OpsAdmin }) {
  const ds = useDs();
  const [kind, setKind] = useState<ReasonKindKey>(data.reasonKinds[0]?.key ?? 'VOID');
  const kinds = data.reasonKinds;
  const ownCount = (k: ReasonKindKey) => data.reasons.filter((r) => r.kind === k && !r.archived).length;
  return (
    <SectionCard
      title="Sebepler"
      subtitle="İkram, iptal, zayi, adisyon iptali, indirim ve fiyat değişikliğinde personel sebebi listeden seçer; serbest yazı kabul edilmez. Böylece raporlarda sebepler toplanabilir."
    >
      <Typography sx={{ fontSize: 13, color: ds.ink3, mb: 1.5 }}>
        Sebep seçimi her zaman zorunludur. "Açıklama ister" işaretli sebep (ör. Diğer) seçilince personelden kısa bir açıklama da istenir. Bir işlemde her sebep için açıklama istemek isterseniz{' '}
        <Box component={RouterLink} to={POS_PATHS.settings} sx={{ color: ds.accent }}>
          Ayarlar ve profiller
        </Box>{' '}
        sayfasındaki "İşlemler" bölümünü kullanın.
      </Typography>
      <Tabs value={kind} onChange={(_, v: ReasonKindKey) => setKind(v)} aria-label="Sebep türleri" variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        {kinds.map((k) => (
          <Tab key={k.key} value={k.key} label={`${k.label}${ownCount(k.key) ? ` (${ownCount(k.key)})` : ''}`} id={`pos-reason-tab-${k.key}`} aria-controls={`pos-reason-panel-${k.key}`} />
        ))}
      </Tabs>
      <Box role="tabpanel" id={`pos-reason-panel-${kind}`} aria-labelledby={`pos-reason-tab-${kind}`}>
        <ReasonKindPanel key={kind} data={data} kind={kind} label={kinds.find((k) => k.key === kind)?.label ?? kind} />
      </Box>
    </SectionCard>
  );
}

function ReasonKindPanel({ data, kind, label }: { data: OpsAdmin; kind: ReasonKindKey; label: string }) {
  const ds = useDs();
  const own = data.reasons.filter((r) => r.kind === kind && !r.archived).sort(bySort);
  const archived = data.reasons.filter((r) => r.kind === kind && r.archived).sort(bySort);
  const defaults = data.defaultReasons[kind] ?? [];
  const [newName, setNewName] = useState('');
  const [newNote, setNewNote] = useState(false);
  const [addProblem, setAddProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState<OpsReason | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const businessId = data.business.id;
  const copy = useAccountMutation((api, _: void) => api.post(`/pos/ops/reasons/defaults/${kind}?businessId=${encodeURIComponent(businessId)}`, {}), POS_OPS_INVALIDATE);
  const create = useAccountMutation((api, body: { name: string; needsNote: boolean }) => api.post('/pos/ops/reasons', { businessId, kind, ...body }), POS_OPS_INVALIDATE);
  const patch = useAccountMutation((api, v: { id: string; body: Record<string, unknown> }) => api.patch(`/pos/ops/reasons/${v.id}`, v.body), POS_OPS_INVALIDATE);
  const reorder = useAccountMutation(async (api, list: { id: string; sortOrder: number }[]) => {
    for (const x of list) await api.patch(`/pos/ops/reasons/${x.id}`, { sortOrder: x.sortOrder });
  }, POS_OPS_INVALIDATE);
  const busy = copy.isPending || create.isPending || patch.isPending || reorder.isPending;

  const add = (e: FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return setAddProblem('Sebebin adını yazın.');
    if (own.some((r) => fold(r.name) === fold(name))) return setAddProblem(`"${name}" bu listede zaten var.`);
    setAddProblem(null);
    create.mutate(
      { name, needsNote: newNote },
      {
        onSuccess: () => {
          setNewName('');
          setNewNote(false);
        },
      },
    );
  };

  const move = (index: number, dir: -1 | 1) => {
    const next = own.slice();
    const [x] = next.splice(index, 1);
    next.splice(index + dir, 0, x);
    reorder.mutate(next.map((r, i) => ({ id: r.id, sortOrder: i, before: r.sortOrder })).filter((r) => r.before !== r.sortOrder).map(({ id, sortOrder }) => ({ id, sortOrder })));
  };

  return (
    <Stack spacing={2}>
      <ErrorAlert error={copy.error ?? create.error ?? patch.error ?? reorder.error} />
      {own.length === 0 ? (
        <Box sx={{ border: `1px dashed ${ds.line2}`, borderRadius: 3, p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontWeight: 600 }}>Hazır liste</Typography>
                <StatusBadge status="info" label="Şu an satış ekranında bu liste kullanılıyor" />
              </Stack>
              <Typography sx={{ fontSize: 13, color: ds.ink3, mt: 0.5 }}>Kendi listenizi oluşturana kadar {label.toLocaleLowerCase('tr')} sebepleri bunlardır. Değiştirmek, sıralamak ya da açıklama istemek için listeyi kopyalayın.</Typography>
            </Box>
            <Button variant="contained" disabled={busy} onClick={() => copy.mutate()} sx={{ flexShrink: 0 }}>
              Düzenlemek için kopyala
            </Button>
          </Stack>
          <Box component="ol" aria-label={`${label}: hazır sebepler`} sx={{ m: 0, mt: 1.5, pl: 2.5, columns: { sm: 2 }, fontSize: 14 }}>
            {defaults.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </Box>
        </Box>
      ) : (
        <Stack component="ul" aria-label={`${label} sebepleri`} sx={{ listStyle: 'none', p: 0, m: 0, border: `1px solid ${ds.line}`, borderRadius: 3 }}>
          {own.map((r, i) => (
            <Stack
              key={r.id}
              component="li"
              aria-label={r.name}
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              justifyContent="space-between"
              alignItems={{ sm: 'center' }}
              sx={{ px: 1.5, py: 1, borderTop: i ? `1px solid ${ds.line}` : 0 }}
            >
              <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
                <Tooltip title="Yukarı taşı">
                  <span>
                    <IconButton size="small" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`${r.name} yukarı taşı`}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title="Aşağı taşı">
                  <span>
                    <IconButton size="small" disabled={busy || i === own.length - 1} onClick={() => move(i, 1)} aria-label={`${r.name} aşağı taşı`}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Typography sx={{ fontWeight: 600, ml: 0.5, overflowWrap: 'anywhere' }}>{r.name}</Typography>
              </Stack>
              <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pl: { xs: 0.5, sm: 0 } }}>
                <FormControlLabel
                  control={<Switch size="small" checked={r.needsNote} disabled={busy} onChange={(e) => patch.mutate({ id: r.id, body: { needsNote: e.target.checked } })} slotProps={{ input: { 'aria-label': `${r.name}: açıklama ister` } }} />}
                  label="Açıklama ister"
                  sx={{ mr: 1, '& .MuiFormControlLabel-label': { fontSize: 13 } }}
                />
                <Button size="small" disabled={busy} onClick={() => setEditing(r)} aria-label={`${r.name} sebebini yeniden adlandır`}>
                  Adını değiştir
                </Button>
                <Button size="small" color="error" disabled={busy} onClick={() => patch.mutate({ id: r.id, body: { archived: true } })} aria-label={`${r.name} sebebini arşivle`}>
                  Arşivle
                </Button>
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
      {own.length === 1 && (
        <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
          Son sebebi arşivlerseniz satış ekranı yeniden hazır listeyi kullanır.
        </Typography>
      )}

      <Box component="form" onSubmit={add} noValidate aria-label={`${label}: sebep ekle`}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}>
          <TextField
            size="small"
            label="Yeni sebep"
            value={newName}
            disabled={busy}
            onChange={(e) => {
              setNewName(e.target.value);
              setAddProblem(null);
            }}
            error={!!addProblem}
            helperText={addProblem ?? (own.length === 0 ? 'İlk sebebi eklediğinizde hazır liste yerine sizin listeniz kullanılır.' : ' ')}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            sx={{ flex: 1, minWidth: 0 }}
          />
          <FormControlLabel control={<Checkbox checked={newNote} disabled={busy} onChange={(e) => setNewNote(e.target.checked)} />} label="Açıklama istesin" sx={{ mt: { sm: '2px' } }} />
          <Button type="submit" variant="outlined" startIcon={<AddIcon />} disabled={busy} sx={{ mt: { sm: '2px' } }}>
            Ekle
          </Button>
        </Stack>
      </Box>

      {archived.length > 0 && (
        <Box>
          <Button size="small" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
            {showArchived ? 'Arşivdekileri gizle' : `Arşivdekileri göster (${archived.length})`}
          </Button>
          {showArchived && (
            <Stack component="ul" aria-label={`${label}: arşivdeki sebepler`} spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
              {archived.map((r) => (
                <Stack key={r.id} component="li" direction="row" spacing={1} alignItems="center" aria-label={r.name}>
                  <Typography sx={{ color: ds.ink3, textDecoration: 'line-through' }}>{r.name}</Typography>
                  <Button size="small" disabled={busy} onClick={() => patch.mutate({ id: r.id, body: { archived: false } })} aria-label={`${r.name} sebebini arşivden geri al`}>
                    Geri al
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
        </Box>
      )}
      {editing && <RenameDialog reason={editing} taken={own.filter((r) => r.id !== editing.id).map((r) => fold(r.name))} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

function RenameDialog({ reason, taken, onClose }: { reason: OpsReason; taken: string[]; onClose(): void }) {
  const [name, setName] = useState(reason.name);
  const save = useAccountMutation((api, body: { name: string }) => api.patch(`/pos/ops/reasons/${reason.id}`, body), POS_OPS_INVALIDATE);
  const problem = !name.trim() ? 'Sebebin adını yazın.' : taken.includes(fold(name)) ? `"${name.trim()}" bu listede zaten var.` : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    if (name.trim() === reason.name) return onClose();
    save.mutate({ name: name.trim() }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-reason-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-reason-title">Sebebi yeniden adlandır</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>Geçmiş işlemlerde eski ad kalır; yeni işlemlerde yeni ad yazılır.</DialogContentText>
          <TextField autoFocus fullWidth label="Ad" value={name} onChange={(e) => setName(e.target.value)} error={!!problem} helperText={problem ?? ' '} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <ErrorAlert error={save.error} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={!!problem || save.isPending}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
