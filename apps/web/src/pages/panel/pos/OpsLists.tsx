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
import { ReasonSuggestions } from './ReasonSuggestions';
import { CategoryRateFields, DiscountNameFields, rateOf, type RateRow, rateRows } from './DiscountScopeFields';
import { PART, withPart } from './common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtMoney, fmtNumber } from '../../../lib/format';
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
import { i18nPayload, type Lang } from '../../../lib/posCatalog';
import { STOCK_PATHS } from '../../../lib/stock';
import { t as translate, tx } from '../../../i18n';

const fold = (s: string) => s.trim().toLocaleLowerCase('tr');
const bySort = <T extends { sortOrder: number; name: string }>(a: T, b: T) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'tr');

// ---- İndirim türleri ----

const SCOPE_HINT: Record<DiscountScope, string> = {
  ANY: tx('Satış ekranında hem tek kaleme hem adisyonun tamamına uygulanabilir.'),
  LINE: tx('Yalnız seçilen kaleme uygulanır (ör. "Kusurlu ürün %20").'),
  TICKET: tx('Yalnız adisyonun tamamına uygulanır (ör. "Personel yemeği %50").'),
};

/** Değer + üst sınır: "%10 · en çok ₺50,00". */
const valueText = (d: OpsDiscount) => `${discountValueText(d)}${d.type === 'PERCENT' && d.maxAmount ? translate(' · en çok {tutar}', { tutar: fmtMoney(d.maxAmount) }) : ''}`;

