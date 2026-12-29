/**
 * POS-2 geriye dönük (Kardo çizelgesi B·P67, B·P70; d1c): seçim grubu ve
 * menü bölümü detay sayfaları — kendi adresleri (`/panel/satis-ekrani/
 * secenekler/:id`, `…/secenekler/bolum/:id`), kırıntı, Düzenle / Kopyala /
 * Arşivle, kullanan ürünler/menüler.
 *
 * Seçim grubunda seçenek kartında satır içi malzeme (reçete) düzenleyici ve
 * "Tüm seçeneklere uygula": malzeme grubu kullanan her ürünün menü
 * reçetesine yazılır (satışta stoktan düşer). Menü bölümünde "geçici
 * kapat" ve "Bileşen satışları" raporuna bağlantı. Seçim grubunda da
 * "Geçici kapat / Satışa aç" (arşivlemeden satıştan çekme).
 */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import { Alert, Box, Breadcrumbs, Button, Card, Chip, IconButton, LinearProgress, Link, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { type FormEvent, type ReactNode, useMemo, useState } from 'react';
import { Navigate, Link as RouterLink, useNavigate, useParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import type { MenuAdmin, OptionGroupAdmin, OptionRecipes, OptionSourceSync, SetSlotAdmin } from '../../../lib/pos';
import {
  optionGroupPath,
  optionSalesReportPath,
  POS_RECIPES_INVALIDATE,
  setComponentsReportPath,
  setSlotPath,
  sourceBadgeLabel,
  syncSummary,
  useOptionOwner,
  useOptionRecipes,
} from '../../../lib/posOptionPages';
import { deltaText, GROUP_TAB_LABEL, groupTab, POS_GROUPS_INVALIDATE, POS_PATHS, POS_SLOTS_INVALIDATE, selectionText, usePosMenu, usePosOptionGroups, usePosSetSlots } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { OPTION_SALES_DAYS, type OptionSales, shareOf } from '../../../lib/posMenuUstun';
import { type LookupProduct, type UnitRef, useProductLookup } from '../../../lib/stock';
import { ProductPicker, unitsOfFamily } from '../stock/common';
import { wasteText } from '../stock/recipeCosts';
import { OptionBranchPrices } from './OptionBranchPrices';
import { OptionGroupDialog, SetSlotDialog } from './optionEditors';
import { CopyNameDialog, groupPauseImpact, pauseImpact, touchSx, usePauseGroup, usePauseSlot } from './optionShared';
import { stockQuantityOf } from './StockOptionDialog';
import { t } from '../../../i18n';

// ---- Ortak ----

function Crumbs({ section, sectionTo, name }: { section: string; sectionTo: string; name: string }) {
  return (
    <Breadcrumbs aria-label={t('Konum')} sx={{ mb: 1.5, fontSize: 14 }}>
      <Link component={RouterLink} to={POS_PATHS.options} underline="hover" color="inherit">
        {t('Seçenekler')}
      </Link>
      <Link component={RouterLink} to={sectionTo} underline="hover" color="inherit">
        {section}
      </Link>
      <Typography color="text.primary" fontSize={14} aria-current="page">
        {name}
      </Typography>
    </Breadcrumbs>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ minWidth: 120 }}>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
        {label}
      </Typography>
      <Box sx={{ fontSize: 15, fontWeight: 600, mt: 0.25 }}>{children}</Box>
    </Box>
  );
}

/** Adresteki kimliğin işletmesi ve kataloğu; yoksa açıklayıcı durum. */
function useDetailBase(id: string | undefined) {
  const owner = useOptionOwner(id);
  const businessId = owner.data?.businessId;
  const menu = usePosMenu(businessId);
  return { owner, businessId, menu };
}

function NotFound({ what, back }: { what: string; back: string }) {
  return (
    <EmptyState
      title={t('{what} bulunamadı', { what })}
      text={t('Bağlantı eski olabilir ya da bu işletmenin satış kataloğunu düzenleme yetkiniz yok.')}
      action={
        <Button component={RouterLink} to={back} variant="contained">
          {t('Seçeneklere dön')}
        </Button>
      }
    />
  );
}

const productText = (names: string[], empty: string) => (names.length ? names.join(', ') : empty);

// ---- Seçim grubu ----

