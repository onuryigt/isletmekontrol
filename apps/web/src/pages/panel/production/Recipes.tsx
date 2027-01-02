/**
 * Üretim reçeteleri (yarı mamul): kategoriye göre gruplu liste, kategori ve
 * seferlik süre ayarı, rota (adımlar), sürüm geçmişi, sürüm önerisi ve dört gözle onay/ret;
 * onay bekleyen sürümler listesi.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Link,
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
import { Fragment, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDateTime, fmtMoney, fmtNumber, fmtSignedPct } from '../../../lib/format';
import {
  fmtMinutes,
  type PendingVersion,
  PRODUCTION_INVALIDATE,
  type ProductionRecipe,
  type RecipeVersion,
  STEP_CHANGE,
  useFromMenuOptions,
  usePendingVersions,
  useProductionCategories,
  useProductionLines,
  useProductionRecipes,
  useVersions,
  type VersionCost,
  type VersionList,
} from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, fmtUnitCost, parseQty, useProductLookup } from '../../../lib/stock';
import { Filters, numCell, QtyField, ReasonDialog, SearchField, useUrlParam } from '../stock/common';
import { type LineDraft, LinesEditor, linesOut, newLine, newStep, sameSteps, type StepDraft, StepsEditor, StepsList, stepsOut, stepsTotal } from './parts';
import { costChanges, ExtraCostFields, extraDraft, extraRows, extrasOut, knowsWasteQuantity, lineText, RecipeTrial } from '../stock/recipeCosts';
import { t, tx, withSign } from '../../../i18n';

export const FOUR_EYES_HINT = tx('Öneren kişi onaylayamaz; ikinci bir yetkili karar vermeli.');

const NO_CATEGORY = 'yok';

export function RecipesTab({ businessId }: { businessId: string | undefined }) {
  const recipes = useProductionRecipes(businessId);
  const categories = useProductionCategories(businessId);
  const [cat, setCat] = useUrlParam('kategori');
  const [q, setQ] = useState('');
  const [settings, setSettings] = useState<ProductionRecipe | null>(null);
  const [route, setRoute] = useState<ProductionRecipe | null>(null);
  const [fromMenu, setFromMenu] = useState(false);
  const [versions, setVersions] = useUrlParam('recete');
  const data = recipes.data;
  const text = q.trim().toLocaleLowerCase('tr');
  const rows = (data?.items ?? []).filter((r) => (!cat ? true : cat === NO_CATEGORY ? !r.category : r.category?.id === cat) && (!text || r.name.toLocaleLowerCase('tr').includes(text) || r.productName.toLocaleLowerCase('tr').includes(text)));
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; items: ProductionRecipe[] }>();
    for (const r of rows) {
      const key = r.category?.id ?? NO_CATEGORY;
      const g = m.get(key) ?? { name: r.category?.name ?? 'Kategorisiz', items: [] };
      g.items.push(r);
      m.set(key, g);
    }
    return [...m.entries()].sort(([a, x], [b, y]) => (a === NO_CATEGORY ? 1 : b === NO_CATEGORY ? -1 : x.name.localeCompare(y.name, 'tr')));
  }, [rows]);
  const seesCost = rows.some((r) => r.unitCost !== null);

  return (
    <>
      <Filters>
        <TextField select size="small" label={t('Kategori')} value={cat} onChange={(e) => setCat(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">{t('Bütün kategoriler')}</MenuItem>
          {(categories.data?.items ?? []).map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
          <MenuItem value={NO_CATEGORY}>{t('Kategorisiz')}</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder={t('Reçete ya da ürün adı')} />
        {data?.canManage && (
          <Button variant="outlined" onClick={() => setFromMenu(true)} sx={{ ml: { sm: 'auto' } }}>
            {t('Menüden oluştur')}
          </Button>
        )}
      </Filters>
      {recipes.isPending ? (
        <Loading rows={4} />
      ) : recipes.isError ? (
        <ErrorAlert error={recipes.error} onRetry={() => recipes.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState title={t('Üretim reçetesi yok')} text={t('Üretim, yarı mamul reçeteleriyle yapılır. Stok ▸ Reçeteler ekranından yarı mamul reçetesi yazın ya da bir menü reçetesinden oluşturun.')} />
      ) : rows.length === 0 ? (
        <EmptyState title={t('Bu süzgece uyan reçete yok')} />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label={t('Üretim reçeteleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Reçete')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {t('Verim')}
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {t('Seferlik süre')}
                </TableCell>
                <TableCell>{t('Sürüm')}</TableCell>
                {seesCost && (
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    {t('Birim maliyet')}
                  </TableCell>
                )}
                <TableCell align="right">{t('İşlem|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {groups.map(([key, g]) => (
                <Fragment key={key}>
                  <TableRow>
                    <TableCell colSpan={6} sx={{ bgcolor: 'action.hover', fontWeight: 600 }}>
                      {g.name} ({g.items.length})
                    </TableCell>
                  </TableRow>
                  {g.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link component="button" type="button" underline="hover" onClick={() => setVersions(r.id)} aria-label={t('{name} sürümleri', { name: r.name })} sx={{ textAlign: 'left' }}>
                          {r.name}
                        </Link>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {t('{n} malzeme', { n: r.lineCount })}
                          <Box component="span" sx={{ display: { sm: 'none' } }}>
                            {' '}
                            {t('· verim {miktar} {birim}', { miktar: fmtQty(r.yieldQuantity), birim: r.unit })} · {routeLabel(r)}
                          </Box>
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                        {fmtQty(r.yieldQuantity)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                        {routeLabel(r)}
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                          {r.versionNo !== null ? <Chip size="small" variant="outlined" label={t('{versionNo}. sürüm', { versionNo: r.versionNo })} /> : <Typography variant="body2" color="text.secondary">–</Typography>}
                          {r.pendingVersionNo !== null && <Chip size="small" color="warning" label={t('{pendingVersionNo}. sürüm onayda', { pendingVersionNo: r.pendingVersionNo })} />}
                        </Stack>
                      </TableCell>
                      {seesCost && (
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                          {r.unitCost === null ? '–' : fmtMoney(r.unitCost)}
                          {r.costIncomplete && (
                            <Typography variant="caption" color="warning.main" display="block">
                              {t('eksik')}
                            </Typography>
                          )}
                        </TableCell>
                      )}
                      <TableCell align="right">
                        {data.canManage && (
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            <Button size="small" onClick={() => setRoute(r)} aria-label={t('{name} rotası', { name: r.name })}>
                              {t('Rota')}
                            </Button>
                            <Button size="small" onClick={() => setSettings(r)} aria-label={t('{name} ayarları', { name: r.name })}>
                              {t('Ayarlar')}
                            </Button>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {fromMenu && businessId && <FromMenuDialog businessId={businessId} onClose={() => setFromMenu(false)} onCreated={(id) => { setFromMenu(false); setVersions(id); }} />}
      {settings && businessId && <SettingsDialog recipe={settings} businessId={businessId} onClose={() => setSettings(null)} />}
      {route && businessId && (
        <RouteDialog
          recipe={route}
          businessId={businessId}
          onClose={() => setRoute(null)}
          onVersions={() => {
            setRoute(null);
            setVersions(route.id);
          }}
        />
      )}
      {versions && businessId && <VersionsDialog recipeId={versions} businessId={businessId} onClose={() => setVersions('')} />}
    </>
  );
}

/**
 * Menü reçetesinden üretim reçetesi: menü ürününün ana malzemeleri porsiyon
 * sayısıyla çarpılıp reçetesiz bir yarı mamul kartına yazılır. "Menü hazır
 * ürünü düşsün" seçilirse satışta artık üretilmiş stok düşer.
 */
