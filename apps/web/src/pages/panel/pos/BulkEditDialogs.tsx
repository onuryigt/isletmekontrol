/**
 * Katalogda seçili ürünleri ya da bir kategoriyi topluca düzenleme ve şube
 * farklarını merkeze döndürme. İki pencere de önce sayıları gösterir, onaydan
 * sonra aynı sayıyla kaydeder; katalog arada değiştiyse sunucu hiçbir şey
 * yazmaz, sayılar yenilenip yeniden onay istenir.
 */
import UndoIcon from '@mui/icons-material/Undo';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  FormLabel,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { type ReactNode, useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { fmtDateTime, fmtNumber } from '../../../lib/format';
import { type MenuAdmin, type MenuCategory, taxLabel } from '../../../lib/pos';
import {
  type BranchResetBody,
  type BranchResetResult,
  type BranchResetUndo,
  type BulkEditBody,
  type BulkEditResult,
  type BulkEditSet,
  isStale,
  type ResetPart,
  useBranchReset,
  useBranchResetPreview,
  useBulkEdit,
  useBulkEditPreview,
  useLastBranchReset,
  useUndoBranchReset,
} from '../../../lib/posCatalogBulk';
import { menuTaxRates, usePosOptionGroups } from '../../../lib/posPanel';
import { useNarrow } from './common';
import { type Station, useRead } from './KitchenPanel';
import { t, tx } from '../../../i18n';

const FIELD_LABEL: Record<keyof BulkEditSet, string> = {
  active: tx('Satış durumu'),
  available: tx('Satış durumu'),
  branchTaxRateBp: tx('KDV oranı'),
  branchPrinterIds: tx('Yazıcılar'),
  hideGroupIds: tx('Sorulmayacak seçim grupları'),
  showGroupIds: tx('Yeniden sorulacak seçim grupları'),
  favorite: tx('Favori'),
  courseNo: tx('Servis sırası'),
  description: tx('Açıklama'),
  stationIds: tx('İstasyonlar'),
  addGroupIds: tx('Eklenecek seçim grupları'),
  removeGroupIds: tx('Çıkarılacak seçim grupları'),
};
const COURSES = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** İki adımlı pencere: `form` → ön izleme → uygulama. Kayıt sürerken kapanmaz. */
function PreviewDialog({
  title,
  form,
  summary,
  ready,
  canApply,
  stale,
  previewing,
  saving,
  error,
  onPreview,
  onBack,
  onApply,
  onClose,
}: {
  title: string;
  form: ReactNode;
  /** Doluysa ön izleme adımı gösterilir. */
  summary: ReactNode | null;
  ready: boolean;
  canApply: boolean;
  stale: boolean;
  previewing: boolean;
  saving: boolean;
  error: unknown;
  onPreview(): void;
  onBack(): void;
  onApply(): void;
  onClose(): void;
}) {
  const narrow = useNarrow();
  const close = () => !saving && onClose();
  return (
    <Dialog open onClose={close} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="pos-bulk-edit-title">
      <DialogTitle id="pos-bulk-edit-title">{title}</DialogTitle>
      <DialogContent>
        <Box aria-live="polite">
          {stale && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {t('Katalog bu arada değişti, hiçbir şey kaydedilmedi. Sayılar yenilendi; yeniden onaylayın.')}
            </Alert>
          )}
          {summary}
        </Box>
        {/* Ön izlemeden dönünce seçimler durur; ön izleme beklenirken değişmez. */}
        <Box role="group" aria-label={title} inert={previewing} hidden={summary !== null}>
          {form}
        </Box>
        <Box sx={{ mt: 2 }}>
          <ErrorAlert error={error} />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={saving}>
          {t('Vazgeç')}
        </Button>
        {summary !== null ? (
          <>
            <Button onClick={onBack} disabled={saving || previewing}>
              {t('Geri')}
            </Button>
            <Button variant="contained" onClick={onApply} disabled={!canApply || saving || previewing}>
              {t('Uygula')}
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={onPreview} disabled={!ready || previewing}>
            {t('Ön izle')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Ön izle → onayla → kaydet akışı; eskiyen ön izlemeyi kendisi yeniler. */
function usePreviewed<B extends { expected?: number }, R extends { changed: number }>(
  preview: { mutate(v: B, o: { onSuccess(r: R): void }): void; reset(): void; isPending: boolean; error: unknown },
  save: { mutate(v: B, o: { onSuccess(r: R): void; onError(e: unknown): void }): void; reset(): void; isPending: boolean; error: unknown },
  onSaved: (r: R) => void,
) {
  const [shown, setShown] = useState<{ body: B; result: R } | null>(null);
  const [stale, setStale] = useState(false);
  const run = (body: B) => preview.mutate(body, { onSuccess: (result) => setShown({ body, result }) });
  return {
    result: shown?.result ?? null,
    /** Ön izlenen istek; özet ve kayıt buna bakar. */
    body: shown?.body ?? null,
    stale,
    previewing: preview.isPending,
    saving: save.isPending,
    error: preview.error ?? (isStale(save.error) ? null : save.error),
    preview: (body: B) => {
      setStale(false);
      save.reset();
      run(body);
    },
    back: () => {
      setShown(null);
      setStale(false);
      preview.reset();
      save.reset();
    },
    apply: () => {
      if (!shown) return;
      setStale(false);
      save.mutate(
        { ...shown.body, expected: shown.result.changed },
        {
          onSuccess: onSaved,
          onError: (e) => {
            if (!isStale(e)) return;
            setStale(true);
            run(shown.body);
          },
        },
      );
    },
  };
}

// ---- Toplu düzenleme ----

function StationsField({ businessId, value, onChange }: { businessId: string; value: string[]; onChange(v: string[]): void }) {
  const q = useRead<{ stations: Station[] }>('stations?businessId=' + businessId);
  const stations = (q.data?.stations ?? []).filter((s) => !s.archived);
  return (
    <>
      <Autocomplete
        multiple
        disableCloseOnSelect
        loading={q.isPending}
        options={stations}
        value={stations.filter((s) => value.includes(s.id))}
        onChange={(_, v) => onChange(v.map((s) => s.id))}
        getOptionLabel={(s) => s.name}
        getOptionKey={(s) => s.id}
        noOptionsText={t('İstasyon yok')}
        renderInput={(params) => <TextField {...params} label={t('İstasyonlar')} helperText={value.length ? t('Ürünler yalnız bu istasyonlara gider; önceki istasyonları kaldırılır.') : t('Boş: ürün kategorisinin istasyonuna gider.')} />}
      />
      <ErrorAlert error={q.error} />
    </>
  );
}

function GroupsField({ label, groups, value, onChange }: { label: string; groups: { id: string; name: string }[]; value: string[]; onChange(v: string[]): void }) {
  return (
    <Autocomplete
      multiple
      disableCloseOnSelect
      options={groups}
      value={groups.filter((g) => value.includes(g.id))}
      onChange={(_, v) => onChange(v.map((g) => g.id))}
      getOptionLabel={(g) => g.name}
      getOptionKey={(g) => g.id}
      noOptionsText={t('Seçim grubu yok')}
      renderInput={(params) => <TextField {...params} label={label} />}
    />
  );
}

export function BulkEditDialog({ menu, target, onClose, onDone }: { menu: MenuAdmin; target: { ids: string[] } | { category: MenuCategory }; onClose(): void; onDone(text: string): void }) {
  const businessId = menu.business.id;
  const category = 'category' in target ? target.category : null;
  const branches = menu.branches.filter((b) => b.editable);
  // Kategori yalnız tek şubede açılıp kapatılır; ürünlerde varsayılan kapsam bütün şubelerdir.
  const [branchId, setBranchId] = useState(category && branches.length === 1 ? branches[0].id : '');
  const [available, setAvailable] = useState('');
  const [branchTax, setBranchTax] = useState('');
  const [active, setActive] = useState('');
  const [favorite, setFavorite] = useState('');
  const [course, setCourse] = useState('');
  const [describing, setDescribing] = useState(false);
  const [description, setDescription] = useState('');
  const [routing, setRouting] = useState(false);
  const [stationIds, setStationIds] = useState<string[]>([]);
  const [addGroupIds, setAdd] = useState<string[]>([]);
  const [removeGroupIds, setRemove] = useState<string[]>([]);
  const [printing, setPrinting] = useState(false);
  const [branchPrinterIds, setPrinters] = useState<string[]>([]);
  const [hideGroupIds, setHide] = useState<string[]>([]);
  const [showGroupIds, setShow] = useState<string[]>([]);
  const groupsQ = usePosOptionGroups(businessId, !category && menu.canEditCatalog);
  const groups = groupsQ.data?.groups ?? [];
  const branch = branches.find((b) => b.id === branchId);
  const printers = (menu.printers ?? []).filter((p) => p.branchId === branchId);
  // Yazıcı şubeye bağlıdır: şube değişince önceki şubenin seçimi taşınmaz.
  const pickBranch = (id: string) => {
    setBranchId(id);
    setPrinters([]);
  };

  const set: BulkEditSet = branch
    ? { ...(available && { available: available === '1' }), ...(branchTax && { branchTaxRateBp: branchTax === 'own' ? null : Number(branchTax) }),
        ...(printing && { branchPrinterIds }),
        ...(hideGroupIds.length > 0 && { hideGroupIds }),
        ...(showGroupIds.length > 0 && { showGroupIds }),
      }
    : category
      ? {}
      : {
          ...(active && { active: active === '1' }),
          ...(favorite && { favorite: favorite === '1' }),
          ...(course && { courseNo: Number(course) || null }),
          ...(describing && { description: description.trim() || null }),
          ...(routing && { stationIds }),
          ...(addGroupIds.length > 0 && { addGroupIds }),
          ...(removeGroupIds.length > 0 && { removeGroupIds }),
        };
  const flow = usePreviewed<BulkEditBody, BulkEditResult>(useBulkEditPreview(), useBulkEdit(), (r) =>
    onDone(r.changed ? t('{adet} ürün güncellendi.', { adet: fmtNumber(r.changed) }) : t('Seçili ürünler zaten böyle.')),
  );
  const body = (): BulkEditBody => ({ businessId, ...(category ? { categoryId: category.id } : { ids: (target as { ids: string[] }).ids }), ...(branch && { branchId: branch.id }), set });
  const r = flow.result;
  const asked = flow.body?.set ?? {};
  const askedBranch = branches.find((b) => b.id === flow.body?.branchId);

  const summary = r && (
    <Stack spacing={1.5}>
      <Typography fontWeight={700}>
        {!r.changed
          ? t('Seçili ürünler zaten böyle.')
          : askedBranch
            ? t('Yalnız {sube} şubesinde {adet} ürün değişecek.', { sube: askedBranch.name, adet: fmtNumber(r.changed) })
            : t('Bütün şubelerde {adet} ürün değişecek.', { adet: fmtNumber(r.changed) })}
      </Typography>
      {(!askedBranch || Object.keys(asked).some((f) => f !== 'available')) && r.changed > 0 && (
        <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
          {(Object.keys(r.fields) as (keyof BulkEditSet)[]).map((f) => (
            <li key={f}>{t('{alan}: {adet} ürün', { alan: t(FIELD_LABEL[f]), adet: fmtNumber(r.fields[f] ?? 0) })}</li>
          ))}
        </Box>
      )}
      {r.changed > 0 && r.unchanged > 0 && <Typography color="text.secondary">{t('{adet} ürün zaten böyle.', { adet: fmtNumber(r.unchanged) })}</Typography>}
      {asked.available === true && <Alert severity="info">{t('Bu şubede tek tek kapatılmış ürünler de satışa açılır.')}</Alert>}
      {!!asked.hideGroupIds?.length && <Alert severity="info">{t('Boy grubu sorulmazsa ürün bu şubede kendi fiyatıyla satılır.')}</Alert>}
      {asked.available === false && category && <Alert severity="info">{t('Kategoriye sonradan eklenen ürün bu şubede açık gelir.')}</Alert>}
    </Stack>
  );

  return (
    <PreviewDialog
      title={category ? t('"{ad}" kategorisini şubede aç ya da kapat', { ad: category.name }) : t('{adet} ürünü düzenle', { adet: fmtNumber((target as { ids: string[] }).ids.length) })}
      ready={Object.keys(set).length > 0}
      canApply={!!r?.changed}
      summary={summary}
      stale={flow.stale}
      previewing={flow.previewing}
      saving={flow.saving}
      error={flow.error}
      onPreview={() => flow.preview(body())}
      onBack={flow.back}
      onApply={flow.apply}
      onClose={onClose}
      form={
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            {category ? t('Kategorinin ve alt kategorilerinin şu anki ürünleri yalnız seçtiğiniz şubede açılır ya da kapanır.') : t('Yalnız değiştirdiğiniz alanlar kaydedilir; kalanlar her üründe olduğu gibi kalır.')}
          </DialogContentText>
          <TextField
            select
            label={category ? t('Şube') : t('Kapsam')}
            value={branchId}
            onChange={(e) => pickBranch(e.target.value)}
            slotProps={{ select: { displayEmpty: !category }, inputLabel: category ? undefined : { shrink: true } }}
          >
            {!category && <MenuItem value="">{t('Bütün şubeler')}</MenuItem>}
            {branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {category ? b.name : t('Yalnız {sube}', { sube: b.name })}
              </MenuItem>
            ))}
          </TextField>
          {branch ? (
            <>
              <Choice label={t('{sube} şubesinde satış durumu', { sube: branch.name })} value={available} onChange={setAvailable} on={t('Satışta')} off={t('Satışa kapalı')} />
              {menu.branchTax && !category && (
                <Choice label={t('{sube} şubesinde KDV oranı', { sube: branch.name })} value={branchTax} onChange={setBranchTax}>
                  {menuTaxRates(menu).map((bp) => (
                    <MenuItem key={bp} value={String(bp)}>
                      {taxLabel(bp)}
                    </MenuItem>
                  ))}
                  <MenuItem value="own">{t('Ürünün kendi oranı')}</MenuItem>
                </Choice>
              )}
              {menu.branchRouting && !category && (
                <>
                  <Box>
                    <FormControlLabel control={<Checkbox checked={printing} onChange={(e) => setPrinting(e.target.checked)} />} label={t('{sube} şubesinde yazıcıları değiştir', { sube: branch.name })} />
                    {printing && (
                      <Autocomplete
                        multiple
                        disableCloseOnSelect
                        options={printers}
                        value={printers.filter((p) => branchPrinterIds.includes(p.id))}
                        onChange={(_, v) => setPrinters(v.map((p) => p.id))}
                        getOptionLabel={(p) => p.name}
                        getOptionKey={(p) => p.id}
                        noOptionsText={t('Bu şubede yazıcı yok')}
                        renderInput={(params) => <TextField {...params} label={t('Yazıcılar')} helperText={branchPrinterIds.length ? t('Ürünün kendi istasyonu varsa oradan da basılır. Diğer şubeler değişmez.') : t('Boş: ürün bu şubede istasyonunun ya da kategorisinin yazıcısından çıkar.')} />}
                      />
                    )}
                  </Box>
                  {/* Seçim grupları işletmenin ortak listesidir; yalnız şubeyi yöneten kişi göremez. */}
                  {menu.canEditCatalog && <GroupsField label={t('Sorulmayacak seçim grupları')} groups={groups.filter((g) => !g.archived && !showGroupIds.includes(g.id))} value={hideGroupIds} onChange={setHide} />}
                  {menu.canEditCatalog && <GroupsField label={t('Yeniden sorulacak seçim grupları')} groups={groups.filter((g) => !g.archived && !hideGroupIds.includes(g.id))} value={showGroupIds} onChange={setShow} />}
                  <ErrorAlert error={groupsQ.error} />
                </>
              )}
            </>
          ) : (
            !category && (
              <>
                <Choice label={t('Satış durumu')} value={active} onChange={setActive} on={t('Satışta')} off={t('Satışa kapalı')} />
                <Choice label={t('Favori')} value={favorite} onChange={setFavorite} on={t('Favorilere ekle')} off={t('Favorilerden çıkar')} />
                <Choice label={t('Servis sırası')} value={course} onChange={setCourse}>
                  {COURSES.map((n) => (
                    <MenuItem key={n} value={String(n)}>
                      {t('{n}. servis', { n })}
                    </MenuItem>
                  ))}
                  <MenuItem value="0">{t('Servis sırasını kaldır')}</MenuItem>
                </Choice>
                <Box>
                  <FormControlLabel control={<Checkbox checked={describing} onChange={(e) => setDescribing(e.target.checked)} />} label={t('Açıklamayı değiştir')} />
                  {describing && (
                    <TextField fullWidth multiline minRows={2} label={t('Açıklama')} value={description} onChange={(e) => setDescription(e.target.value)} helperText={t('Boş: ürünlerin açıklaması kaldırılır.')} slotProps={{ htmlInput: { maxLength: 1000 } }} />
                  )}
                </Box>
                <Box>
                  <FormControlLabel control={<Checkbox checked={routing} onChange={(e) => setRouting(e.target.checked)} />} label={t('Hazırlandığı istasyonları değiştir')} />
                  {routing && <StationsField businessId={businessId} value={stationIds} onChange={setStationIds} />}
                </Box>
                <GroupsField label={t('Eklenecek seçim grupları')} groups={groups.filter((g) => !g.archived && !removeGroupIds.includes(g.id))} value={addGroupIds} onChange={setAdd} />
                <GroupsField label={t('Çıkarılacak seçim grupları')} groups={groups.filter((g) => !addGroupIds.includes(g.id))} value={removeGroupIds} onChange={setRemove} />
                <ErrorAlert error={groupsQ.error} />
              </>
            )
          )}
        </Stack>
      }
    />
  );
}

/** Boş değer "Değiştirme": alan istekte hiç gitmez. */
function Choice({ label, value, onChange, on, off, children }: { label: string; value: string; onChange(v: string): void; on?: string; off?: string; children?: ReactNode }) {
  return (
    <TextField select label={label} value={value} onChange={(e) => onChange(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
      <MenuItem value="">{t('Değiştirme')}</MenuItem>
      {on && <MenuItem value="1">{on}</MenuItem>}
      {off && <MenuItem value="0">{off}</MenuItem>}
      {children}
    </TextField>
  );
}

// ---- Şube farklarını merkeze döndürme ----

const PARTS: { value: ResetPart; label: string }[] = [
  { value: 'PRICE', label: tx('Şube fiyatları') },
  { value: 'AVAILABLE', label: tx('Şubede kapatılmış ürünler') },
  { value: 'TAX', label: tx('Şubeye özel KDV oranı') },
];
/** KDV oranı da değiştiyse sayısı cümlenin yanına yazılır. */
const taxCount = (n?: number) => (n ? ` ${t('KDV oranı: {adet}.', { adet: fmtNumber(n) })}` : '');
const toggled = <T,>(list: readonly T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

export function BranchResetDialog({ menu, ids, onClose, onDone }: { menu: MenuAdmin; ids: string[]; onClose(): void; onDone(text: string): void }) {
  const branches = menu.branches.filter((b) => b.editable);
  const [picked, setPicked] = useState(() => branches.map((b) => b.id));
  const [parts, setParts] = useState<ResetPart[]>(['PRICE', 'AVAILABLE']);
  const shownParts = PARTS.filter((p) => p.value !== 'TAX' || menu.branchTaxReset);
  const [reason, setReason] = useState('');
  const flow = usePreviewed<BranchResetBody, BranchResetResult>(useBranchResetPreview(), useBranchReset(), (r) =>
    onDone(r.changed ? t('{fiyat} şube fiyatı ve {durum} satış durumu merkeze döndü.', { fiyat: fmtNumber(r.prices), durum: fmtNumber(r.availability) }) + taxCount(r.taxes) : t('Seçili ürünlerde şube farkı yok.')),
  );
  const r = flow.result;
  return (
    <PreviewDialog
      title={t('{adet} ürünü merkeze döndür', { adet: fmtNumber(ids.length) })}
      ready={picked.length > 0 && parts.length > 0}
      canApply={!!r?.changed}
      stale={flow.stale}
      previewing={flow.previewing}
      saving={flow.saving}
      error={flow.error}
      onPreview={() =>
        flow.preview({
          businessId: menu.business.id,
          ids,
          branchIds: branches.map((b) => b.id).filter((id) => picked.includes(id)),
          parts: PARTS.map((p) => p.value).filter((p) => parts.includes(p)),
          ...(reason.trim() && { reason: reason.trim() }),
        })
      }
      onBack={flow.back}
      onApply={flow.apply}
      onClose={onClose}
      summary={
        r && (
          <Stack spacing={1.5}>
            <Typography fontWeight={700}>
              {r.changed ? t('{fiyat} şube fiyatı ve {durum} satış durumu merkeze döner.', { fiyat: fmtNumber(r.prices), durum: fmtNumber(r.availability) }) + taxCount(r.taxes) : t('Seçili ürünlerde şube farkı yok.')}
            </Typography>
            {!!r.taxesKept && <Alert severity="info">{t('{adet} kayıtta şubeye özel KDV oranı var; seçmediğiniz için değişmez.', { adet: fmtNumber(r.taxesKept) })}</Alert>}
            {r.branches.length > 0 && (
              <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
                {r.branches.map((b) => (
                  <li key={b.id}>{t('{sube}: {adet} kayıt', { sube: b.name, adet: fmtNumber(b.cells) })}</li>
                ))}
              </Box>
            )}
            {r.prices > 0 && <Alert severity="info">{t('Fiyat versiyonu kullanıyor olsanız da değişiklik hemen geçerli olur.')}</Alert>}
          </Stack>
        )
      }
      form={
        <Stack spacing={2}>
          <DialogContentText>{t('Seçtiğiniz şubelerde bu ürünler işletmenin ortak fiyatıyla ve açık olarak satılır. Paket servis fiyatlarına ve ileri tarihli fiyatlara dokunulmaz; işlem geri alınabilir.')}</DialogContentText>
          <Box component="fieldset" sx={{ border: 0, m: 0, p: 0 }}>
            <FormLabel component="legend">{t('Şubeler')}</FormLabel>
            <FormGroup>
              {branches.map((b) => (
                <FormControlLabel key={b.id} control={<Checkbox checked={picked.includes(b.id)} onChange={() => setPicked((p) => toggled(p, b.id))} />} label={b.name} />
              ))}
            </FormGroup>
          </Box>
          <Box component="fieldset" sx={{ border: 0, m: 0, p: 0 }}>
            <FormLabel component="legend">{t('Ne dönsün?')}</FormLabel>
            <FormGroup>
              {shownParts.map((p) => (
                <FormControlLabel key={p.value} control={<Checkbox checked={parts.includes(p.value)} onChange={() => setParts((v) => toggled(v, p.value))} />} label={t(p.label)} />
              ))}
            </FormGroup>
          </Box>
          <TextField label={t('Neden')} value={reason} onChange={(e) => setReason(e.target.value)} helperText={t('Fiyat değişikliği raporunda görünür.')} slotProps={{ htmlInput: { maxLength: 200 } }} />
        </Stack>
      }
    />
  );
}

/** Son merkeze döndürme ve "Geri al"; yalnız bütün şubeleri yönetilen kayıt gelir. */
export function BranchResetUndoBar({ businessId }: { businessId: string }) {
  const q = useLastBranchReset(businessId, true);
  const undo = useUndoBranchReset();
  // Onay açıldığı kayda bağlıdır: arada başka bir dönüş gelirse pencere kapanır, yenisi geri alınmaz.
  const [confirm, setConfirm] = useState<string | null>(null);
  const [result, setResult] = useState<BranchResetUndo | null>(null);
  const b = q.data?.batch;
  if (confirm && b?.id !== confirm) setConfirm(null);
  return (
    <Box aria-live="polite">
      {result && (
        <Alert severity={result.skipped.length ? 'warning' : 'success'} onClose={() => setResult(null)} sx={{ mb: 2 }}>
          <div>{t('{fiyat} şube fiyatı ve {durum} satış durumu geri geldi.', { fiyat: fmtNumber(result.prices), durum: fmtNumber(result.availability) })}{taxCount(result.taxes)}</div>
          {result.skipped.length > 0 && <div>{t('Sonradan değiştiği için dokunulmayan ürünler: {urunler}', { urunler: result.skipped.join(', ') })}</div>}
        </Alert>
      )}
      {b && (
        <Alert
          severity="info"
          icon={<UndoIcon />}
          sx={{ mb: 2, alignItems: 'center' }}
          action={
            <Button color="inherit" variant="outlined" onClick={() => {
              undo.reset();
              setConfirm(b.id);
            }} aria-label={t('Son merkeze döndürmeyi geri al')} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>
              {t('Geri al')}
            </Button>
          }
        >
          <b>{t('Son merkeze döndürme')}</b> ({fmtDateTime(b.createdAt)}
          {b.createdByName ? `, ${b.createdByName}` : ''}): {t('{adet} ürün', { adet: fmtNumber(b.items) })}
          {b.reason ? ` · "${b.reason}"` : ''}
        </Alert>
      )}
      {b && (
        <ConfirmDialog
          open={confirm === b.id}
          title={t('Merkeze döndürmeyi geri al')}
          text={t('{fiyat} şube fiyatı ve {durum} satış durumu eski hâline döner. Sonradan elle değiştirilenlere dokunulmaz.', { fiyat: fmtNumber(b.prices), durum: fmtNumber(b.availability) }) + taxCount(b.taxes)}
          confirmLabel={t('Geri al')}
          busy={undo.isPending}
          error={undo.error}
          onConfirm={() =>
            confirm === b.id &&
            undo.mutate(confirm, {
              onSuccess: (x) => {
                setResult(x);
                setConfirm(null);
              },
            })
          }
          onClose={() => setConfirm(null)}
        />
      )}
      <ErrorAlert error={q.error} />
    </Box>
  );
}