export function PosOptionGroupPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { owner, businessId, menu } = useDetailBase(id);
  const groupsQ = usePosOptionGroups(businessId);
  const group = groupsQ.data?.groups.find((g) => g.id === id);
  const [editing, setEditing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [notice, setNotice] = useState('');
  const archive = useAccountMutation((api, archived: boolean) => api.patch(`/pos/option-groups/${id}`, { archived }), POS_GROUPS_INVALIDATE);
  const pause = usePauseGroup();
  // menu2 "Şimdi eşitle": kategoriden doldurulan grubu hemen eşitler.
  const syncSource = useAccountMutation((api) => api.post<OptionSourceSync>(`/pos/option-groups/${id}/sync-source`, {}), POS_GROUPS_INVALIDATE);
  const back = POS_PATHS.options;

  if (owner.isPending || (businessId && (groupsQ.isPending || menu.isPending))) return <Loading />;
  // Bölüm kimliğiyle açılan grup adresi bölüm sayfasına döner.
  if (owner.data?.kind === 'slot' && id) return <Navigate to={setSlotPath(id)} replace />;
  if (owner.isError || (groupsQ.data && !group)) return <NotFound what={t('Seçim grubu')} back={back} />;
  if (groupsQ.isError || menu.isError) return <ErrorAlert error={groupsQ.error ?? menu.error} onRetry={() => void (groupsQ.refetch(), menu.refetch())} />;
  if (!group || !menu.data) return null;

  const tab = groupTab(group);
  const doPause = (paused: boolean) =>
    pause.mutate(
      { id: group.id, paused },
      {
        onSuccess: () => {
          setPausing(false);
          setNotice(paused ? t('Grup geçici kapatıldı; satış ekranında ve QR menüde sorulmaz.') : t('Grup yeniden satışta.'));
        },
      },
    );
  const doArchive = (archived: boolean) =>
    archive.mutate(archived, {
      onSuccess: () => {
        setArchiving(false);
        setNotice(archived ? t('Grup arşivlendi; satış ekranında sorulmaz. Geçmiş satışlar ve raporlar etkilenmez.') : t('Grup arşivden geri alındı.'));
      },
    });

  return (
    <>
      <Crumbs section={t('Seçim grupları')} sectionTo={back} name={group.name} />
      <PageHeader
        title={group.name}
        subtitle={group.prompt ?? undefined}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!group.archived && (
              <Button variant="contained" onClick={() => setEditing(true)} sx={touchSx}>
                {t('Düzenle')}
              </Button>
            )}
            {!group.archived && group.sourceCategoryId && (
              <Button variant="outlined" disabled={syncSource.isPending} onClick={() => syncSource.mutate(undefined, { onSuccess: (r) => setNotice(t('Kategoriyle eşitlendi. {ozet}', { ozet: syncSummary(r) })) })} sx={touchSx}>
                {syncSource.isPending ? t('Eşitleniyor…') : t('Şimdi eşitle')}
              </Button>
            )}
            {!group.archived &&
              (group.paused ? (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => doPause(false)} sx={touchSx}>
                  {t('Satışa aç')}
                </Button>
              ) : (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => (group.items.length ? setPausing(true) : doPause(true))} sx={touchSx}>
                  {t('Geçici kapat')}
                </Button>
              ))}
            <Button variant="outlined" onClick={() => setCopying(true)} sx={touchSx}>
              {t('Kopyala')}
            </Button>
            {group.archived ? (
              <Button variant="outlined" disabled={archive.isPending} onClick={() => doArchive(false)} sx={touchSx}>
                {t('Arşivden geri al')}
              </Button>
            ) : (
              <Button variant="outlined" color="error" disabled={archive.isPending} onClick={() => (group.items.length ? setArchiving(true) : doArchive(true))} sx={touchSx}>
                {t('Arşivle')}
              </Button>
            )}
          </Stack>
        }
      />
      <ErrorAlert error={archive.error ?? pause.error ?? syncSource.error} />
      {notice && (
        <Alert severity="success" role="status" onClose={() => setNotice('')} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {group.paused && !group.archived && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Geçici kapalı.')}{' '}{groupPauseImpact(group)}
        </Alert>
      )}
      {group.archived && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Bu grup arşivde: satış ekranında sorulmaz. Düzenlemek için arşivden geri alın.')}
        </Alert>
      )}
      <Stack spacing={2.5}>
        <SectionCard>
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
            <Fact label={t('Tür')}>
              <StatusBadge status={tab === 'portion' ? 'info' : tab === 'required' ? 'behind' : 'ontrack'} label={t(GROUP_TAB_LABEL[tab])} />
            </Fact>
            <Fact label={t('Durum')}>
              {group.archived ? <StatusBadge status="locked" label={t('Arşivde')} /> : group.paused ? <StatusBadge status="behind" label={t('Geçici kapalı')} /> : <StatusBadge status="ahead" label={t('Satışta')} />}
            </Fact>
            <Fact label={t('Seçim')}>{selectionText(group)}</Fact>
            <Fact label={t('Seçenek')}>{group.options.length}</Fact>
            {group.sourceCategoryId && (
              <Fact label={t('Kaynak')}>
                <StatusBadge status="info" label={sourceBadgeLabel(menu.data.categories, group.sourceCategoryId)} />
              </Fact>
            )}
            <Fact label={t('Kullanan ürün')}>{group.items.length}</Fact>
            {group.updatedByName && <Fact label={t('Son değiştiren')}>{group.updatedByName}</Fact>}
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
            <Button component={RouterLink} to={optionSalesReportPath(group.id)} size="small" sx={touchSx}>
              {t('Seçim grubu satışları raporu →')}
            </Button>
          </Stack>
        </SectionCard>

        <SectionCard title={t('Bu seçim grubunu kullanan ürünler')} subtitle={t('Satış ekranında bu ürünler dokununca sorulur. Bağı katalogda ürün penceresinden ya da grubu düzenleyerek değiştirirsiniz.')}>
          {group.items.length === 0 ? (
            <EmptyState title={t('Hiçbir üründe kullanılmıyor')} text={t('Grup satış ekranında görünmez. Düzenle penceresindeki “Kullanan ürünler” alanından ya da katalogda ürün penceresinden bağlayın.')} />
          ) : (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap component="ul" aria-label={t('Kullanan ürünler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {group.items.map((i) => (
                <li key={i.id}>
                  <Chip label={i.minSelect != null || i.maxSelect != null ? `${i.name} · ${selectionText({ minSelect: i.minSelect ?? group.minSelect, maxSelect: i.maxSelect ?? group.maxSelect, allowRepeat: false })}` : i.name} variant="outlined" />
                </li>
              ))}
            </Stack>
          )}
        </SectionCard>

        {!group.archived && groupsQ.data?.optionBranchPrices && menu.data.branches.length > 1 && <OptionBranchPrices groupId={group.id} name={group.name} />}
        <OptionSalesCard group={group} businessId={businessId!} />
        <OptionsWithRecipes group={group} businessId={businessId!} />
      </Stack>

      {editing && <OptionGroupDialog menu={menu.data} group={group} onClose={() => setEditing(false)} />}
      {copying && (
        <CopyNameDialog
          kind="group"
          source={group}
          onClose={() => setCopying(false)}
          onCopied={(c) => {
            setCopying(false);
            navigate(optionGroupPath(c.id));
          }}
        />
      )}
      <ConfirmDialog
        open={pausing}
        title={t('Grubu geçici kapat')}
        text={t('"{grup}" arşivlenmeden satıştan çekilir. {etki} İstediğiniz an "Satışa aç" ile geri alırsınız.', { grup: group.name, etki: groupPauseImpact(group) })}
        confirmLabel={t('Geçici kapat')}
        busy={pause.isPending}
        error={pause.error}
        onConfirm={() => doPause(true)}
        onClose={() => setPausing(false)}
      />
      <ConfirmDialog
        open={archiving}
        title={t('Grubu arşivle')}
        text={t('"{grup}" {adet} üründe kullanılıyor ({urunler}). Arşivlenince satış ekranında sorulmaz; geçmiş satışlar ve raporlar etkilenmez. Arşivden geri alınabilir.', { grup: group.name, adet: group.items.length, urunler: productText(group.items.slice(0, 5).map((i) => i.name), '') + (group.items.length > 5 ? '…' : '') })}
        confirmLabel={t('Arşivle')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => doArchive(true)}
        onClose={() => setArchiving(false)}
      />
    </>
  );
}