function FromMenuDialog({ businessId, onClose, onCreated }: { businessId: string; onClose(): void; onCreated(id: string): void }) {
  const q = useFromMenuOptions(businessId, true);
  const [menuId, setMenuId] = useState('');
  const [cardId, setCardId] = useState('');
  const [portions, setPortions] = useState('10');
  const [link, setLink] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<{ id: string }>('/production/recipes/from-menu', body), PRODUCTION_INVALIDATE);
  const d = q.data;
  const menu = d?.menus.find((m) => m.id === menuId);
  const card = d?.cards.find((c) => c.id === cardId);
  const n = parseQty(portions);
  const submit = () => {
    if (!menu) return setError(t('Menü ürününü seçin.'));
    if (!card) return setError(t('Üretilecek yarı mamul kartını seçin.'));
    if (!n || n < 1 || !Number.isInteger(n) || n > 10000) return setError(t('Porsiyon sayısını 1–10000 arasında tam sayı girin.'));
    setError(null);
    save.mutate({ menuRecipeId: menu.id, stockProductId: card.id, portionsPerBatch: n, linkMenu: link }, { onSuccess: (r) => onCreated(r.id) });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Menü reçetesinden üretim reçetesi')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !d ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : d.menus.length === 0 ? (
          <Alert severity="info">{t('Malzemesi yazılmış menü reçetesi yok. Önce Stok ▸ Reçeteler ekranından menü ürününün reçetesini yazın.')}</Alert>
        ) : d.cards.length === 0 ? (
          <Alert severity="info">{t('Reçetesi olmayan yarı mamul kartı yok. Stok ▸ Ürünler ekranında türü "Yarı mamul" olan bir kart açın (ör. "Hazır kek dilimi").')}</Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('Menü ürününün malzemeleri bir seferde üretilecek porsiyon sayısıyla çarpılır; reçetenin verimi porsiyon sayısı olur. Opsiyon malzemeleri aktarılmaz.')}
            </Typography>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField select size="small" label={t('Menü ürünü')} value={menuId} onChange={(e) => setMenuId(e.target.value)} required fullWidth>
                {d.menus.map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    {m.name}
                    {m.category ? ` · ${m.category}` : ''}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select size="small" label={t('Üretilecek yarı mamul')} value={cardId} onChange={(e) => setCardId(e.target.value)} required fullWidth>
                {d.cards.map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    {c.name} ({c.unit})
                  </MenuItem>
                ))}
              </TextField>
              <QtyField label={t('Bir seferde porsiyon')} value={portions} onChange={setPortions} required fullWidth />
            </Box>
            {menu && n && n > 0 && (
              <Box role="group" aria-label={t('Aktarılacak malzemeler')}>
                <Typography variant="subtitle2">{t('Bir sefer ({miktar} porsiyon) malzemesi', { miktar: fmtQty(n) })}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {menu.lines.map((l) => `${l.productName} ${fmtQty(l.quantity * n)} ${l.unit}`).join(' · ')}
                </Typography>
              </Box>
            )}
            <FormControlLabel
              control={<Switch checked={link} onChange={(e) => setLink(e.target.checked)} disabled={!d.canLink} />}
              label={card ? t('Satışta menü ürünü 1 {unit} {name} düşsün', { unit: card.unit, name: card.name }) : t('Satışta menü ürünü hazır ürünü düşsün')}
            />
            <Typography variant="caption" color="text.secondary">
              {d.canLink
                ? t('Açarsanız menü reçetesinin malzemeleri hazır ürünle değişir; satışta hammadde değil üretilmiş stok düşer. Kapalıysa menü reçetesi olduğu gibi kalır.')
                : t('Menü reçetesini değiştirmek işletmenin tamamını kapsayan stok yönetimi yetkisi ister; menü reçetesi olduğu gibi kalır.')}
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || !d || !d.menus.length || !d.cards.length}>
          {t('Oluştur')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Liste hücresi: adımlıysa adım sayısı ve sefer süresi, değilse seferlik süre. */
export function routeLabel(r: Pick<ProductionRecipe, 'stepCount' | 'routeMinutes' | 'batchMinutes'>): string {
  if (r.stepCount > 0) return t('{stepCount} adım · {fmtMinutes}', { stepCount: r.stepCount, fmtMinutes: fmtMinutes(r.routeMinutes) });
  return r.batchMinutes ? fmtMinutes(r.batchMinutes) : t('Girilmemiş');
}

/**
 * Rota: reçetenin sıralı adımları. Sürümle yönetilen reçetede adımlar
 * yalnız sürüm önerisiyle değişir; burada salt okunur gösterilir.
 */
function RouteDialog({ recipe, businessId, onClose, onVersions }: { recipe: ProductionRecipe; businessId: string; onClose(): void; onVersions(): void }) {
  const q = useVersions(recipe.id);
  const lines = useProductionLines({ businessId }, !recipe.versioned);
  const [steps, setSteps] = useState<StepDraft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.put(`/production/recipes/${recipe.id}/steps`, body), PRODUCTION_INVALIDATE);
  const current = q.data?.recipe.steps ?? [];
  const draft = steps ?? (q.data ? current.map((st) => newStep(st)) : []);
  const out = stepsOut(draft);
  const submit = () => {
    if (typeof out === 'string') return setError(out);
    setError(null);
    save.mutate({ steps: out }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{recipe.name}{t(': rota')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : recipe.versioned ? (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Alert severity="info">{t('Bu reçete sürümle yönetiliyor; adımlar da sürüm önerisiyle ve ikinci bir yetkilinin onayıyla değişir.')}</Alert>
            <StepsList steps={current} />
          </Stack>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('Adımlar sırayla yapılır. Süre bir sefer ({miktar} {birim}) içindir; hazırlık iş emri başına bir kez eklenir. Hat seçilen adım o hattın kapasitesinden düşer, hatsız adım iş emrinin hattından.', { miktar: fmtQty(recipe.yieldQuantity), birim: recipe.unit })}
            </Typography>
            {lines.isError && <ErrorAlert error={lines.error} onRetry={() => lines.refetch()} />}
            <StepsEditor steps={draft} onChange={setSteps} lines={lines.data?.items ?? []} />
            {typeof out !== 'string' && out.length > 0 && (
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {t('Bir sefer:')}{' '}{fmtMinutes(stepsTotal(out))}
              </Typography>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {recipe.versioned && <Button onClick={onVersions}>{t('Sürümlere git')}</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={save.isPending}>{recipe.versioned ? t('Kapat') : t('Vazgeç')}</Button>
        {!recipe.versioned && (
          <Button variant="contained" onClick={submit} disabled={save.isPending || q.isPending}>
            {t('Kaydet')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function SettingsDialog({ recipe, businessId, onClose }: { recipe: ProductionRecipe; businessId: string; onClose(): void }) {
  const categories = useProductionCategories(businessId);
  const [categoryId, setCategoryId] = useState(recipe.category?.id ?? '');
  const [minutes, setMinutes] = useState(recipe.batchMinutes ? String(recipe.batchMinutes) : '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.patch(`/production/recipes/${recipe.id}`, body), PRODUCTION_INVALIDATE);
  const submit = () => {
    const m = minutes.trim() ? Number(minutes) : null;
    if (m !== null && (!Number.isInteger(m) || m < 1 || m > 10080)) return setError(t('Süreyi 1–10080 arasında tam dakika olarak girin.'));
    setError(null);
    save.mutate({ categoryId: categoryId || null, batchMinutes: m }, { onSuccess: onClose });
  };
  const options = (categories.data?.items ?? []).filter((c) => !c.archived || c.id === recipe.category?.id);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{recipe.name}{t(': ayarlar')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select size="small" label={t('Kategori')} value={options.some((c) => c.id === categoryId) ? categoryId : ''} onChange={(e) => setCategoryId(e.target.value)} fullWidth>
            <MenuItem value="">{t('Kategorisiz')}</MenuItem>
            {options.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label={t('Seferlik hazırlık süresi (dakika)')}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
            helperText={t('Bir seferde {miktar} {unit} üretimin süresi; hat kapasitesi bununla hesaplanır.', { miktar: fmtQty(recipe.yieldQuantity), unit: recipe.unit })}
            fullWidth
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Sürümler
// ---------------------------------------------------------------------------

function CostPreview({ cost }: { cost: VersionCost }) {
  const up = cost.diff !== null && cost.diff > 0;
  return (
    <Box sx={{ mt: 1, p: 1, borderRadius: 1, bgcolor: 'action.hover' }} role="group" aria-label={t('Birim maliyet farkı')}>
      <Typography variant="body2">
        {t('Birim maliyet (yarı mamul birimi başına):')}{' '}{cost.current === null ? '–' : fmtUnitCost(cost.current)} → <strong>{cost.proposed === null ? '–' : fmtUnitCost(cost.proposed)}</strong>
        {cost.diff !== null && (
          <Box component="span" sx={{ ml: 1, color: up ? 'error.main' : 'success.main', fontWeight: 600 }}>
            {withSign(up ? '+' : '', fmtUnitCost(cost.diff))}
            {cost.pct !== null ? ` (${fmtSignedPct(cost.pct, 2)})` : ''}
          </Box>
        )}
      </Typography>
      {cost.incomplete && (
        <Typography variant="caption" color="text.secondary" display="block">
          {t('Bazı malzemelerin alış fiyatı yok; fark eksik hesaplandı.')}
        </Typography>
      )}
      {cost.menuCount > 0 && (
        <Typography variant="caption" color="text.secondary" display="block">
          {t('Etkilenen menü reçeteleri ({n}):', { n: cost.menuCount })} {cost.menus.join(', ')}
          {cost.menuCount > cost.menus.length ? '…' : ''}
        </Typography>
      )}
    </Box>
  );
}

function VersionCard({ v, changes, canApprove, onApprove, onReject }: { v: RecipeVersion; changes: string[]; canApprove: boolean; onApprove(note?: string): void; onReject(): void }) {
  const [note, setNote] = useState('');
  const needsNote = !!v.cost?.noteRequired;
  const tone = v.status === 'APPROVED' ? 'success' : v.status === 'PENDING' ? 'warning' : v.status === 'REJECTED' ? 'error' : 'default';
  return (
    <Card variant="outlined" sx={{ p: 1.5 }} aria-label={t('{versionNo}. sürüm', { versionNo: v.versionNo })} role="group">
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Typography variant="subtitle2">{t('{n}. sürüm', { n: v.versionNo })}</Typography>
        <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={v.statusLabel} />
        <Typography variant="caption" color="text.secondary">
          {t('verim {miktar}', { miktar: fmtQty(v.yieldQuantity) })} · {fmtMinutes(v.batchMinutes)}
        </Typography>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {v.changeNote}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {v.lines.map(lineText).join(' · ')}
      </Typography>
      {changes.length > 0 && (
        <Typography variant="body2" sx={{ mt: 0.5, fontWeight: 600 }}>
          {changes.join(' · ')}
        </Typography>
      )}
      {v.steps && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {t('Rota:')}{' '}{v.steps.length ? v.steps.map((st) => `${st.stepNo}. ${st.name} ${fmtMinutes(st.minutes)}`).join(' → ') : t('adımsız')}
        </Typography>
      )}
      {v.stepChanges && v.stepChanges.length > 0 && (
        <Stack component="ul" spacing={0.5} aria-label={t('{versionNo}. sürüm rota farkı', { versionNo: v.versionNo })} sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.5 }}>
          {v.stepChanges.map((c) => (
            <Stack component="li" key={`${c.kind}-${c.name}`} direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Chip size="small" variant="outlined" color={STEP_CHANGE[c.kind].tone} label={t(STEP_CHANGE[c.kind].label)} />
              <Typography variant="body2" sx={{ fontWeight: 600, textDecoration: c.kind === 'removed' ? 'line-through' : undefined }}>
                {c.name}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {c.details.join(' · ')}
              </Typography>
            </Stack>
          ))}
        </Stack>
      )}
      {v.stepChanges && v.stepChanges.length === 0 && (
        <Typography variant="caption" color="text.secondary" display="block">
          {t('Rota değişmedi.')}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
        {t('Öneren:')}{' '}{v.submittedByName ?? '–'} · {fmtDateTime(v.submittedAt)}
        {v.decidedAt && t(' · Karar: {kisi} · {zaman}', { kisi: v.decidedByName ?? '–', zaman: fmtDateTime(v.decidedAt) })}
        {v.decisionNote ? ` · ${v.decisionNote}` : ''}
      </Typography>
      {v.cost && <CostPreview cost={v.cost} />}
      {v.status === 'PENDING' && v.canDecide && needsNote && (
        <TextField
          size="small"
          fullWidth
          sx={{ mt: 1 }}
          label={t('Karar notu')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          helperText={t('Maliyet belirgin artıyor; onay için gerekçe yazın.')}
          slotProps={{ htmlInput: { maxLength: 500 } }}
        />
      )}
      {v.status === 'PENDING' && v.canDecide && (
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button size="small" variant="contained" onClick={() => onApprove(note.trim() || undefined)} disabled={needsNote && note.trim().length < 3}>
            {t('Onayla')}
          </Button>
          <Button size="small" color="error" variant="outlined" onClick={onReject}>
            {t('Reddet')}
          </Button>
        </Stack>
      )}
      {v.status === 'PENDING' && !v.canDecide && (v.submittedByMe || canApprove) && (
        <Alert severity="info" sx={{ mt: 1 }}>
          {v.submittedByMe ? t(FOUR_EYES_HINT) : t('Bu sürüme karar veremezsiniz.')}
        </Alert>
      )}
    </Card>
  );
}

/** Sürümün, kendinden önceki geçerli sürüme (bekleyende geçerli reçeteye) göre fire ve ek kalem farkı. */
function versionChanges(d: VersionList, v: RecipeVersion): string[] {
  const older = d.items.filter((x) => x.versionNo < v.versionNo && x.status !== 'REJECTED').sort((a, b) => b.versionNo - a.versionNo);
  if (v.status !== 'PENDING' && !older.length) return [];
  const before = v.status === 'PENDING' ? { lines: d.recipe.lines, extras: d.recipe } : { lines: older[0].lines, extras: older.find((x) => x.extraCosts)?.extraCosts ?? {} };
  return costChanges(before, { lines: v.lines, extras: v.extraCosts });
}

function VersionsDialog({ recipeId, businessId, onClose }: { recipeId: string; businessId: string; onClose(): void }) {
  const q = useVersions(recipeId);
  const d = q.data;
  const [proposing, setProposing] = useState(false);
  const [rejecting, setRejecting] = useState<RecipeVersion | null>(null);
  const decide = useDecide();
  const pending = d?.items.find((v) => v.status === 'PENDING');
  return (
    <Dialog open onClose={decide.isPending ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{d ? t('{name}: sürümler', { name: d.recipe.name }) : t('Reçete sürümleri')}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !d ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : proposing ? (
          <ProposeForm d={d} businessId={businessId} onDone={() => setProposing(false)} />
        ) : (
          <Stack spacing={1.5}>
            <Typography variant="body2" color="text.secondary">
              {t('Geçerli reçete: verim {miktar}', { miktar: fmtQty(d.recipe.yieldQuantity) })}, {fmtMinutes(d.recipe.batchMinutes)} · {d.recipe.lines.map(lineText).join(' · ') || t('malzeme yok')}
              {extraRows(d.recipe).map((e) => ` · ${e.label} ${fmtMoney(e.amount)}`).join('')}
            </Typography>
            <StepsList steps={d.recipe.steps} label={t('Geçerli rota')} />
            <ErrorAlert error={decide.error} />
            {d.items.length === 0 ? (
              <Alert severity="info">{t('Bu reçetenin sürüm geçmişi yok. İlk değişiklik önerisinde mevcut içerik 1. sürüm olarak kaydedilir.')}</Alert>
            ) : (
              d.items.map((v) => (
                <VersionCard
                  key={v.id}
                  v={v}
                  changes={versionChanges(d, v)}
                  canApprove={d.canApprove}
                  onApprove={(note) => decide.mutate({ id: v.id, action: 'approve', body: note ? { note } : {} })}
                  onReject={() => setRejecting(v)}
                />
              ))
            )}
          </Stack>
        )}
      </DialogContent>
      {!proposing && (
        <DialogActions>
          {d?.canPropose && (
            <Button variant="outlined" onClick={() => setProposing(true)} disabled={!!pending} title={pending ? t('Önce bekleyen sürüm için karar verilmeli') : undefined}>
              {t('Değişiklik öner')}
            </Button>
          )}
          <Box sx={{ flex: 1 }} />
          <Button onClick={onClose} disabled={decide.isPending}>{t('Kapat')}</Button>
        </DialogActions>
      )}
      {rejecting && (
        <ReasonDialog
          title={t('{versionNo}. sürüm reddedilsin mi?', { versionNo: rejecting.versionNo })}
          text={t('Reddedilen sürüm reçeteye yazılmaz; öneren kişi gerekçeyi görür.')}
          confirmLabel={t('Reddet')}
          busy={decide.isPending}
          error={decide.error}
          onClose={() => setRejecting(null)}
          onConfirm={(note) => decide.mutate({ id: rejecting.id, action: 'reject', body: { note } }, { onSuccess: () => setRejecting(null) })}
        />
      )}
    </Dialog>
  );
}

function useDecide() {
  return useAccountMutation((api, v: { id: string; action: 'approve' | 'reject'; body: Record<string, unknown> }) => api.post(`/production/versions/${v.id}/${v.action}`, v.body), PRODUCTION_INVALIDATE);
}

function ProposeForm({ d, businessId, onDone }: { d: VersionList; businessId: string; onDone(): void }) {
  const lookup = useProductLookup(businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const [yieldQty, setYield] = useState(String(d.recipe.yieldQuantity).replace('.', ','));
  const [minutes, setMinutes] = useState(d.recipe.batchMinutes ? String(d.recipe.batchMinutes) : '');
  const [lines, setLines] = useState<LineDraft[]>(() => (d.recipe.lines.length ? d.recipe.lines.map((l) => newLine(l)) : [newLine()]));
  const [steps, setSteps] = useState<StepDraft[]>(() => d.recipe.steps.map((st) => newStep(st)));
  const prodLines = useProductionLines({ businessId });
  const [extras, setExtras] = useState(() => extraDraft(d.recipe));
  const wasteQuantity = knowsWasteQuantity(d.recipe.lines);
  /** Ek kalemler maliyettir; maliyeti göremeyene gelmez, o da değiştirmez. */
  const seesExtras = d.recipe.laborCost !== undefined;
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<VersionList>(`/production/recipes/${d.recipe.id}/versions`, body), PRODUCTION_INVALIDATE);
  const cost = () => {
    const y = parseQty(yieldQty);
    if (!y || y <= 0) return t('Verimi sıfırdan büyük bir sayı olarak girin.');
    const out = linesOut(lines, products, wasteQuantity);
    if (typeof out === 'string') return out;
    const e = extrasOut(extras, d.recipe);
    if (typeof e === 'string') return e;
    // Kalemler değişmediyse gönderilmez: sürüm onlara dokunmaz.
    const changed = seesExtras && (e.laborCost !== d.recipe.laborCost || e.packagingCost !== d.recipe.packagingCost || e.otherCost !== d.recipe.otherCost || e.transferCost !== d.recipe.transferCost);
    return { yieldQuantity: y, lines: out, ...(changed ? e : {}) };
  };
  const built = cost();
  const [initial] = useState(() => JSON.stringify(built));
  const trial = !seesExtras || typeof built === 'string' || JSON.stringify(built) === initial ? null : { ...built, businessId, kind: 'SEMI', recipeId: d.recipe.id };
  const sending = useRef(false);
  const submit = () => {
    if (sending.current) return;
    const m = minutes.trim() ? Number(minutes) : null;
    if (m !== null && (!Number.isInteger(m) || m < 1 || m > 10080)) return setError(t('Süreyi 1–10080 arasında tam dakika olarak girin.'));
    if (typeof built === 'string') return setError(built);
    const st = stepsOut(steps);
    if (typeof st === 'string') return setError(st);
    if (note.trim().length < 3) return setError(t('Değişikliğin nedenini yazın (en az 3 karakter).'));
    setError(null);
    // Adımlar değişmediyse gönderilmez: sürüm adımlara dokunmaz.
    sending.current = true;
    save.mutate({ ...built, batchMinutes: m, ...(sameSteps(st, d.recipe.steps) ? {} : { steps: st }), note: note.trim() }, { onSuccess: onDone, onSettled: () => { sending.current = false; } });
  };
  return (
    <Stack spacing={2} sx={{ mt: 1 }} role="group" aria-label={t('Sürüm önerisi')}>
      <Alert severity="info">{t('Öneri onaylanana kadar reçete değişmez.')}{' '}{t(FOUR_EYES_HINT)}</Alert>
      {lookup.isPending ? (
        <Loading rows={2} />
      ) : lookup.isError ? (
        <ErrorAlert error={lookup.error} onRetry={() => lookup.refetch()} />
      ) : (
        <>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: '1fr 1fr' }}>
            <QtyField label={t('Verim')} value={yieldQty} onChange={setYield} required fullWidth />
            <TextField size="small" label={t('Seferlik süre (dakika)')} value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }} />
          </Box>
          <LinesEditor lines={lines} onChange={setLines} products={products} units={units} wasteQuantity={wasteQuantity} />
          {seesExtras && <ExtraCostFields saved={d.recipe} value={extras} onChange={setExtras} hint={t('Verim miktarı için. Maliyete eklenir, stoktan düşmez.')} />}
          <RecipeTrial body={trial} />
          <Typography variant="subtitle2">{t('Rota (adımlar)')}</Typography>
          <StepsEditor steps={steps} onChange={setSteps} lines={prodLines.data?.items ?? []} />
        </>
      )}
      <TextField size="small" label={t('Değişikliğin nedeni')} value={note} onChange={(e) => setNote(e.target.value)} required fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
      {error && <Alert severity="error">{error}</Alert>}
      <ErrorAlert error={save.error} />
      <Divider />
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button onClick={onDone}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || lookup.isPending}>
          {t('Onaya gönder')}
        </Button>
      </Stack>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Onay bekleyenler
// ---------------------------------------------------------------------------

export function PendingTab({ businessId, canApprove }: { businessId: string | undefined; canApprove: boolean }) {
  const q = usePendingVersions(businessId);
  const decide = useDecide();
  const [rejecting, setRejecting] = useState<PendingVersion | null>(null);
  // k4-muhasebe D4: maliyeti eşiği aşan sürüm kutudan onaylanırken not sorulur.
  // Liste eskiyse sunucunun COST_NOTE_REQUIRED yanıtı da aynı pencereyi açar.
  const [noting, setNoting] = useState<{ v: PendingVersion; message: string | null } | null>(null);
  const approve = (v: PendingVersion) => {
    if (v.noteRequired) return setNoting({ v, message: null });
    decide.mutate(
      { id: v.id, action: 'approve', body: {} },
      {
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'COST_NOTE_REQUIRED') {
            decide.reset();
            setNoting({ v, message: e.message });
          }
        },
      },
    );
  };
  const [, setParams] = useSearchParams();
  const openRecipe = (id: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('sekme', 'receteler');
        next.set('recete', id);
        return next;
      },
      { replace: true },
    );
  const items = q.data?.items ?? [];
  return (
    <>
      <ErrorAlert error={decide.error} />
      {q.isPending ? (
        <Loading rows={3} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={t('Onay bekleyen sürüm yok')} text={t('Reçete değişikliği önerildiğinde burada görünür; öneren kişi dışında bir yetkili onaylar.')} />
      ) : (
        <Stack spacing={1.5}>
          {items.map((v) => (
            <Card key={v.id} variant="outlined" sx={{ p: 1.5 }} role="group" aria-label={t('{recipeName} {versionNo}. sürüm', { recipeName: v.recipeName, versionNo: v.versionNo })}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                <Box>
                  <Link component="button" type="button" underline="hover" onClick={() => openRecipe(v.recipeId)}>
                    {v.recipeName} · {t('{n}. sürüm', { n: v.versionNo })}
                  </Link>
                  <Typography variant="body2">{v.changeNote}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t('Öneren:')}{' '}{v.submittedByName ?? '–'} · {fmtDateTime(v.submittedAt)}
                  </Typography>
                  {v.canDecide && v.noteRequired && (
                    <Typography variant="caption" color="warning.main" display="block">
                      {v.costPct != null ? t('Birim maliyet %{pct} artıyor; onaylarken karar notu istenir.', { pct: fmtNumber(v.costPct ?? 0, 1) }) : t('Onaylarken karar notu istenir.')}
                    </Typography>
                  )}
                </Box>
                {v.canDecide ? (
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="contained" onClick={() => approve(v)} disabled={decide.isPending}>
                      {t('Onayla')}
                    </Button>
                    <Button size="small" color="error" variant="outlined" onClick={() => setRejecting(v)}>
                      {t('Reddet')}
                    </Button>
                  </Stack>
                ) : canApprove ? (
                  <Typography variant="caption" color="text.secondary">
                    {t(FOUR_EYES_HINT)}
                  </Typography>
                ) : null}
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
      {noting && (
        <ApproveNoteDialog
          title={t('{recipe}: {no}. sürüm onaylansın mı?', { recipe: noting.v.recipeName, no: noting.v.versionNo })}
          text={noting.message ?? (noting.v.costPct != null ? t('Bu sürüm birim maliyeti %{pct} artırıyor; onaylamak için karar notu yazın.', { pct: fmtNumber(noting.v.costPct ?? 0, 1) }) : t('Bu sürüm maliyeti belirgin artırıyor; onaylamak için karar notu yazın.'))}
          busy={decide.isPending}
          error={decide.error}
          onClose={() => {
            decide.reset();
            setNoting(null);
          }}
          onConfirm={(note) => decide.mutate({ id: noting.v.id, action: 'approve', body: { note } }, { onSuccess: () => setNoting(null) })}
        />
      )}
      {rejecting && (
        <ReasonDialog
          title={t('{recipeName}: {versionNo}. sürüm reddedilsin mi?', { recipeName: rejecting.recipeName, versionNo: rejecting.versionNo })}
          text={t('Reddedilen sürüm reçeteye yazılmaz.')}
          confirmLabel={t('Reddet')}
          busy={decide.isPending}
          error={decide.error}
          onClose={() => setRejecting(null)}
          onConfirm={(note) => decide.mutate({ id: rejecting.id, action: 'reject', body: { note } }, { onSuccess: () => setRejecting(null) })}
        />
      )}
    </>
  );
}

/** Karar notuyla onay (maliyet eşiği aşan sürüm). Not en az 3 karakter; sürüm penceresindeki kuralla aynı. */
function ApproveNoteDialog(props: { title: string; text: string; busy: boolean; error: unknown; onConfirm(note: string): void; onClose(): void }) {
  const [note, setNote] = useState('');
  const ok = note.trim().length >= 3;
  return (
    <Dialog open onClose={props.busy ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {props.text}
          </Typography>
          <TextField
            size="small"
            label={t('Karar notu')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required
            fullWidth
            multiline
            minRows={2}
            autoFocus
            helperText={t('En az 3 karakter. Not sürüm geçmişinde görünür.')}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
          <ErrorAlert error={props.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={props.busy}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={props.busy || !ok} onClick={() => props.onConfirm(note.trim())}>
          {t('Onayla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
