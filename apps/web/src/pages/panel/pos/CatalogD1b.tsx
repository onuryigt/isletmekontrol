/**
 * D1b: satış kataloğunun ekleri — kategori tipi alanı, satır menüsü (⋯),
 * arşivlemede 5 saniyelik "Geri al" bildirimi, kategori kopyalama penceresi,
 * seçili kategorinin başlığı (adresli kategori görünümü) ve toplu fiyatın
 * tek adımda geri alınması.
 */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import MoreHorizIcon from '@mui/icons-material/MoreHoriz';
import UndoIcon from '@mui/icons-material/Undo';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { type ReactNode, useId, useRef, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import type { CategoryKind, MenuCategory } from '../../../lib/pos';
import { CATEGORY_KIND_HINT, CATEGORY_KIND_LABEL, CATEGORY_KINDS, kindOf, POS_PRICE_BATCH_INVALIDATE, type PriceBatchUndo, useLastPriceBatch } from '../../../lib/posD1b';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { categoryTree } from '../../../lib/posCatalog';
import { type BulkRestoreResult, restoreText, useBulkMove, useBulkUnarchive } from '../../../lib/posCatalogBulk';
import { useAccountMutation } from '../../../lib/queries';
import { imageSrc } from '../../pos/CatalogPane';
import { t, tx } from '../../../i18n';

// ---- Kategori tipi ----

export function CategoryKindField({ value, onChange }: { value: CategoryKind; onChange(v: CategoryKind): void }) {
  return (
    <TextField select label={t('Kategori tipi')} value={value} onChange={(e) => onChange(e.target.value as CategoryKind)} helperText={t(CATEGORY_KIND_HINT[value])}>
      {CATEGORY_KINDS.map((k) => (
        <MenuItem key={k} value={k}>
          {t(CATEGORY_KIND_LABEL[k])}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Ana ürünler dışındaki tipler için küçük rozet. */
export function CategoryKindBadge({ category }: { category: Pick<MenuCategory, 'kind'> | undefined }) {
  const k = kindOf(category);
  if (k === 'MAIN') return null;
  return <StatusBadge status={k === 'EXCLUDED' ? 'behind' : 'info'} label={t(CATEGORY_KIND_LABEL[k])} />;
}

// ---- Satır menüsü ----

export interface RowAction {
  aria?: string;
  label: string;
  onClick(): void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}

/** "⋯" düğmesi ve menüsü; düğme 44 px dokunma hedefi. */
export function RowMenu({ label, actions }: { label: string; actions: RowAction[] }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const menuId = useId();
  const shown = actions.filter(Boolean);
  if (!shown.length) return null;
  return (
    <>
      <IconButton aria-label={label} aria-haspopup="menu" aria-controls={anchor ? menuId : undefined} aria-expanded={anchor ? 'true' : undefined} onClick={(e) => setAnchor(e.currentTarget)} sx={{ width: 44, height: 44 }}>
        <MoreHorizIcon />
      </IconButton>
      <Menu id={menuId} anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ list: { 'aria-label': label } }}>
        {shown.map((a) => (
          <MenuItem
            key={a.label}
            aria-label={a.aria}
            disabled={a.disabled}
            onClick={() => {
              setAnchor(null);
              a.onClick();
            }}
            sx={{ minHeight: 44, color: a.danger ? 'error.main' : undefined }}
          >
            {a.icon && <ListItemIcon sx={{ color: 'inherit' }}>{a.icon}</ListItemIcon>}
            <ListItemText>{a.label}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

// ---- Arşivde "Geri al" bildirimi ----

/**
 * Arşivleme onay sormaz; 5 saniye "Geri al" bildirimi gösterilir. Bildirim
 * odak çalmaz; ekran okuyucuya duyurulur (Snackbar `role="alert"` değil,
 * içerik `status`).
 */
export function useArchiveUndo(kind: 'item' | 'category') {
  const [last, setLast] = useState<{ id: string; name: string } | null>(null);
  const restore = useAccountMutation((api, id: string) => api.patch(kind === 'item' ? `/pos/menu/items/${id}` : `/pos/menu/categories/${id}`, { archived: false }), POS_MENU_INVALIDATE);
  const notify = (id: string, name: string) => {
    restore.reset();
    setLast({ id, name });
  };

  const element = (
    <>
      <Snackbar
        open={!!last}
        autoHideDuration={5000}
        onClose={(_, reason) => reason !== 'clickaway' && setLast(null)}
        message={<span role="status">{last ? (kind === 'item' ? t('"{ad}" ürünü arşivlendi.', { ad: last.name }) : t('"{ad}" kategorisi arşivlendi.', { ad: last.name })) : ''}</span>}
        action={
          <Button
            color="inherit"
            startIcon={<UndoIcon />}
            disabled={restore.isPending}
            onClick={() => last && restore.mutate(last.id, { onSuccess: () => setLast(null) })}
            sx={{ minHeight: 44, fontWeight: 700 }}
          >
            {t('Geri al')}
          </Button>
        }
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
      <ErrorAlert error={restore.error} />
    </>
  );
  return { notify, element };
}

// ---- Kategori kopyalama ----

export function CopyCategoryDialog({ category, onClose, onCopied }: { category: MenuCategory; onClose(): void; onCopied?(id: string): void }) {
  const [withItems, setWithItems] = useState(category.itemCount > 0);
  const copy = useAccountMutation((api, body: { withItems: boolean }) => api.post<{ id: string; name: string; copiedItems: number }>(`/pos/menu/categories/${category.id}/copy`, body), POS_MENU_INVALIDATE);
  return (
    <Dialog open onClose={copy.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-cat-copy-title">
      <DialogTitle id="pos-cat-copy-title">{t('Kategoriyi kopyala')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 1.5 }}>
          {t('"{ad} (kopya)" adıyla yeni bir kategori açılır: renk, tip, rapor kategorisi, diğer diller ve satış ekranı ayarı aynen alınır.', { ad: category.name })}
        </DialogContentText>
        <FormControlLabel
          control={<Checkbox checked={withItems} onChange={(e) => setWithItems(e.target.checked)} disabled={category.itemCount === 0} />}
          label={category.itemCount ? t('{adet} ürünü de kopyala (fiyatları ve seçenek bağlarıyla)', { adet: category.itemCount }) : t('Bu kategoride ürün yok')}
        />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('Kısa kod, barkod ve görsel işletmede tekil olduğu için kopyalanmaz.')}
        </Typography>
        <ErrorAlert error={copy.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={copy.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" startIcon={<ContentCopyIcon />} disabled={copy.isPending} onClick={() => copy.mutate({ withItems }, { onSuccess: (r) => { onCopied?.(r.id); onClose(); } })}>
          {t('Kopyala')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- Seçili kategorinin başlığı ----

export function CategoryHeader({
  category,
  parent,
  parentPath,
  count,
  canEdit,
  actions,
  onClose,
}: {
  category: MenuCategory;
  parent: MenuCategory | undefined;
  /** menu2: üst kategorilerin tam yolu ("Ana › Alt"); yoksa üst kategorinin adı. */
  parentPath?: string;
  count: number;
  canEdit: boolean;
  actions: ReactNode;
  /** Kategori görünümünden çıkış (bütün ürünler). */
  onClose(): void;
}) {
  const ds = useDs();
  return (
    <Box
      role="region"
      aria-label={t('{ad} kategorisi', { ad: category.name })}
      sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap', p: 1.5, mb: 2, borderRadius: 2, border: `1px solid ${ds.line}`, bgcolor: ds.surface2 }}
    >
      <IconButton aria-label={t('Bütün ürünlere dön')} onClick={onClose} sx={{ width: 44, height: 44 }}>
        <ArrowBackIcon />
      </IconButton>
      {category.imageUrl ? (
        <Box component="img" src={imageSrc(category.imageUrl)} alt="" sx={{ width: 56, height: 56, borderRadius: 1.5, objectFit: 'cover', flex: 'none' }} />
      ) : (
        <Box aria-hidden sx={{ width: 12, height: 56, borderRadius: 1, bgcolor: category.color ?? ds.line2, flex: 'none' }} />
      )}
      <Box sx={{ flex: 1, minWidth: 160 }}>
        {parent && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
            {parentPath || parent.name} ›
          </Typography>
        )}
        <Typography component="h3" sx={{ fontWeight: 700, fontSize: 18 }}>
          {t('{kategori} · {adet} ürün', { kategori: category.name, adet: count })}
        </Typography>
        <Stack direction="row" spacing={0.75} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
          <CategoryKindBadge category={category} />
          {category.showOnPos === false && <StatusBadge status="locked" label={t('Satış ekranında gizli')} />}
          {category.archived && <StatusBadge status="locked" label={t('Arşivde')} />}
        </Stack>
      </Box>
      {canEdit && (
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {actions}
        </Stack>
      )}
    </Box>
  );
}

// ---- Toplu fiyatı geri al ----

const SOURCE_LABEL = { BULK: tx('Toplu fiyat'), IMPORT: tx('Excel ile fiyat') } as const;

type SkippedField = NonNullable<PriceBatchUndo['branchSkipped']>[number];

function undoValue(value: SkippedField['current']) {
  if (value === null) return t('Varsayılan fiyat');
  if (typeof value === 'boolean') return value ? t('Satışta') : t('Satışa kapalı');
  return fmtMoney(value);
}

function UndoResult({ result, close }: { result: PriceBatchUndo; close(): void }) {
  const groups = new Map<string, SkippedField[]>();
  // Eski liste her şube ve ürün için tek ad, yeni liste her alan için bir kayıt döndürür.
  const occurrences = new Map<string, number>();
  for (const field of result.branchSkipped ?? []) {
    const key = field.itemId + '/' + field.branchId;
    const group = groups.get(key);
    if (group) group.push(field);
    else {
      groups.set(key, [field]);
      const label = field.itemName + ' (' + field.branchName + ')';
      occurrences.set(label, (occurrences.get(label) ?? 0) + 1);
    }
  }
  const skipped = result.skipped.filter(name => {
    const count = occurrences.get(name) ?? 0;
    if (!count) return true;
    occurrences.set(name, count - 1);
    return false;
  });
  const changed = result.prices || result.taxes || result.cancelled || result.branchPrices || result.branchAvailability;
  return (
    <Alert severity={!changed || skipped.length || groups.size ? 'warning' : 'success'} sx={{ mb: 2, overflowWrap: 'anywhere' }} onClose={close}>
      {!changed && <b>{t('Geri alınan değişiklik yok.')}</b>}
      {!!(result.prices || result.taxes || result.cancelled) && <div>
        {t('Toplu değişiklik geri alındı: {fiyat} fiyat, {kdv} KDV oranı eski hâline döndü', { fiyat: result.prices, kdv: result.taxes })}
        {result.cancelled ? t(', {adet} ileri tarihli fiyat iptal edildi', { adet: result.cancelled }) : ''}.
      </div>}
      {!!(result.branchPrices || result.branchAvailability) && <div>
        {t('Geri alınan şube fiyatı: {fiyat} · Satış durumu: {durum}', { fiyat: result.branchPrices ?? 0, durum: result.branchAvailability ?? 0 })}
      </div>}
      {skipped.length > 0 && <div>{t(' Sonradan değiştirildiği için dokunulmayan: {urunler}{kalan}.', { urunler: skipped.slice(0, 5).join(', '), kalan: skipped.length > 5 ? t(' ve {adet} ürün daha', { adet: skipped.length - 5 }) : '' })}</div>}
      {groups.size > 0 && <Box component="ul" sx={{ m: 0, mt: 1, pl: 2, maxHeight: 260, overflow: 'auto' }} tabIndex={0}>
        {[...groups].map(([key, fields]) => <li key={key}>
          <bdi>{fields[0].itemName} ({fields[0].branchName})</bdi>
          {fields.some(f => f.reason === 'NO_ACCESS') ? <div>{t('Şube yetkisi yok veya bölüm kapalı. Değişiklik yapılmadı.')}</div>
            : fields.map(f => <div key={f.field}>
              {f.field === 'price' ? t('Fiyat') : t('Satış durumu')} · {t('Sonradan değiştirildi. Önce: {eski} · Excel: {excel} · Şimdi: {yeni}', {
                eski: undoValue(f.previous), excel: undoValue(f.imported), yeni: undoValue(f.current),
              })}
            </div>)}
        </li>)}
      </Box>}
    </Alert>
  );
}

/**
 * Son toplu fiyat değişikliğinin özeti ve "Geri al" düğmesi (D1b-3). İleri
 * tarihli fiyatlar iptal edilir; uygulanmış olanlar eski fiyata döner.
 * Sonradan elle değiştirilen ürünlere dokunulmaz; adları bildirilir.
 */
export function UndoBatchBar({ businessId }: { businessId: string }) {
  return <BatchUndo key={businessId} businessId={businessId} />;
}

function BatchUndo({ businessId }: { businessId: string }) {
  const q = useLastPriceBatch(businessId);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [result, setResult] = useState<PriceBatchUndo | null>(null);
  const undo = useAccountMutation((api, id: string) => api.post<PriceBatchUndo>(`/pos/menu/price-batches/${id}/undo`, {}), [...POS_PRICE_BATCH_INVALIDATE, 'pos-price-history']);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const b = q.data?.batch;
  return (
    <Box aria-live="polite">
      {result && <UndoResult result={result} close={() => setResult(null)} />}
      {b && (
        <Alert
          severity="info"
          icon={<UndoIcon />}
          sx={{ mb: 2, alignItems: 'center' }}
          action={
            <Button color="inherit" variant="outlined" onClick={() => setConfirm(b.id)} aria-label={t('Son toplu değişikliği geri al')} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>
              {t('Geri al')}
            </Button>
          }
        >
          <b>{t('Son toplu değişiklik')}</b> ({t(SOURCE_LABEL[b.source])}, {fmtDateTime(b.createdAt)}
          {b.createdByName ? `, ${b.createdByName}` : ''}): {t('{adet} ürün', { adet: b.itemCount })}
          {b.scheduledCount ? t(', {adet} fiyat {tarih} için planlı', { adet: b.scheduledCount, tarih: b.effectiveFrom ? fmtDateTime(b.effectiveFrom) : t('ileri tarih') }) : ''}
          {b.reason ? ` · "${b.reason}"` : ''}{t('. Tek adımda geri alınabilir.')}
        </Alert>
      )}
      <ErrorAlert error={undo.error} />
      {b && confirm === b.id && (
        <Dialog open onClose={undo.isPending ? undefined : () => setConfirm(null)} maxWidth="xs" fullWidth aria-labelledby="pos-undo-title" TransitionProps={{ onEntered: () => confirmRef.current?.focus() }}>
          <DialogTitle id="pos-undo-title">{t('Toplu değişikliği geri al')}</DialogTitle>
          <DialogContent>
            <DialogContentText>
              {!!(b.branchPriceCount || b.branchAvailabilityCount) && !!(b.priceCount || b.taxCount) && <>
                {t('Varsayılan fiyat: {fiyat} · KDV: {kdv}', { fiyat: b.priceCount, kdv: b.taxCount })}<br />
              </>}
              {b.branchPriceCount || b.branchAvailabilityCount
                ? t('{adet} ürün · Şube fiyatı: {fiyat} · Satış durumu: {durum}', { adet: b.itemCount, fiyat: b.branchPriceCount ?? 0, durum: b.branchAvailabilityCount ?? 0 })
                : t('{adet} ürünün fiyatı ve KDV oranı bu değişiklikten önceki hâline döner', { adet: b.itemCount })}{b.scheduledCount ? t('; bekleyen {adet} ileri tarihli fiyat iptal edilir', { adet: b.scheduledCount }) : ''}{t('. Geri alma fiyat değişikliği raporuna yazılır. Sonradan elle değiştirilen ürünlere dokunulmaz.')}
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirm(null)} disabled={undo.isPending}>{t('Vazgeç')}</Button>
            <Button
              ref={confirmRef}
              variant="contained"
              color="warning"
              disabled={undo.isPending}
              onClick={() =>
                undo.mutate(b.id, {
                  onSuccess: (r) => {
                    setResult(r);
                    setConfirm(null);
                  },
                })
              }
            >
              {t('Geri al')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}

// ---- Rehber ----

export interface GuideStep {
  title: string;
  text: string;
  action?: { label: string; onClick(): void };
}

/**
 * "Rehber · 2 dk" (A·P-54): kataloğu baştan kurmanın adımları; her adımda
 * ilgili işi açan düğme. Klavyeyle İleri/Geri, Esc ile kapanır; ilerleme
 * ekran okuyucuya "Adım 2 / 6" diye okunur.
 */
export function CatalogGuide({ steps, onClose }: { steps: GuideStep[]; onClose(): void }) {
  const [i, setI] = useState(0);
  const step = steps[i];
  const last = i === steps.length - 1;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="pos-guide-title" aria-describedby="pos-guide-text">
      <DialogTitle id="pos-guide-title">{t('Satış kataloğu rehberi')}</DialogTitle>
      <DialogContent>
        <Stack direction="row" spacing={0.75} sx={{ mb: 2 }} aria-hidden>
          {steps.map((s, n) => (
            <Box key={s.title} sx={{ flex: 1, height: 6, borderRadius: 3, bgcolor: n <= i ? 'primary.main' : 'action.hover' }} />
          ))}
        </Stack>
        <Typography variant="overline" color="text.secondary" role="status">
          {t('Adım {sira} / {toplam}', { sira: i + 1, toplam: steps.length })}
        </Typography>
        <Typography variant="h6" component="h3" sx={{ mb: 1 }}>
          {step.title}
        </Typography>
        <Typography id="pos-guide-text" color="text.secondary">
          {step.text}
        </Typography>
        {step.action && (
          <Button
            variant="outlined"
            sx={{ mt: 2, minHeight: 44 }}
            onClick={() => {
              step.action!.onClick();
              onClose();
            }}
          >
            {step.action.label}
          </Button>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ mr: 'auto' }}>
          {t('Kapat')}
        </Button>
        <Button disabled={i === 0} onClick={() => setI(i - 1)}>
          {t('Geri')}
        </Button>
        {last ? (
          <Button variant="contained" onClick={onClose}>
            {t('Bitir')}
          </Button>
        ) : (
          <Button variant="contained" onClick={() => setI(i + 1)}>
            {t('İleri')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

// ---- Toplu taşıma ve toplu arşivde "Geri al" ----

/** Seçili ürünleri başka kategoriye taşır; ürünler hedefin sonuna, kendi sıralarıyla eklenir. */
export function BulkMoveDialog({
  businessId,
  ids,
  categories,
  onClose,
  onMoved,
}: {
  businessId: string;
  ids: string[];
  categories: MenuCategory[];
  onClose(): void;
  onMoved(text: string): void;
}) {
  const [target, setTarget] = useState('');
  const move = useBulkMove();
  const choices = categoryTree(categories.filter((c) => !c.archived));
  return (
    <Dialog open onClose={move.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-bulk-move-title">
      <DialogTitle id="pos-bulk-move-title">{t('{adet} ürünü taşı', { adet: ids.length })}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{t('Ürünler seçtiğiniz kategorinin sonuna eklenir. Fiyat, seçenek ve reçete bağları değişmez.')}</DialogContentText>
        {choices.length === 0 ? (
          <Alert severity="info">{t('Taşınacak kategori yok; önce bir kategori açın.')}</Alert>
        ) : (
          <TextField select fullWidth label={t('Hedef kategori')} value={target} onChange={(e) => setTarget(e.target.value)}>
            {choices.map(({ category: c, depth }) => (
              <MenuItem key={c.id} value={c.id} sx={{ pl: depth ? 4 : 2 }}>
                {depth ? '↳ ' : ''}
                {c.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <ErrorAlert error={move.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={move.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!target || move.isPending}
          onClick={() =>
            move.mutate(
              { businessId, ids, menuCategoryId: target },
              { onSuccess: (r) => onMoved(r.moved ? t('{moved} ürün "{category}" kategorisine taşındı.', { moved: r.moved, category: r.category }) : t('Seçili ürünler zaten "{category}" kategorisinde.', { category: r.category })) },
            )
          }
        >
          {t('Taşı')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Toplu arşivden sonra 8 sn "Geri al"; geri almada çakışan ürünler atlanır ve adlarıyla yazılır. */
export function useBulkArchiveUndo(businessId: string | undefined) {
  const [last, setLast] = useState<string[] | null>(null);
  const [result, setResult] = useState<BulkRestoreResult | null>(null);
  const restore = useBulkUnarchive();
  const notify = (ids: string[]) => {
    restore.reset();
    setResult(null);
    setLast(ids.length ? ids : null);
  };
  const undo = () =>
    last &&
    businessId &&
    restore.mutate({ businessId, ids: last }, { onSuccess: (r) => { setLast(null); if (r.skipped.length) setResult(r); } });
  const element = (
    <>
      <Snackbar
        open={!!last}
        autoHideDuration={8000}
        onClose={(_, reason) => reason !== 'clickaway' && setLast(null)}
        message={<span role="status">{last ? t('{adet} ürün arşivlendi.', { adet: last.length }) : ''}</span>}
        action={
          <Button color="inherit" startIcon={<UndoIcon />} disabled={restore.isPending} onClick={undo} sx={{ minHeight: 44, fontWeight: 700 }}>
            {t('Geri al')}
          </Button>
        }
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
      <ErrorAlert error={restore.error} />
      {result && <BulkSkipAlert result={result} onClose={() => setResult(null)} />}
    </>
  );
  return { notify, element };
}

/** Arşivden çıkarılamayan ürünler ve nedenleri. */
export function BulkSkipAlert({ result, onClose }: { result: BulkRestoreResult; onClose(): void }) {
  return (
    <Alert severity="warning" onClose={onClose} sx={{ my: 1.5 }}>
      {restoreText(result)} {t('Atlananların kodunu ya da barkodunu değiştirip tek tek geri alabilirsiniz:')}
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {result.skipped.map((s) => (
          <li key={s.id}>
            <strong>{s.name}</strong>: {s.reason}
          </li>
        ))}
      </Box>
    </Alert>
  );
}