/** M16: seçenek başına satış adedi, ciro ve grup içindeki payı (ödenmiş adisyonlar). */
function OptionSalesCard({ group, businessId }: { group: OptionGroupAdmin; businessId: string }) {
  const [days, setDays] = useState<number>(30);
  const q = useAccountQuery<OptionSales>('pos-option-sales', `/pos/options/sales?businessId=${businessId}&days=${days}`, !!businessId, [businessId, days]);
  const byId = new Map((q.data?.options ?? []).map((o) => [o.optionId, o]));
  const rows = group.options.map((o) => ({ o, s: byId.get(o.id) })).sort((a, b) => (b.s?.quantity ?? 0) - (a.s?.quantity ?? 0));
  const total = rows.reduce((n, r) => n + (r.s?.quantity ?? 0), 0);
  return (
    <SectionCard
      title={t('Seçenek satışları')}
      subtitle={t('Ödenmiş adisyonlarda her seçeneğin kaç kez seçildiği, getirdiği ek tutar ve grup içindeki payı. İptal edilen satırlar sayılmaz.')}
      action={
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v: number | null) => v && setDays(v)} aria-label={t('Dönem')}>
          {OPTION_SALES_DAYS.map((d) => (
            <ToggleButton key={d} value={d} sx={{ minHeight: 36, px: 1.25 }}>
              {t('{gun} gün', { gun: d })}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      }
    >
      {q.isPending ? (
        <Loading rows={2} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : total === 0 ? (
        <EmptyState title={t('Bu dönemde satış yok')} text={t('Son {gun} günde bu gruptaki seçenekler ödenmiş bir adisyonda seçilmedi.', { gun: days })} />
      ) : (
        <Box component="ul" aria-label={t('Seçenek satışları')} sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 0.75 }}>
          {rows.map(({ o, s }) => {
            const share = shareOf(s?.quantity ?? 0, total);
            return (
              <Box component="li" key={o.id} aria-label={t('{secenek}: {adet} adet, {tutar}, yüzde {pay}', { secenek: o.name, adet: s?.quantity ?? 0, tutar: fmtMoney(s?.revenue ?? 0), pay: share })}>
                <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ fontSize: 14 }}>
                  <Typography component="span" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {o.name}
                  </Typography>
                  <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {t('{adet} adet · {tutar} · %{pay}', { adet: fmtNumber(s?.quantity ?? 0, 3), tutar: fmtMoney(s?.revenue ?? 0), pay: fmtNumber(share) })}
                  </Typography>
                </Stack>
                <LinearProgress variant="determinate" value={share} aria-hidden sx={{ height: 6, borderRadius: 3, mt: 0.5 }} />
              </Box>
            );
          })}
        </Box>
      )}
    </SectionCard>
  );
}