export function DiscountsTab({ data }: { data: OpsAdmin }) {
  const ds = useDs();
  // Altı sütunlu tablo lg altında sığmaz: kart görünümü.
  const narrow = useMediaQuery((t: Theme) => t.breakpoints.down('lg'));
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<OpsDiscount | 'new' | null>(null);
  const [archiving, setArchiving] = useState<OpsDiscount | null>(null);
  const patch = useAccountMutation((api, v: { id: string; body: Record<string, unknown> }) => api.patch(`/pos/ops/discounts/${v.id}`, v.body), POS_OPS_INVALIDATE);
  const [sort, setSort] = useState('default');
  const typeLabel = (d: OpsDiscount) => d.type === 'PERCENT' ? translate('Yüzde') : translate('Tutar');
  const all = [...data.discounts].sort((a, b) => {
    if (sort === 'default') return bySort(a, b);
    const type = sort.startsWith('type') ? typeLabel(a).localeCompare(typeLabel(b), 'tr') : 0;
    return (sort.endsWith('Desc') ? -1 : 1) * (type || a.name.localeCompare(b.name, 'tr'));
  });
  const live = all.filter((d) => !d.archived);
  const archived = all.filter((d) => d.archived);
  const roleName = new Map((data.roles ?? []).map((r) => [r.id, r.name]));
  const branchName = new Map((data.branches ?? []).map((b) => [b.id, b.name]));

  const limits = (d: OpsDiscount) => {
    const parts: string[] = [];
    if (d.noteRequired) parts.push(translate('Açıklama zorunlu'));
    if (d.staffRequired) parts.push(translate('Çalışan seçimi zorunlu'));
    if (d.referenceRequired) parts.push(translate('Referans numarası zorunlu'));
    if (d.roleIds?.length) parts.push(translate('Yalnız {roller}', { roller: d.roleIds.map((id) => roleName.get(id) ?? translate('silinmiş rol')).join(', ') }));
    if (d.branchIds?.length) parts.push(translate('Yalnız {subeler}', { subeler: d.branchIds.map((id) => branchName.get(id) ?? translate('kapalı şube')).join(', ') }));
    return parts.length ? parts.join(' · ') : '—';
  };
  const usageText = (d: OpsDiscount) => (d.usage ? (d.usage.count ? translate('{adet} kez · {tutar}', { adet: fmtNumber(d.usage.count), tutar: fmtMoney(d.usage.amount) }) : translate('Kullanılmadı')) : '—');
  const activeSwitch = (d: OpsDiscount) => (
    <FormControlLabel
      control={<Switch checked={d.active !== false} disabled={patch.isPending} onChange={(e) => patch.mutate({ id: d.id, body: { active: e.target.checked } })} slotProps={{ input: { 'aria-label': translate('{ad}: aktif', { ad: d.name }) } }} />}
      label={d.active !== false ? translate('Aktif') : translate('Pasif')}
      sx={{ mr: 0, minHeight: 44 }}
    />
  );
  const actions = (d: OpsDiscount) => (
    <Stack direction="row" spacing={0.5} justifyContent={narrow ? 'flex-start' : 'flex-end'} alignItems="center" flexWrap="wrap" useFlexGap>
      {d.archived ? (
        <Button disabled={patch.isPending} onClick={() => patch.mutate({ id: d.id, body: { archived: false } })} aria-label={translate('{ad} indirimini arşivden çıkar', { ad: d.name })} sx={{ minHeight: 44 }}>
          {translate('Arşivden çıkar')}
        </Button>
      ) : (
        <>
          {activeSwitch(d)}
          <Button onClick={() => setEditing(d)} aria-label={translate('{ad} indirimini düzenle', { ad: d.name })} sx={{ minHeight: 44 }}>
            {translate('Düzenle')}
          </Button>
          <Button
            color="error"
            onClick={() => {
              patch.reset();
              setArchiving(d);
            }}
            aria-label={translate('{ad} indirimini arşivle', { ad: d.name })}
            sx={{ minHeight: 44 }}
          >
            {translate('Arşivle')}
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
              {translate(DISCOUNT_SCOPE_LABEL[d.scope])} · {limits(d)}
            </Typography>
            <Typography variant="body2" sx={{ color: ds.ink2 }}>
              {translate('Son 30 gün: {kullanim}', { kullanim: usageText(d) })}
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
              <TableCell>{translate('Ad')}</TableCell>
              <TableCell align="right">{translate('Değer')}</TableCell>
              <TableCell>{translate('Kapsam')}</TableCell>
              <TableCell>{translate('Kısıtlar')}</TableCell>
              <TableCell align="right">{translate('Son 30 gün')}</TableCell>
              <TableCell align="right">{translate('İşlemler|eylem')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((d) => (
              <TableRow key={d.id} sx={d.active === false ? { opacity: 0.75 } : undefined}>
                <TableCell sx={{ fontWeight: 600 }}>
                  {d.name}
                  {d.active === false && !d.archived && (
                    <Box component="span" sx={{ ml: 1 }}>
                      <StatusBadge status="behind" label={translate('Pasif')} />
                    </Box>
                  )}
                </TableCell>
                <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {valueText(d)}
                </TableCell>
                <TableCell>{translate(DISCOUNT_SCOPE_LABEL[d.scope])}</TableCell>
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
      title={translate('İndirim türleri')}
      subtitle={translate('Satış ekranında tek dokunuşla uygulanan hazır indirimler. Kapsam, üst sınır, açıklama zorunluluğu ve rol kısıtıyla nerede, ne kadar ve kimin uygulayacağını belirleyin.')}
      action={
        <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('new')} sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
          {translate('İndirim türü ekle')}
        </Button>
      }
    >
      {data.policy.onlyDefinedDiscounts && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('"Yalnız tanımlı indirimler" açık: satış ekranında elle indirim girilemez, yalnız buradaki aktif türler kullanılır.')}
        </Alert>
      )}
      <ErrorAlert error={archiving ? null : patch.error} />
      <TextField select size="small" label={translate('İndirim sırası')} value={sort} onChange={e => setSort(e.target.value)} sx={{ minWidth: 200, mr: 2, mb: 1 }}>
        <MenuItem value="default">{translate('Varsayılan sıra')}</MenuItem>
        <MenuItem value="name">{translate('Ad A–Z')}</MenuItem>
        <MenuItem value="nameDesc">{translate('Ad Z–A')}</MenuItem>
        <MenuItem value="type">{translate('Tür · önce tutar')}</MenuItem>
        <MenuItem value="typeDesc">{translate('Tür · önce yüzde')}</MenuItem>
      </TextField>
      <FormControlLabel control={<Switch checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={(archived.length ? translate('Arşivi göster ({adet})', { adet: archived.length }) : translate('Arşivi göster'))} sx={{ mb: 1, minHeight: 44 }} />
      {live.length === 0 ? (
        <EmptyState
          title={translate('Henüz indirim türü yok')}
          text={translate('Örneğin "Öğrenci %10", "Personel yemeği %50" ya da "Kusurlu ürün 20 ₺". Personel indirim yaparken listeden seçer; sebep olarak türün adı yazılır.')}
        />
      ) : (
        list(live, translate('İndirim türleri'))
      )}
      <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 1 }}>
        {translate('Son 30 günün sayacı uygulama anındaki tutarları toplar. Kaldırılan ve değiştirilen indirimler de sayılır. Net indirim için indirim raporuna bakın. Pasif tür satış ekranında görünmez ama listede kalır. Rol kısıtlı türü listede olmayan bir rol seçerse işlem yöneticinin onayına düşer.')}
      </Typography>
      {showArchived && (
        <Box sx={{ mt: 2 }}>
          <Typography component="h3" sx={{ fontWeight: 700, fontSize: 15, mb: 1 }}>
            {translate('Arşivdeki indirim türleri')}
          </Typography>
          {archived.length === 0 ? <EmptyState title={translate('Arşivde indirim türü yok')} /> : list(archived, translate('Arşivdeki indirim türleri'))}
        </Box>
      )}
      {editing && <DiscountDialog data={data} discount={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!archiving}
        title={translate('İndirim türünü arşivle')}
        text={archiving ? translate('{ad} arşivlensin mi? Satış ekranında artık seçilemez; geçmiş adisyonlardaki indirimler değişmez. "Arşivi göster" ile görüp arşivden çıkarabilirsiniz.', { ad: archiving.name }) : ''}
        confirmLabel={translate('Arşivle')}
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
  const [value, setValue] = useState(discount ? (discount.type === 'PERCENT' ? (discount.value ? bpInput(discount.value) : '0') : kurusInput(discount.value)) : '');
  const [scope, setScope] = useState<DiscountScope>(discount?.scope ?? 'ANY');
  const [maxText, setMaxText] = useState(discount?.maxAmount ? kurusInput(discount.maxAmount) : '');
  const [noteRequired, setNoteRequired] = useState(discount?.noteRequired ?? false);
  const personal = data.discounts.every((d) => d.staffRequired !== undefined);
  const [staffRequired, setStaffRequired] = useState(discount?.staffRequired ?? false);
  const [referenceRequired, setReferenceRequired] = useState(discount?.referenceRequired ?? false);
  const [roleIds, setRoleIds] = useState<string[]>(discount?.roleIds ?? []);
  const [active, setActive] = useState(discount?.active !== false);
  // Eski sunucu bu alanları tanımaz: kayıtta yoksa gösterilmez ve gönderilmez.
  const scoped = data.discounts.every((d) => d.categoryRates !== undefined);
  const [branchIds, setBranchIds] = useState<string[]>(discount?.branchIds ?? []);
  const [rates, setRates] = useState<RateRow[]>(() => rateRows(discount?.categoryRates));
  const [names, setNames] = useState<Partial<Record<Lang, string>>>(discount?.nameI18n ?? {});
  const [tried, setTried] = useState(false);
  const roles = data.roles ?? [];
  const branches = data.branches ?? [];
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (discount ? api.patch(`/pos/ops/discounts/${discount.id}`, body) : api.post('/pos/ops/discounts', { businessId: data.business.id, ...body })),
    POS_OPS_INVALIDATE,
  );
  const byCategory = scoped && type === 'PERCENT' && rates.length > 0;
  const parsed = type === 'PERCENT' ? (byCategory ? rateOf(value) : bpOf(value)) : kurusOf(value);
  const amount = parsed !== null && (parsed > 0 || byCategory) ? parsed : null;
  const categoryRates = byCategory ? rates.map((r) => ({ categoryId: r.categoryId, value: rateOf(r.text) })) : [];
  const cappable = type === 'PERCENT' && (!byCategory || !!data.discountRateCap);
  const maxAmount = cappable && maxText.trim() ? kurusOf(maxText) : null;
  const badMax = cappable && !!maxText.trim() && !(maxAmount && maxAmount > 0);
  const clash = data.discounts.some((d) => !d.archived && d.id !== discount?.id && fold(d.name) === fold(name));
  const problem = !name.trim()
    ? translate('İndirimin adını yazın.')
    : clash
      ? translate('"{ad}" adında bir indirim türü zaten var.', { ad: name.trim() })
      : amount === null
        ? type === 'PERCENT'
          ? translate('Yüzdeyi yazın (ör. 10 ya da 12,5; en çok 100).')
          : translate('Tutarı TL olarak yazın (ör. 20 ya da 17,50).')
        : badMax
          ? translate('Üst sınırı TL olarak yazın (ör. 50; boş = sınırsız).')
          : categoryRates.some((r) => !r.categoryId || r.value === null)
            ? translate('Her satırda kategoriyi seçin ve oranı yazın (0 ile 100 arası).')
            : amount === 0 && !categoryRates.some((r) => r.value)
              ? translate('Genel oran 0 ise en az bir kategoriye sıfırdan büyük oran yazın.')
              : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problem || amount === null) return;
    const body: Record<string, unknown> = { name: name.trim(), type, value: amount, scope, maxAmount, noteRequired, roleIds, active };
    const nameI18n = scoped ? i18nPayload(names, discount?.nameI18n ?? {}) : null;
    if (scoped) Object.assign(body, { branchIds, categoryRates, ...(nameI18n ? { nameI18n } : {}) });
    if (personal) Object.assign(body, { staffRequired, referenceRequired });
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
      if (staffRequired === (discount.staffRequired ?? false)) delete body.staffRequired;
      if (referenceRequired === (discount.referenceRequired ?? false)) delete body.referenceRequired;
      if (sameIds(roleIds, discount.roleIds ?? [])) delete body.roleIds;
      if (active === (discount.active !== false)) delete body.active;
      if (sameIds(branchIds, discount.branchIds ?? [])) delete body.branchIds;
      const rateKeys = (v: { categoryId: string; value: number | null }[]) => v.map((r) => `${r.categoryId}:${r.value}`);
      if (sameIds(rateKeys(categoryRates), rateKeys(discount.categoryRates ?? []))) delete body.categoryRates;
      if (!Object.keys(body).length) return onClose();
    }
    save.mutate(body, { onSuccess: onClose });
  };
  const chosen = roles.filter((r) => roleIds.includes(r.id));
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="pos-discount-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-discount-title">{discount ? translate('İndirim türünü düzenle') : translate('İndirim türü ekle')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField autoFocus label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} required helperText={translate('Satış ekranındaki düğmede ve raporlarda yazar. Ör. Öğrenci, Personel yemeği.')} slotProps={{ htmlInput: { maxLength: 80 } }} />
            <Stack direction="row" spacing={1.5}>
              <TextField
                select
                label={translate('Tür')}
                value={type}
                onChange={(e) => {
                  setType(e.target.value as OpsDiscountType);
                  setValue('');
                }}
                sx={{ flex: 1 }}
              >
                <MenuItem value="PERCENT">{translate('Yüzde')}</MenuItem>
                <MenuItem value="AMOUNT">{translate('Tutar')}</MenuItem>
              </TextField>
              <TextField
                label={type === 'PERCENT' ? translate('Oran') : translate('Tutar')}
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
            {cappable && (
              <TextField
                label={translate('Üst sınır')}
                value={maxText}
                onChange={(e) => setMaxText(e.target.value)}
                error={badMax}
                helperText={byCategory ? translate('Bu indirim bütün adisyonda bu tutarı geçmez; tutar kalemlere paylaştırılır. Boş: sınırsız.') : translate('Yüzde indirim tek seferde bu tutarı geçmez (ör. %50 ama en çok ₺100). Boş: sınırsız.')}
                slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }}
              />
            )}
            {scoped && type === 'PERCENT' && <CategoryRateFields businessId={data.business.id} rows={rates} tried={tried} capped={!data.discountRateCap && !rates.length && !!maxText.trim()} onChange={setRates} />}
            <TextField select label={translate('Kapsam')} value={scope} onChange={(e) => setScope(e.target.value as DiscountScope)} helperText={translate(SCOPE_HINT[scope])}>
              {(Object.keys(DISCOUNT_SCOPE_LABEL) as DiscountScope[]).map((k) => (
                <MenuItem key={k} value={k}>
                  {translate(DISCOUNT_SCOPE_LABEL[k])}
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
              noOptionsText={translate('Rol yok')}
              renderInput={(params) => (
                <TextField {...params} label={translate('Uygulayabilecek roller')} helperText={translate('Boş: herkes. Listede olmayan rol bu türü seçerse yöneticinin onayı gerekir.')} slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': translate('Uygulayabilecek roller') } }} />
              )}
            />
            {scoped && branches.length > 1 && (
              <Autocomplete
                multiple
                options={branches}
                value={branchIds.map((id) => branches.find((b) => b.id === id) ?? { id, name: translate('kapalı şube'), approverCount: 0 })}
                getOptionLabel={(o) => o.name}
                getOptionKey={(o) => o.id}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                disableCloseOnSelect
                filterSelectedOptions
                onChange={(_, v) => setBranchIds(v.map((b) => b.id))}
                noOptionsText={translate('Şube yok')}
                renderInput={(params) => (
                  <TextField {...params} label={translate('Geçerli şubeler')} helperText={translate('Boş: bütün şubeler. Öteki şubelerin satış ekranında görünmez.')} slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': translate('Geçerli şubeler') } }} />
                )}
              />
            )}
            {scoped && <DiscountNameFields value={names} onChange={setNames} />}
            <FormControlLabel control={<Switch checked={noteRequired} onChange={(e) => setNoteRequired(e.target.checked)} />} label={translate('Açıklama zorunlu')} />
            {personal && (
              <>
                <FormControlLabel control={<Switch checked={staffRequired} onChange={(e) => setStaffRequired(e.target.checked)} />} label={translate('Çalışan seçimi zorunlu')} />
                <FormControlLabel control={<Switch checked={referenceRequired} onChange={(e) => setReferenceRequired(e.target.checked)} />} label={translate('Referans numarası zorunlu')} />
                <Typography variant="body2" color="text.secondary">
                  {translate('Kasiyer indirimin hangi çalışan için yapıldığını seçer, referans numarasını yazar. İkisi de işlem kaydında görünür.')}
                </Typography>
              </>
            )}
            <FormControlLabel control={<Switch checked={active} onChange={(e) => setActive(e.target.checked)} />} label={translate('Aktif (satış ekranında görünür)')} />
            {tried && problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {discount ? translate('Kaydet') : translate('Ekle')}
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
      title={translate('Sebepler')}
      subtitle={translate('İkram, iptal, zayi, adisyon iptali, indirim ve fiyat değişikliğinde personel sebebi listeden seçer; serbest yazı kabul edilmez. Böylece raporlarda sebepler toplanabilir.')}
    >
      <Typography sx={{ fontSize: 13, color: ds.ink3, mb: 1.5 }}>
        {withPart(translate('Sebep seçimi her zaman zorunludur. "Açıklama ister" işaretli sebep (ör. Diğer) seçilince personelden kısa bir açıklama da istenir. Bir işlemde her sebep için açıklama istemek isterseniz {sayfa} sayfasındaki "İşlemler" bölümünü kullanın.', { sayfa: PART }), (
          <Box component={RouterLink} to={POS_PATHS.settings} sx={{ color: ds.accent }}>
            {translate('Ayarlar ve profiller')}
          </Box>
        ))}
      </Typography>
      <ReasonSuggestions data={data} />
      <Tabs value={kind} onChange={(_, v: ReasonKindKey) => setKind(v)} aria-label={translate('Sebep türleri')} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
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
    if (!name) return setAddProblem(translate('Sebebin adını yazın.'));
    if (own.some((r) => fold(r.name) === fold(name))) return setAddProblem(translate('"{name}" bu listede zaten var.', { name }));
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
          {translate('Stoktaki zayi nedenleriyle ortak: burada yaptığınız değişiklik stok zayi kayıtlarında da geçerlidir; satış ekranında zayi edilen ürün stoktan bu nedenle düşülür.')}{' '}
          <Box component={RouterLink} to={STOCK_PATHS.wastes} sx={{ color: 'inherit', fontWeight: 600 }}>
            {translate('Stok zayi kayıtları')}
          </Box>
        </Alert>
      )}
      <ErrorAlert error={copy.error ?? create.error ?? patch.error ?? reorder.error} />
      {own.length === 0 ? (
        <Box sx={{ border: `1px dashed ${ds.line2}`, borderRadius: 3, p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'flex-start' }}>
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography sx={{ fontWeight: 600 }}>{translate('Hazır liste')}</Typography>
                <StatusBadge status="info" label={translate('Şu an satış ekranında bu liste kullanılıyor')} />
              </Stack>
              <Typography sx={{ fontSize: 13, color: ds.ink3, mt: 0.5 }}>{translate('Kendi listenizi oluşturana kadar {tur} sebepleri bunlardır. Değiştirmek, sıralamak ya da açıklama istemek için listeyi kopyalayın.', { tur: label.toLocaleLowerCase('tr') })}</Typography>
            </Box>
            <Button variant="contained" disabled={busy} onClick={() => copy.mutate()} sx={{ flexShrink: 0 }}>
              {translate('Düzenlemek için kopyala')}
            </Button>
          </Stack>
          <Box component="ol" aria-label={translate('{etiket}: hazır sebepler', { etiket: label })} sx={{ m: 0, mt: 1.5, pl: 2.5, columns: { sm: 2 }, fontSize: 14 }}>
            {defaults.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </Box>
        </Box>
      ) : (
        <Stack component="ul" aria-label={translate('{etiket} sebepleri', { etiket: label })} sx={{ listStyle: 'none', p: 0, m: 0, border: `1px solid ${ds.line}`, borderRadius: 3 }}>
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
                <Tooltip title={translate('Yukarı taşı')}>
                  <span>
                    <IconButton size="small" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={translate('{ad} yukarı taşı', { ad: r.name })}>
                      <ArrowUpwardIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Tooltip title={translate('Aşağı taşı')}>
                  <span>
                    <IconButton size="small" disabled={busy || i === own.length - 1} onClick={() => move(i, 1)} aria-label={translate('{ad} aşağı taşı', { ad: r.name })}>
                      <ArrowDownwardIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
                <Typography sx={{ fontWeight: 600, ml: 0.5, overflowWrap: 'anywhere' }}>{r.name}</Typography>
                {r.builtin && <StatusBadge status="ontrack" label={translate('Yerleşik')} />}
              </Stack>
              <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pl: { xs: 0.5, sm: 0 } }}>
                {stock ? (
                  r.needsNote && <StatusBadge status="info" label={translate('Açıklama ister')} />
                ) : (
                  <FormControlLabel
                    control={<Switch size="small" checked={r.needsNote} disabled={busy} onChange={(e) => patch.mutate({ id: r.id, body: { needsNote: e.target.checked } })} slotProps={{ input: { 'aria-label': translate('{ad}: açıklama ister', { ad: r.name }) } }} />}
                    label={translate('Açıklama ister')}
                    sx={{ mr: 1, '& .MuiFormControlLabel-label': { fontSize: 13 } }}
                  />
                )}
                <Button size="small" disabled={busy || !!r.builtin} onClick={() => setEditing(r)} aria-label={translate('{ad} sebebini yeniden adlandır', { ad: r.name })}>
                  {translate('Adını değiştir')}
                </Button>
                <Tooltip title={r.builtin ? translate('Yerleşik neden arşivlenemez.') : stock && own.length === 1 ? translate('Son açık neden arşivlenemez.') : ''}>
                  <span>
                    <Button
                      size="small"
                      color="error"
                      disabled={busy || !!r.builtin || (stock && own.length === 1)}
                      onClick={() => patch.mutate({ id: r.id, body: { archived: true } })}
                      aria-label={translate('{ad} sebebini arşivle', { ad: r.name })}
                    >
                      {translate('Arşivle')}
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
          {translate('Son sebebi arşivlerseniz satış ekranı yeniden hazır listeyi kullanır.')}
        </Typography>
      )}

      <Box component="form" onSubmit={add} noValidate aria-label={translate('{etiket}: sebep ekle', { etiket: label })}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}>
          <TextField
            size="small"
            label={translate('Yeni sebep')}
            value={newName}
            disabled={busy}
            onChange={(e) => {
              setNewName(e.target.value);
              setAddProblem(null);
            }}
            error={!!addProblem}
            helperText={addProblem ?? (own.length === 0 ? translate('İlk sebebi eklediğinizde hazır liste yerine sizin listeniz kullanılır.') : ' ')}
            slotProps={{ htmlInput: { maxLength: 80 } }}
            sx={{ flex: 1, minWidth: 0 }}
          />
          {!stock && <FormControlLabel control={<Checkbox checked={newNote} disabled={busy} onChange={(e) => setNewNote(e.target.checked)} />} label={translate('Açıklama istesin')} sx={{ mt: { sm: '2px' } }} />}
          <Button type="submit" variant="outlined" startIcon={<AddIcon />} disabled={busy} sx={{ mt: { sm: '2px' } }}>
            {translate('Ekle')}
          </Button>
        </Stack>
      </Box>

      {archived.length > 0 && (
        <Box>
          <Button size="small" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>
            {showArchived ? translate('Arşivdekileri gizle') : translate('Arşivdekileri göster ({adet})', { adet: archived.length })}
          </Button>
          {showArchived && (
            <Stack component="ul" aria-label={translate('{etiket}: arşivdeki sebepler', { etiket: label })} spacing={0.5} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
              {archived.map((r) => (
                <Stack key={r.id} component="li" direction="row" spacing={1} alignItems="center" aria-label={r.name}>
                  <Typography sx={{ color: ds.ink3, textDecoration: 'line-through' }}>{r.name}</Typography>
                  <Button size="small" disabled={busy} onClick={() => patch.mutate({ id: r.id, body: { archived: false } })} aria-label={translate('{ad} sebebini arşivden geri al', { ad: r.name })}>
                    {translate('Geri al|arşiv')}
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
  const problem = !name.trim() ? translate('Sebebin adını yazın.') : taken.includes(fold(name)) ? translate('"{name}" bu listede zaten var.', { name: name.trim() }) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    if (name.trim() === reason.name) return onClose();
    save.mutate({ name: name.trim() }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-reason-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-reason-title">{translate('Sebebi yeniden adlandır')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{translate('Geçmiş işlemlerde eski ad kalır; yeni işlemlerde yeni ad yazılır.')}</DialogContentText>
          <TextField autoFocus fullWidth label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} error={!!problem} helperText={problem ?? ' '} slotProps={{ htmlInput: { maxLength: 80 } }} />
          <ErrorAlert error={save.error} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={!!problem || save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
