/**
 * İşlem kuralları (POS-4) — liste sekmeleri: indirim türleri ve sebepler.
 * Değişiklikler anında kaydedilir (taslak yok); silme yerine arşiv.
 */
import AddIcon from '@mui/icons-material/Add';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import {
  Alert,
  Autocomplete,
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
  type Theme,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { type FormEvent, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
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
import { STOCK_PATHS } from '../../../lib/stock';

const fold = (s: string) => s.trim().toLocaleLowerCase('tr');
const bySort = <T extends { sortOrder: number; name: string }>(a: T, b: T) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'tr');

// ---- İndirim türleri ----

const SCOPE_HINT: Record<DiscountScope, string> = {
  ANY: 'Satış ekranında hem tek kaleme hem adisyonun tamamına uygulanabilir.',
  LINE: 'Yalnız seçilen kaleme uygulanır (ör. "Kusurlu ürün %20").',
  TICKET: 'Yalnız adisyonun tamamına uygulanır (ör. "Personel yemeği %50").',
};

/** Değer + üst sınır: "%10 · en çok ₺50,00". */
const valueText = (d: OpsDiscount) => `${discountValueText(d)}${d.type === 'PERCENT' && d.maxAmount ? ` · en çok ${fmtMoney(d.maxAmount)}` : ''}`;

export function DiscountsTab({ data }: { data: OpsAdmin }) {
  const ds = useDs();
  // Altı sütunlu tablo lg altında sığmaz: kart görünümü.
  const narrow = useMediaQuery((t: Theme) => t.breakpoints.down('lg'));
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<OpsDiscount | 'new' | null>(null);
  const [archiving, setArchiving] = useState<OpsDiscount | null>(null);
  const patch = useAccountMutation((api, v: { id: string; body: Record<string, unknown> }) => api.patch(`/pos/ops/discounts/${v.id}`, v.body), POS_OPS_INVALIDATE);
  const [sort, setSort] = useState('default');
  const typeLabel = (d: OpsDiscount) => d.type === 'PERCENT' ? 'Yüzde' : 'Tutar';
  const all = [...data.discounts].sort((a, b) => {
    if (sort === 'default') return bySort(a, b);
    const type = sort.startsWith('type') ? typeLabel(a).localeCompare(typeLabel(b), 'tr') : 0;
    return (sort.endsWith('Desc') ? -1 : 1) * (type || a.name.localeCompare(b.name, 'tr'));
  });
  const live = all.filter((d) => !d.archived);
  const archived = all.filter((d) => d.archived);
  const roleName = new Map((data.roles ?? []).map((r) => [r.id, r.name]));

  const limits = (d: OpsDiscount) => {
    const parts: string[] = [];
    if (d.noteRequired) parts.push('Açıklama zorunlu');
    if (d.roleIds?.length) parts.push(`Yalnız ${d.roleIds.map((id) => roleName.get(id) ?? 'silinmiş rol').join(', ')}`);
    return parts.length ? parts.join(' · ') : '—';
  };
  const usageText = (d: OpsDiscount) => (d.usage ? (d.usage.count ? `${d.usage.count.toLocaleString('tr-TR')} kez · ${fmtMoney(d.usage.amount)}` : 'Kullanılmadı') : '—');
  const activeSwitch = (d: OpsDiscount) => (
    <FormControlLabel
      control={<Switch checked={d.active !== false} disabled={patch.isPending} onChange={(e) => patch.mutate({ id: d.id, body: { active: e.target.checked } })} slotProps={{ input: { 'aria-label': `${d.name}: aktif` } }} />}
      label={d.active !== false ? 'Aktif' : 'Pasif'}
      sx={{ mr: 0, minHeight: 44 }}
    />
  );
  const actions = (d: OpsDiscount) => (
    <Stack direction="row" spacing={0.5} justifyContent={narrow ? 'flex-start' : 'flex-end'} alignItems="center" flexWrap="wrap" useFlexGap>
      {d.archived ? (
        <Button disabled={patch.isPending} onClick={() => patch.mutate({ id: d.id, body: { archived: false } })} aria-label={`${d.name} indirimini arşivden çıkar`} sx={{ minHeight: 44 }}>
          Arşivden çıkar
        </Button>
      ) : (
        <>
          {activeSwitch(d)}
          <Button onClick={() => setEditing(d)} aria-label={`${d.name} indirimini düzenle`} sx={{ minHeight: 44 }}>
            Düzenle
          </Button>
          <Button
            color="error"
            onClick={() => {
              patch.reset();
              setArchiving(d);
            }}
            aria-label={`${d.name} indirimini arşivle`}
            sx={{ minHeight: 44 }}
          >
            Arşivle
          </Button>
        </>
      )}
    </Stack>
  );

  const list = (rows: OpsDiscount[], label: string) =>
    narrow ? (
      <Stack component="ul" spacing={1} aria-label={label} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {rows.map((d) => (
          <Card key={d.id} component="li" variant="outlined" aria-label={d.name} sx={{ p: 1.5, opacity: d.active === false ? 0.75 : 1 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
              <Typography fontWeight={600}>{d.name}</Typography>
              <Typography fontWeight={600} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {valueText(d)}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {DISCOUNT_SCOPE_LABEL[d.scope]} · {limits(d)}
            </Typography>
            <Typography variant="body2" sx={{ color: ds.ink2 }}>
              Son 30 gün: {usageText(d)}
            </Typography>
            {actions(d)}
          </Card>
        ))}
      </Stack>
    ) : (
      <TableContainer>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>Ad</TableCell>
              <TableCell align="right">Değer</TableCell>
              <TableCell>Kapsam</TableCell>
              <TableCell>Kısıtlar</TableCell>
              <TableCell align="right">Son 30 gün</TableCell>
              <TableCell align="right">İşlemler</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((d) => (
              <TableRow key={d.id} sx={d.active === false ? { opacity: 0.75 } : undefined}>
                <TableCell sx={{ fontWeight: 600 }}>
                  {d.name}
                  {d.active === false && !d.archived && (
                    <Box component="span" sx={{ ml: 1 }}>
                      <StatusBadge status="behind" label="Pasif" />
                    </Box>
                  )}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {valueText(d)}
                </TableCell>
                <TableCell>{DISCOUNT_SCOPE_LABEL[d.scope]}</TableCell>
                <TableCell>{limits(d)}</TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {usageText(d)}
                </TableCell>
                <TableCell align="right">{actions(d)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    );

  return (
    <SectionCard
      title="İndirim türleri"
      subtitle="Satış ekranında tek dokunuşla uygulanan hazır indirimler. Kapsam, üst sınır, açıklama zorunluluğu ve rol kısıtıyla nerede, ne kadar ve kimin uygulayacağını belirleyin."
      action={
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
          İndirim türü ekle
        </Button>
      }
    >
      {data.policy.onlyDefinedDiscounts && (
        <Alert severity="info" sx={{ mb: 2 }}>
          "Yalnız tanımlı indirimler" açık: satış ekranında elle indirim girilemez, yalnız buradaki aktif türler kullanılır.
        </Alert>
      )}
      <ErrorAlert error={archiving ? null : patch.error} />
      <TextField select size="small" label="İndirim sırası" value={sort} onChange={e => setSort(e.target.value)} sx={{ minWidth: 200, mr: 2, mb: 1 }}>
        <MenuItem value="default">Varsayılan sıra</MenuItem>
        <MenuItem value="name">Ad A–Z</MenuItem>
        <MenuItem value="nameDesc">Ad Z–A</MenuItem>
        <MenuItem value="type">Tür · önce tutar</MenuItem>
        <MenuItem value="typeDesc">Tür · önce yüzde</MenuItem>
      </TextField>
      <FormControlLabel control={<Switch checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={`Arşivi göster${archived.length ? ` (${archived.length})` : ''}`} sx={{ mb: 1, minHeight: 44 }} />
      {live.length === 0 ? (
        <EmptyState
          title="Henüz indirim türü yok"
          text='Örneğin "Öğrenci %10", "Personel yemeği %50" ya da "Kusurlu ürün 20 ₺". Personel indirim yaparken listeden seçer; sebep olarak türün adı yazılır.'
        />
      ) : (
        list(live, 'İndirim türleri')
      )}
      <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 1 }}>
        Son 30 günün sayacı uygulama anındaki tutarları toplar. Kaldırılan ve değiştirilen indirimler de sayılır.
        Net indirim için indirim raporuna bakın.
        Pasif tür satış ekranında görünmez ama listede kalır. Rol kısıtlı türü listede olmayan bir rol seçerse işlem yöneticinin onayına düşer.
      </Typography>
      {showArchived && (
        <Box sx={{ mt: 2 }}>
          <Typography component="h3" sx={{ fontWeight: 700, fontSize: 15, mb: 1 }}>
            Arşivdeki indirim türleri
          </Typography>
          {archived.length === 0 ? <EmptyState title="Arşivde indirim türü yok" /> : list(archived, 'Arşivdeki indirim türleri')}
        </Box>
      )}
      {editing && <DiscountDialog data={data} discount={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title="İndirim türünü arşivle"
        text={archiving ? `${archiving.name} arşivlensin mi? Satış ekranında artık seçilemez; geçmiş adisyonlardaki indirimler değişmez. "Arşivi göster" ile görüp arşivden çıkarabilirsiniz.` : ''}
        confirmLabel="Arşivle"
        danger
        busy={patch.isPending}
        error={patch.error}
        onClose={() => setArchiving(null)}
        onConfirm={() => archiving && patch.mutate({ id: archiving.id, body: { archived: true } }, { onSuccess: () => setArchiving(null) })}
      />
    </SectionCard>
  );
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

function DiscountDialog({ data, discount, onClose }: { data: OpsAdmin; discount: OpsDiscount | null; onClose(): void }) {
  const [name, setName] = useState(discount?.name ?? '');
  const [type, setType] = useState<OpsDiscountType>(discount?.type ?? 'PERCENT');
  const [value, setValue] = useState(discount ? (discount.type === 'PERCENT' ? bpInput(discount.value) : kurusInput(discount.value)) : '');
  const [scope, setScope] = useState<DiscountScope>(discount?.scope ?? 'ANY');
  const [maxText, setMaxText] = useState(discount?.maxAmount ? kurusInput(discount.maxAmount) : '');
  const [noteRequired, setNoteRequired] = useState(discount?.noteRequired ?? false);
  const [roleIds, setRoleIds] = useState<string[]>(discount?.roleIds ?? []);
  const [active, setActive] = useState(discount?.active !== false);
  const [tried, setTried] = useState(false);
  const roles = data.roles ?? [];
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (discount ? api.patch(`/pos/ops/discounts/${discount.id}`, body) : api.post('/pos/ops/discounts', { businessId: data.business.id, ...body })),
    POS_OPS_INVALIDATE,
  );
  const parsed = type === 'PERCENT' ? bpOf(value) : kurusOf(value);
  const amount = parsed && parsed > 0 ? parsed : null;
  const maxAmount = type === 'PERCENT' && maxText.trim() ? kurusOf(maxText) : null;
  const badMax = type === 'PERCENT' && !!maxText.trim() && !(maxAmount && maxAmount > 0);
  const clash = data.discounts.some((d) => !d.archived && d.id !== discount?.id && fold(d.name) === fold(name));
  const problem = !name.trim()
    ? 'İndirimin adını yazın.'
    : clash
      ? `"${name.trim()}" adında bir indirim türü zaten var.`
      : amount === null
        ? type === 'PERCENT'
          ? 'Yüzdeyi yazın (ör. 10 ya da 12,5; en çok 100).'
          : 'Tutarı TL olarak yazın (ör. 20 ya da 17,50).'
        : badMax
          ? 'Üst sınırı TL olarak yazın (ör. 50; boş = sınırsız).'
          : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem || amount === null) return;
    const body: Record<string, unknown> = { name: name.trim(), type, value: amount, scope, maxAmount, noteRequired, roleIds, active };
    if (discount) {
      // Yalnız değişen alanlar.
      if (body.name === discount.name) delete body.name;
      if (type === discount.type && amount === discount.value) {
        delete body.type;
        delete body.value;
      }
      if (scope === discount.scope) delete body.scope;
      if (maxAmount === (discount.maxAmount ?? null)) delete body.maxAmount;
      if (noteRequired === (discount.noteRequired ?? false)) delete body.noteRequired;
      if (sameIds(roleIds, discount.roleIds ?? [])) delete body.roleIds;
      if (active === (discount.active !== false)) delete body.active;
      if (!Object.keys(body).length) return onClose();
    }
    save.mutate(body, { onSuccess: onClose });
  };
  const chosen = roles.filter((r) => roleIds.includes(r.id));
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-discount-title">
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
            {type === 'PERCENT' && (
              <TextField
                label="Üst sınır"
                value={maxText}
                onChange={(e) => setMaxText(e.target.value)}
                error={badMax}
                helperText="Yüzde indirim tek seferde bu tutarı geçmez (ör. %50 ama en çok ₺100). Boş: sınırsız."
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }}
              />
            )}
            <TextField select label="Kapsam" value={scope} onChange={(e) => setScope(e.target.value as DiscountScope)} helperText={SCOPE_HINT[scope]}>
              {(Object.keys(DISCOUNT_SCOPE_LABEL) as DiscountScope[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {DISCOUNT_SCOPE_LABEL[k]}
                </MenuItem>
              ))}
            </TextField>
            <Autocomplete
              multiple
              options={roles}
              value={chosen}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disableCloseOnSelect
              filterSelectedOptions
              onChange={(_, v) => setRoleIds(v.map((r) => r.id))}
              noOptionsText="Rol yok"
              renderInput={(params) => (
                <TextField {...params} label="Uygulayabilecek roller" helperText="Boş: herkes. Listede olmayan rol bu türü seçerse yöneticinin onayı gerekir." slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': 'Uygulayabilecek roller' } }} />
              )}
            />
            <FormControlLabel control={<Switch checked={noteRequired} onChange={(e) => setNoteRequired(e.target.checked)} />} label="Açıklama zorunlu" />
            <FormControlLabel control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />} label="Aktif (satış ekranında görünür)" />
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
  // POS-4b: zayi nedenleri stoktaki zayi nedenleriyle ortak; açıklama zorunluluğu stokta tanımlıdır.
  const stock = data.reasonSources?.[kind] === 'STOCK' || own.some((r) => r.source === 'STOCK');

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
      {stock && (
        <Alert severity="info">
          Stoktaki zayi nedenleriyle ortak: burada yaptığınız değişiklik stok zayi kayıtlarında da geçerlidir; satış ekranında zayi edilen ürün stoktan bu nedenle düşülür.{' '}
          <Box component={RouterLink} to={STOCK_PATHS.wastes} sx={{ color: 'inherit', fontWeight: 600 }}>
            Stok zayi kayıtları
          </Box>
        </Alert>
      )}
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
                {r.builtin && <StatusBadge status="ontrack" label="Yerleşik" />}
              </Stack>
              <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pl: { xs: 0.5, sm: 0 } }}>
                {stock ? (
                  r.needsNote && <StatusBadge status="info" label="Açıklama ister" />
                ) : (
                  <FormControlLabel
                    control={<Switch size="small" checked={r.needsNote} disabled={busy} onChange={(e) => patch.mutate({ id: r.id, body: { needsNote: e.target.checked } })} slotProps={{ input: { 'aria-label': `${r.name}: açıklama ister` } }} />}
                    label="Açıklama ister"
                    sx={{ mr: 1, '& .MuiFormControlLabel-label': { fontSize: 13 } }}
                  />
                )}
                <Button size="small" disabled={busy || !!r.builtin} onClick={() => setEditing(r)} aria-label={`${r.name} sebebini yeniden adlandır`}>
                  Adını değiştir
                </Button>
                <Tooltip title={r.builtin ? 'Yerleşik neden arşivlenemez.' : stock && own.length === 1 ? 'Son açık neden arşivlenemez.' : ''}>
                  <span>
                    <Button
                      size="small"
                      color="error"
                      disabled={busy || !!r.builtin || (stock && own.length === 1)}
                      onClick={() => patch.mutate({ id: r.id, body: { archived: true } })}
                      aria-label={`${r.name} sebebini arşivle`}
                    >
                      Arşivle
                    </Button>
                  </span>
                </Tooltip>
              </Stack>
            </Stack>
          ))}
        </Stack>
      )}
      {own.length === 1 && !stock && (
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
          {!stock && <FormControlLabel control={<Checkbox checked={newNote} disabled={busy} onChange={(e) => setNewNote(e.target.checked)} />} label="Açıklama istesin" sx={{ mt: { sm: '2px' } }} />}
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