type LineDraft = { key: string; productId: string; quantity: string; unitId: string };
let seq = 0;
const draftKey = () => `l${++seq}`;

/** Seçenek kartları: ek fiyat, varsayılan, durum, stok bağı ve satır içi malzeme. */
function OptionsWithRecipes({ group, businessId }: { group: OptionGroupAdmin; businessId: string }) {
  const recipes = useOptionRecipes(group.id);
  const lookup = useProductLookup(businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const byOption = new Map((recipes.data?.options ?? []).map((o) => [o.optionId, o]));
  const itemCount = recipes.data?.items.length ?? group.items.length;
  const stockOff = lookup.isError;

  return (
    <SectionCard
      title={t('Seçenekler ve malzemeleri')}
      subtitle={t('Her seçeneğin stoktan düşecek malzemesi. Yazdığınız malzeme bu grubu kullanan her ürünün reçetesine işlenir; satışta seçilen seçeneğin malzemesi stoktan düşer.')}
    >
      {stockOff && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Malzeme yazmak için Stok modülü açık olmalı ve stok kartlarını görme yetkiniz olmalı.')}
        </Alert>
      )}
      {itemCount === 0 && !stockOff && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('Malzeme ürünün reçetesine yazılır; önce grubu bir ürüne bağlayın.')}
        </Alert>
      )}
      <ErrorAlert error={recipes.error} onRetry={recipes.isError ? () => recipes.refetch() : undefined} />
      {!stockOff && itemCount > 0 && recipes.data && <ApplyAll group={group} recipes={recipes.data} products={products} units={units} />}
      {group.options.length === 0 ? (
        <EmptyState title={t('Grupta seçenek yok')} text={t('Düzenle ile seçenek ekleyin.')} />
      ) : (
        <Stack spacing={1.25} component="ul" aria-label={t('Seçenekler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {group.options.map((o) => {
            const r = byOption.get(o.id);
            return (
              <Card key={o.id} component="li" variant="outlined" aria-label={o.name} sx={{ p: 1.5, opacity: o.active ? 1 : 0.8 }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontWeight={600}>{o.name}</Typography>
                    <Stack direction="row" spacing={0.75} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      <StatusBadge status="ontrack" label={o.priceDelta ? deltaText(o.priceDelta) : t('Ek fiyat yok')} />
                      {o.multiplier != null && <StatusBadge status="info" label={t('Çarpan {carpan}', { carpan: fmtNumber(o.multiplier) })} />}
                      {o.taxRateBp != null && <StatusBadge status="info" label={t('KDV %{oran}', { oran: fmtNumber(o.taxRateBp / 100) })} />}
                      {o.isDefault && <StatusBadge status="info" label={t('Varsayılan')} />}
                      {o.sourceItemId && <StatusBadge status="locked" label={t('Kategoriden')} />}
                      {!o.active && <StatusBadge status="critical" label={t('Tükendi / kapalı')} />}
                      {o.stock?.cost != null && <StatusBadge status="ontrack" label={t('Maliyet {tutar}', { tutar: fmtMoney(o.stock.cost) })} />}
                    </Stack>
                  </Box>
                </Stack>
                {!stockOff && itemCount > 0 && (
                  <Box sx={{ mt: 1.25 }}>
                    {recipes.isPending ? <Loading rows={1} /> : r ? <RecipeEditor groupId={group.id} option={r} itemCount={itemCount} products={products} units={units} /> : null}
                  </Box>
                )}
              </Card>
            );
          })}
        </Stack>
      )}
    </SectionCard>
  );
}

function lineRows(lines: { productId: string; quantity: number; unitId: string }[]): LineDraft[] {
  return lines.map((l) => ({ key: draftKey(), productId: l.productId, quantity: String(l.quantity).replace('.', ','), unitId: l.unitId }));
}

function lineProblem(rows: LineDraft[], products: LookupProduct[]): string | null {
  for (const r of rows) {
    const p = products.find((x) => x.id === r.productId);
    if (!p) return t('Her satırda bir stok kartı seçin.');
    if (stockQuantityOf(r.quantity) === null) return t('{malzeme}: miktarı yazın (ör. 30 ya da 0,5).', { malzeme: p.name });
    if (!r.unitId) return t('{malzeme}: birimi seçin.', { malzeme: p.name });
  }
  if (new Set(rows.map((r) => r.productId)).size !== rows.length) return t('Aynı stok kartı iki kez yazılmış; miktarı tek satırda toplayın.');
  return null;
}

function LineFields({ row, products, units, onChange, onRemove, label }: { row: LineDraft; products: LookupProduct[]; units: UnitRef[]; onChange(p: Partial<LineDraft>): void; onRemove?(): void; label: string }) {
  const card = products.find((p) => p.id === row.productId);
  const list = card ? unitsOfFamily(units, card.family, card.displayUnitId ?? card.unitId) : [];
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
      <ProductPicker products={products} value={row.productId} onChange={(p) => onChange({ productId: p?.id ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '' })} label={t('Stok kartı')} sx={{ flex: 2, minWidth: 200 }} />
      <TextField size="small" label={t('Miktar')} value={row.quantity} onChange={(e) => onChange({ quantity: e.target.value })} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': t('{etiket} miktarı', { etiket: label }) } }} sx={{ width: { xs: '100%', sm: 110 } }} />
      <TextField select size="small" label={t('Birim')} value={list.some((u) => u.id === row.unitId) ? row.unitId : ''} onChange={(e) => onChange({ unitId: e.target.value })} disabled={!card} sx={{ width: { xs: '100%', sm: 130 } }}>
        {list.map((u) => (
          <MenuItem key={u.id} value={u.id}>
            {u.abbreviation}
          </MenuItem>
        ))}
      </TextField>
      {onRemove && (
        <IconButton aria-label={t('{malzeme}: satırı kaldır', { malzeme: label })} onClick={onRemove} sx={{ width: 44, height: 44 }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      )}
    </Stack>
  );
}

/** Seçeneğin malzemeleri: görünüm ve satır içi düzenleme (kaydedince bütün ürün reçetelerine). */
function RecipeEditor({ groupId, option, itemCount, products, units }: { groupId: string; option: OptionRecipes['options'][number]; itemCount: number; products: LookupProduct[]; units: UnitRef[] }) {
  const [rows, setRows] = useState<LineDraft[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  const save = useAccountMutation(
    (api, lines: { productId: string; quantity: number; unitId: string }[]) => api.put<{ recipes: number; recipesCreated: number }>(`/pos/option-groups/${groupId}/options/${option.optionId}/recipe`, { lines }),
    POS_RECIPES_INVALIDATE,
  );
  const editing = rows !== null;
  const start = () => {
    setRows(option.lines.length ? lineRows(option.lines) : [{ key: draftKey(), productId: '', quantity: '', unitId: '' }]);
    setProblem(null);
    setSaved('');
    save.reset();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!rows) return;
    const filled = rows.filter((r) => r.productId || r.quantity.trim());
    // Boş satırlar yok sayılır; hiç malzemesi olmayan seçenekte boş kayıt anlamsız.
    const p = !filled.length && !option.lines.length ? t('Malzeme için bir stok kartı seçin.') : lineProblem(filled, products);
    setProblem(p);
    if (p) return;
    save.mutate(
      filled.map((r) => ({ productId: r.productId, quantity: stockQuantityOf(r.quantity)!, unitId: r.unitId })),
      {
        onSuccess: (res) => {
          setRows(null);
          setSaved(res.recipesCreated ? t('{adet} ürün reçetesine yazıldı ({acilan} reçete açıldı).', { adet: res.recipes, acilan: res.recipesCreated }) : t('{adet} ürün reçetesine yazıldı.', { adet: res.recipes }));
        },
      },
    );
  };
  const coverage = option.covered < itemCount ? t('{yazili}/{toplam} ürünün reçetesinde', { yazili: option.covered, toplam: itemCount }) : t('{toplam} ürünün reçetesinde', { toplam: itemCount });

  if (!editing)
    return (
      <Box sx={{ bgcolor: 'action.hover', borderRadius: 1.5, p: 1.25 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
              {t('Malzemeler')}{option.lines.length ? ` · ${coverage}` : ''}
            </Typography>
            <Typography variant="body2">{option.lines.length ? option.lines.map((l) => `${l.productName} ${String(l.quantity).replace('.', ',')} ${l.unit}${wasteText(l) ? ` (${wasteText(l)})` : ''}`).join(' · ') : t('Malzeme yok: satışta stoktan bir şey düşmez.')}</Typography>
            {option.varies && (
              <Typography variant="caption" color="warning.main" component="p" sx={{ m: 0 }}>
                {t('Ürünlere göre farklı; kaydedince hepsine aynısı yazılır.')}
              </Typography>
            )}
            {saved && (
              <Typography variant="caption" color="success.main" role="status" component="p" sx={{ m: 0 }}>
                {saved}
              </Typography>
            )}
          </Box>
          <Button size="small" onClick={start} aria-label={t('{secenek} malzemelerini düzenle', { secenek: option.name })} sx={touchSx}>
            {option.lines.length ? t('Malzemeleri düzenle') : t('Malzeme ekle')}
          </Button>
        </Stack>
      </Box>
    );

  return (
    <Box component="form" onSubmit={submit} noValidate aria-label={t('{secenek} malzemeleri', { secenek: option.name })} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
      <Stack spacing={1}>
        {rows.map((r, i) => (
          <LineFields
            key={r.key}
            row={r}
            products={products}
            units={units}
            label={t('{secenek} {sira}. malzeme', { secenek: option.name, sira: i + 1 })}
            onChange={(p) => setRows((prev) => prev!.map((x) => (x.key === r.key ? { ...x, ...p } : x)))}
            onRemove={() => setRows((prev) => prev!.filter((x) => x.key !== r.key))}
          />
        ))}
        <Box>
          <Button size="small" startIcon={<AddIcon />} onClick={() => setRows((prev) => [...prev!, { key: draftKey(), productId: '', quantity: '', unitId: '' }])} sx={touchSx}>
            {t('Malzeme satırı')}
          </Button>
        </Box>
        {problem && (
          <Alert severity="warning" role="alert">
            {problem}
          </Alert>
        )}
        <ErrorAlert error={save.error} />
        <Stack direction="row" spacing={1} justifyContent="flex-end">
          <Button onClick={() => setRows(null)} disabled={save.isPending} sx={touchSx}>
            {t('Vazgeç')}
          </Button>
          <Button type="submit" variant="contained" disabled={save.isPending} sx={touchSx}>
            {itemCount > 1 ? t('{adet} ürüne kaydet', { adet: itemCount }) : t('Kaydet')}
          </Button>
        </Stack>
      </Stack>
    </Box>
  );
}

/** "Tüm seçeneklere uygula": bir malzemeyi grubun her seçeneğine yazar (ör. her sos için 1 sos kabı). */
function ApplyAll({ group, recipes, products, units }: { group: OptionGroupAdmin; recipes: OptionRecipes; products: LookupProduct[]; units: UnitRef[] }) {
  const [row, setRow] = useState<LineDraft>({ key: 'all', productId: '', quantity: '', unitId: '' });
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState('');
  const apply = useAccountMutation((api, body: { productId: string; quantity: number; unitId: string }) => api.post<{ recipes: number; options: number }>(`/pos/option-groups/${group.id}/recipes/apply-all`, body), POS_RECIPES_INVALIDATE);
  const card = products.find((p) => p.id === row.productId);
  const unit = units.find((u) => u.id === row.unitId);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = lineProblem([row], products);
    setProblem(p);
    if (!p) setConfirm(true);
  };
  const run = () =>
    apply.mutate(
      { productId: row.productId, quantity: stockQuantityOf(row.quantity)!, unitId: row.unitId },
      {
        onSuccess: (r) => {
          setConfirm(false);
          setDone(t('{malzeme} {secenek} seçeneğe, {recete} ürün reçetesine yazıldı.', { malzeme: card?.name ?? t('Malzeme'), secenek: r.options, recete: r.recipes }));
          setRow({ key: 'all', productId: '', quantity: '', unitId: '' });
        },
      },
    );
  return (
    <Box component="form" onSubmit={submit} noValidate aria-label={t('Tüm seçeneklere uygula')} sx={{ mb: 2, p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
      <Typography fontWeight={600} sx={{ mb: 0.25 }}>
        {t('Tüm seçeneklere uygula')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        {t('Bir malzemeyi {adet} seçeneğin hepsine yazar (ör. her sosa 1 sos kabı). Seçenekte aynı stok kartı varsa miktarı değişir, diğer malzemeler kalır.', { adet: group.options.length })}
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'flex-start' }}>
        <Box sx={{ flex: 1 }}>
          <LineFields row={row} products={products} units={units} label={t('Tüm seçenekler')} onChange={(p) => setRow((r) => ({ ...r, ...p }))} />
        </Box>
        <Button type="submit" variant="outlined" disabled={apply.isPending} sx={{ ...touchSx, whiteSpace: 'nowrap' }}>
          {t('Tümüne uygula')}
        </Button>
      </Stack>
      {problem && (
        <Alert severity="warning" role="alert" sx={{ mt: 1 }}>
          {problem}
        </Alert>
      )}
      {done && (
        <Alert severity="success" role="status" sx={{ mt: 1 }} onClose={() => setDone('')}>
          {done}
        </Alert>
      )}
      <ConfirmDialog
        open={confirm}
        title={t('Tüm seçeneklere uygula')}
        text={t('{malzeme} {miktar} {birim}; "{grup}" grubunun {secenek} seçeneğine, {adet} ürünün ({urunler}) reçetesine yazılır.', { malzeme: card?.name ?? '', miktar: row.quantity, birim: unit?.abbreviation ?? '', grup: group.name, secenek: group.options.length, adet: recipes.items.length, urunler: recipes.items
          .slice(0, 4)
          .map((i) => i.name)
          .join(', ') + (recipes.items.length > 4 ? '…' : '') })}
        confirmLabel={t('Uygula')}
        busy={apply.isPending}
        error={apply.error}
        onConfirm={run}
        onClose={() => setConfirm(false)}
      />
    </Box>
  );
}

// ---- Menü bölümü ----

function slotSummary(s: SetSlotAdmin, menu: MenuAdmin) {
  if (s.sourceCategoryId) return t('Kategoriden: {kategori}', { kategori: menu.categories.find((c) => c.id === s.sourceCategoryId)?.name ?? t('bulunamadı') });
  return t('{adet} ürün', { adet: s.items.length });
}

export function PosSetSlotPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { owner, businessId, menu } = useDetailBase(id);
  const slotsQ = usePosSetSlots(businessId);
  const slot = slotsQ.data?.slots.find((s) => s.id === id);
  const [editing, setEditing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [notice, setNotice] = useState('');
  const archive = useAccountMutation((api, archived: boolean) => api.patch(`/pos/set-slots/${id}`, { archived }), POS_SLOTS_INVALIDATE);
  const pause = usePauseSlot();
  const back = `${POS_PATHS.options}?sekme=bolumler`;
  const categoryItems = useMemo(() => (slot?.sourceCategoryId && menu.data ? menu.data.items.filter((i) => i.menuCategoryId === slot.sourceCategoryId && i.kind !== 'SET' && !i.archived) : []), [slot, menu.data]);

  if (owner.isPending || (businessId && (slotsQ.isPending || menu.isPending))) return <Loading />;
  if (owner.data?.kind === 'group' && id) return <Navigate to={optionGroupPath(id)} replace />;
  if (owner.isError || (slotsQ.data && !slot)) return <NotFound what={t('Menü bölümü')} back={back} />;
  if (slotsQ.isError || menu.isError) return <ErrorAlert error={slotsQ.error ?? menu.error} onRetry={() => void (slotsQ.refetch(), menu.refetch())} />;
  if (!slot || !menu.data) return null;

  const doPause = (paused: boolean) =>
    pause.mutate(
      { id: slot.id, paused },
      {
        onSuccess: () => {
          setPausing(false);
          setNotice(paused ? t('Bölüm geçici kapatıldı; satış ekranında sorulmaz.') : t('Bölüm yeniden satışta.'));
        },
      },
    );
  const doArchive = (archived: boolean) =>
    archive.mutate(archived, {
      onSuccess: () => {
        setArchiving(false);
        setNotice(archived ? t('Bölüm arşivlendi.') : t('Bölüm arşivden geri alındı.'));
      },
    });
  const state = slot.archived ? (
    <StatusBadge status="locked" label={t('Arşivde')} />
  ) : slot.paused ? (
    <StatusBadge status="behind" label={t('Geçici kapalı')} />
  ) : !slot.sourceCategoryId && slot.items.filter((i) => i.active && !i.archived).length === 0 ? (
    <StatusBadge status="critical" label={t('Seçilecek ürün yok')} />
  ) : (
    <StatusBadge status="ahead" label={t('Satışta')} />
  );
  const components = slot.sourceCategoryId ? categoryItems.map((i) => ({ menuItemId: i.id, name: i.name, listPrice: i.price, archived: false, priceDelta: 0, isDefault: false, active: i.active })) : slot.items;

  return (
    <>
      <Crumbs section={t('Menü bölümleri')} sectionTo={back} name={slot.name} />
      <PageHeader
        title={slot.name}
        subtitle={slot.prompt ?? undefined}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!slot.archived && (
              <Button variant="contained" onClick={() => setEditing(true)} sx={touchSx}>
                {t('Düzenle')}
              </Button>
            )}
            {!slot.archived &&
              (slot.paused ? (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => doPause(false)} sx={touchSx}>
                  {t('Satışa aç')}
                </Button>
              ) : (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => (slot.usedBy.length ? setPausing(true) : doPause(true))} sx={touchSx}>
                  {t('Geçici kapat')}
                </Button>
              ))}
            <Button variant="outlined" onClick={() => setCopying(true)} sx={touchSx}>
              {t('Kopyala')}
            </Button>
            {slot.archived ? (
              <Button variant="outlined" disabled={archive.isPending} onClick={() => doArchive(false)} sx={touchSx}>
                {t('Arşivden geri al')}
              </Button>
            ) : (
              <Button variant="outlined" color="error" disabled={archive.isPending} onClick={() => (slot.usedBy.length ? setArchiving(true) : doArchive(true))} sx={touchSx}>
                {t('Arşivle')}
              </Button>
            )}
          </Stack>
        }
      />
      <ErrorAlert error={archive.error ?? pause.error} />
      {notice && (
        <Alert severity="success" role="status" onClose={() => setNotice('')} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {slot.paused && !slot.archived && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Geçici kapalı.')}{' '}{pauseImpact(slot)}
        </Alert>
      )}
      <Stack spacing={2.5}>
        <SectionCard>
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
            <Fact label={t('Durum')}>{state}</Fact>
            <Fact label={t('Bileşenler')}>{slotSummary(slot, menu.data)}</Fact>
            <Fact label={t('Seçim')}>{slot.minSelect === slot.maxSelect ? (slot.minSelect === 0 ? t('İsteğe bağlı') : `${slot.minSelect}`) : `${slot.minSelect}–${slot.maxSelect}`}</Fact>
            <Fact label={t('Tekrar seçim')}>{slot.allowRepeat ? t('Evet') : t('Hayır')}</Fact>
            <Fact label={t('Kullanan menü')}>{slot.usedBy.length}</Fact>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
            <Button component={RouterLink} to={setComponentsReportPath(slot.name)} size="small" sx={touchSx}>
              {t('Bileşen satışları raporu →')}
            </Button>
          </Stack>
        </SectionCard>

        <SectionCard title={t('Bileşenler')} subtitle={slot.sourceCategoryId ? t('Kategorinin satıştaki ürünleri; kategoriye eklenen ürün kendiliğinden gelir (menü ürünü gelmez).') : t('Müşterinin bu adımda seçebileceği ürünler, sırasıyla. Fiyat farkı menü fiyatına eklenir.')}>
          {components.length === 0 ? (
            <EmptyState title={t('Seçilecek ürün yok')} text={t('Düzenle ile ürün ekleyin ya da kaynak kategori seçin; boş zorunlu bölüm menüyü satıştan düşürür.')} />
          ) : (
            <Stack component="ol" spacing={0.75} aria-label={t('Bileşenler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {components.map((c) => (
                <Card key={c.menuItemId} component="li" variant="outlined" sx={{ px: 1.5, py: 1, opacity: c.active && !c.archived ? 1 : 0.75 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={600} sx={{ flex: 1, minWidth: 140 }}>
                      {c.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {t('Liste {fiyat}', { fiyat: fmtMoney(c.listPrice) })}
                    </Typography>
                    {c.priceDelta > 0 && <StatusBadge status="info" label={t('Fark {fark}', { fark: deltaText(c.priceDelta) })} />}
                    {c.isDefault && <StatusBadge status="ontrack" label={t('Varsayılan')} />}
                    {!c.active && <StatusBadge status="behind" label={t('Kapalı|anahtar')} />}
                    {c.archived && <StatusBadge status="locked" label={t('Arşivde')} />}
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </SectionCard>

        <SectionCard title={t('Bu bölümü kullanan menüler')} subtitle={t('Menü ürünlerinin bölümleri katalogda ürün penceresinden değişir.')}>
          {slot.usedBy.length === 0 ? (
            <EmptyState title={t('Hiçbir menüde kullanılmıyor')} text={t('Katalogda bir ürünü “menü ürünü” yapıp bu bölümü bağlayın; ürün penceresinden “Yeni bölüm” de açabilirsiniz.')} />
          ) : (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap component="ul" aria-label={t('Kullanan menüler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {slot.usedBy.map((u) => (
                <li key={u.id}>
                  <Chip label={u.alternativeGroup ? t('{menu} · alternatif: {alternatif}', { menu: u.name, alternatif: u.alternativeGroup }) : u.name} variant="outlined" />
                </li>
              ))}
            </Stack>
          )}
        </SectionCard>
      </Stack>

      {editing && <SetSlotDialog menu={menu.data} slot={slot} onSaved={() => setNotice(t('Menü bölümü güncellendi.'))} onClose={() => setEditing(false)} />}
      {copying && (
        <CopyNameDialog
          kind="slot"
          source={slot}
          onClose={() => setCopying(false)}
          onCopied={(c) => {
            setCopying(false);
            navigate(setSlotPath(c.id));
          }}
        />
      )}
      <ConfirmDialog
        open={pausing}
        title={t('Bölümü geçici kapat')}
        text={t('"{bolum}" arşivlenmeden satıştan çekilir. {etki} İstediğiniz an "Satışa aç" ile geri alırsınız.', { bolum: slot.name, etki: pauseImpact(slot) })}
        confirmLabel={t('Geçici kapat')}
        busy={pause.isPending}
        error={pause.error}
        onConfirm={() => doPause(true)}
        onClose={() => setPausing(false)}
      />
      <ConfirmDialog
        open={archiving}
        title={t('Bölümü arşivle')}
        text={t('"{bolum}" {adet} menüde kullanılıyor ({menuler}). Arşivlenince bu menülerde sorulmaz. Arşivden geri alınabilir.', { bolum: slot.name, adet: slot.usedBy.length, menuler: slot.usedBy
          .map((u) => u.name)
          .slice(0, 5)
          .join(', ') })}
        confirmLabel={t('Arşivle')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => doArchive(true)}
        onClose={() => setArchiving(false)}
      />
    </>
  );
}
