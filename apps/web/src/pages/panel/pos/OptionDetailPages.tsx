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
import { fmtMoney } from '../../../lib/format';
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
import { OptionGroupDialog, SetSlotDialog } from './optionEditors';
import { CopyNameDialog, groupPauseImpact, pauseImpact, touchSx, usePauseGroup, usePauseSlot } from './optionShared';
import { stockQuantityOf } from './StockOptionDialog';

// ---- Ortak ----

function Crumbs({ section, sectionTo, name }: { section: string; sectionTo: string; name: string }) {
  return (
    <Breadcrumbs aria-label="Konum" sx={{ mb: 1.5, fontSize: 14 }}>
      <Link component={RouterLink} to={POS_PATHS.options} underline="hover" color="inherit">
        Seçenekler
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
      title={`${what} bulunamadı`}
      text="Bağlantı eski olabilir ya da bu işletmenin satış kataloğunu düzenleme yetkiniz yok."
      action={
        <Button component={RouterLink} to={back} variant="contained">
          Seçeneklere dön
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
  if (owner.isError || (groupsQ.data && !group)) return <NotFound what="Seçim grubu" back={back} />;
  if (groupsQ.isError || menu.isError) return <ErrorAlert error={groupsQ.error ?? menu.error} onRetry={() => void (groupsQ.refetch(), menu.refetch())} />;
  if (!group || !menu.data) return null;

  const tab = groupTab(group);
  const doPause = (paused: boolean) =>
    pause.mutate(
      { id: group.id, paused },
      {
        onSuccess: () => {
          setPausing(false);
          setNotice(paused ? 'Grup geçici kapatıldı; satış ekranında ve QR menüde sorulmaz.' : 'Grup yeniden satışta.');
        },
      },
    );
  const doArchive = (archived: boolean) =>
    archive.mutate(archived, {
      onSuccess: () => {
        setArchiving(false);
        setNotice(archived ? 'Grup arşivlendi; satış ekranında sorulmaz. Geçmiş satışlar ve raporlar etkilenmez.' : 'Grup arşivden geri alındı.');
      },
    });

  return (
    <>
      <Crumbs section="Seçim grupları" sectionTo={back} name={group.name} />
      <PageHeader
        title={group.name}
        subtitle={group.prompt ?? undefined}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!group.archived && (
              <Button variant="contained" onClick={() => setEditing(true)} sx={touchSx}>
                Düzenle
              </Button>
            )}
            {!group.archived && group.sourceCategoryId && (
              <Button variant="outlined" disabled={syncSource.isPending} onClick={() => syncSource.mutate(undefined, { onSuccess: (r) => setNotice(`Kategoriyle eşitlendi. ${syncSummary(r)}`) })} sx={touchSx}>
                {syncSource.isPending ? 'Eşitleniyor…' : 'Şimdi eşitle'}
              </Button>
            )}
            {!group.archived &&
              (group.paused ? (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => doPause(false)} sx={touchSx}>
                  Satışa aç
                </Button>
              ) : (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => (group.items.length ? setPausing(true) : doPause(true))} sx={touchSx}>
                  Geçici kapat
                </Button>
              ))}
            <Button variant="outlined" onClick={() => setCopying(true)} sx={touchSx}>
              Kopyala
            </Button>
            {group.archived ? (
              <Button variant="outlined" disabled={archive.isPending} onClick={() => doArchive(false)} sx={touchSx}>
                Arşivden geri al
              </Button>
            ) : (
              <Button variant="outlined" color="error" disabled={archive.isPending} onClick={() => (group.items.length ? setArchiving(true) : doArchive(true))} sx={touchSx}>
                Arşivle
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
          Geçici kapalı. {groupPauseImpact(group)}
        </Alert>
      )}
      {group.archived && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Bu grup arşivde: satış ekranında sorulmaz. Düzenlemek için arşivden geri alın.
        </Alert>
      )}
      <Stack spacing={2.5}>
        <SectionCard>
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
            <Fact label="Tür">
              <StatusBadge status={tab === 'portion' ? 'info' : tab === 'required' ? 'behind' : 'ontrack'} label={GROUP_TAB_LABEL[tab]} />
            </Fact>
            <Fact label="Durum">
              {group.archived ? <StatusBadge status="locked" label="Arşivde" /> : group.paused ? <StatusBadge status="behind" label="Geçici kapalı" /> : <StatusBadge status="ahead" label="Satışta" />}
            </Fact>
            <Fact label="Seçim">{selectionText(group)}</Fact>
            <Fact label="Seçenek">{group.options.length}</Fact>
            {group.sourceCategoryId && (
              <Fact label="Kaynak">
                <StatusBadge status="info" label={sourceBadgeLabel(menu.data.categories, group.sourceCategoryId)} />
              </Fact>
            )}
            <Fact label="Kullanan ürün">{group.items.length}</Fact>
            {group.updatedByName && <Fact label="Son değiştiren">{group.updatedByName}</Fact>}
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
            <Button component={RouterLink} to={optionSalesReportPath(group.id)} size="small" sx={touchSx}>
              Seçim grubu satışları raporu →
            </Button>
          </Stack>
        </SectionCard>

        <SectionCard title="Bu seçim grubunu kullanan ürünler" subtitle="Satış ekranında bu ürünler dokununca sorulur. Bağı katalogda ürün penceresinden ya da grubu düzenleyerek değiştirirsiniz.">
          {group.items.length === 0 ? (
            <EmptyState title="Hiçbir üründe kullanılmıyor" text="Grup satış ekranında görünmez. Düzenle penceresindeki “Kullanan ürünler” alanından ya da katalogda ürün penceresinden bağlayın." />
          ) : (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap component="ul" aria-label="Kullanan ürünler" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {group.items.map((i) => (
                <li key={i.id}>
                  <Chip label={i.name} variant="outlined" />
                </li>
              ))}
            </Stack>
          )}
        </SectionCard>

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
        title="Grubu geçici kapat"
        text={`"${group.name}" arşivlenmeden satıştan çekilir. ${groupPauseImpact(group)} İstediğiniz an "Satışa aç" ile geri alırsınız.`}
        confirmLabel="Geçici kapat"
        busy={pause.isPending}
        error={pause.error}
        onConfirm={() => doPause(true)}
        onClose={() => setPausing(false)}
      />
      <ConfirmDialog
        open={archiving}
        title="Grubu arşivle"
        text={`"${group.name}" ${group.items.length} üründe kullanılıyor (${productText(group.items.slice(0, 5).map((i) => i.name), '')}${group.items.length > 5 ? '…' : ''}). Arşivlenince satış ekranında sorulmaz; geçmiş satışlar ve raporlar etkilenmez. Arşivden geri alınabilir.`}
        confirmLabel="Arşivle"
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
      title="Seçenek satışları"
      subtitle="Ödenmiş adisyonlarda her seçeneğin kaç kez seçildiği, getirdiği ek tutar ve grup içindeki payı. İptal edilen satırlar sayılmaz."
      action={
        <ToggleButtonGroup size="small" exclusive value={days} onChange={(_, v: number | null) => v && setDays(v)} aria-label="Dönem">
          {OPTION_SALES_DAYS.map((d) => (
            <ToggleButton key={d} value={d} sx={{ minHeight: 36, px: 1.25 }}>
              {d} gün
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
        <EmptyState title="Bu dönemde satış yok" text={`Son ${days} günde bu gruptaki seçenekler ödenmiş bir adisyonda seçilmedi.`} />
      ) : (
        <Box component="ul" aria-label="Seçenek satışları" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 0.75 }}>
          {rows.map(({ o, s }) => {
            const share = shareOf(s?.quantity ?? 0, total);
            return (
              <Box component="li" key={o.id} aria-label={`${o.name}: ${s?.quantity ?? 0} adet, ${fmtMoney(s?.revenue ?? 0)}, yüzde ${share}`}>
                <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ fontSize: 14 }}>
                  <Typography component="span" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {o.name}
                  </Typography>
                  <Typography component="span" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                    {(s?.quantity ?? 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 })} adet · {fmtMoney(s?.revenue ?? 0)} · %{share.toLocaleString('tr-TR')}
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
      title="Seçenekler ve malzemeleri"
      subtitle="Her seçeneğin stoktan düşecek malzemesi. Yazdığınız malzeme bu grubu kullanan her ürünün reçetesine işlenir; satışta seçilen seçeneğin malzemesi stoktan düşer."
    >
      {stockOff && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Malzeme yazmak için Stok modülü açık olmalı ve stok kartlarını görme yetkiniz olmalı.
        </Alert>
      )}
      {itemCount === 0 && !stockOff && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Malzeme ürünün reçetesine yazılır; önce grubu bir ürüne bağlayın.
        </Alert>
      )}
      <ErrorAlert error={recipes.error} onRetry={recipes.isError ? () => recipes.refetch() : undefined} />
      {!stockOff && itemCount > 0 && recipes.data && <ApplyAll group={group} recipes={recipes.data} products={products} units={units} />}
      {group.options.length === 0 ? (
        <EmptyState title="Grupta seçenek yok" text="Düzenle ile seçenek ekleyin." />
      ) : (
        <Stack spacing={1.25} component="ul" aria-label="Seçenekler" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {group.options.map((o) => {
            const r = byOption.get(o.id);
            return (
              <Card key={o.id} component="li" variant="outlined" aria-label={o.name} sx={{ p: 1.5, opacity: o.active ? 1 : 0.8 }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography fontWeight={600}>{o.name}</Typography>
                    <Stack direction="row" spacing={0.75} sx={{ mt: 0.5 }} flexWrap="wrap" useFlexGap>
                      <StatusBadge status="ontrack" label={o.priceDelta ? deltaText(o.priceDelta) : 'Ek fiyat yok'} />
                      {o.isDefault && <StatusBadge status="info" label="Varsayılan" />}
                      {o.sourceItemId && <StatusBadge status="locked" label="Kategoriden" />}
                      {!o.active && <StatusBadge status="critical" label="Tükendi / kapalı" />}
                      {o.stock?.cost != null && <StatusBadge status="ontrack" label={`Maliyet ${fmtMoney(o.stock.cost)}`} />}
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
    if (!p) return 'Her satırda bir stok kartı seçin.';
    if (stockQuantityOf(r.quantity) === null) return `${p.name}: miktarı yazın (ör. 30 ya da 0,5).`;
    if (!r.unitId) return `${p.name}: birimi seçin.`;
  }
  if (new Set(rows.map((r) => r.productId)).size !== rows.length) return 'Aynı stok kartı iki kez yazılmış; miktarı tek satırda toplayın.';
  return null;
}

function LineFields({ row, products, units, onChange, onRemove, label }: { row: LineDraft; products: LookupProduct[]; units: UnitRef[]; onChange(p: Partial<LineDraft>): void; onRemove?(): void; label: string }) {
  const card = products.find((p) => p.id === row.productId);
  const list = card ? unitsOfFamily(units, card.family, card.displayUnitId ?? card.unitId) : [];
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
      <ProductPicker products={products} value={row.productId} onChange={(p) => onChange({ productId: p?.id ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '' })} label="Stok kartı" sx={{ flex: 2, minWidth: 200 }} />
      <TextField size="small" label="Miktar" value={row.quantity} onChange={(e) => onChange({ quantity: e.target.value })} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': `${label} miktarı` } }} sx={{ width: { xs: '100%', sm: 110 } }} />
      <TextField select size="small" label="Birim" value={list.some((u) => u.id === row.unitId) ? row.unitId : ''} onChange={(e) => onChange({ unitId: e.target.value })} disabled={!card} sx={{ width: { xs: '100%', sm: 130 } }}>
        {list.map((u) => (
          <MenuItem key={u.id} value={u.id}>
            {u.abbreviation}
          </MenuItem>
        ))}
      </TextField>
      {onRemove && (
        <IconButton aria-label={`${label}: satırı kaldır`} onClick={onRemove} sx={{ width: 44, height: 44 }}>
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
    const p = !filled.length && !option.lines.length ? 'Malzeme için bir stok kartı seçin.' : lineProblem(filled, products);
    setProblem(p);
    if (p) return;
    save.mutate(
      filled.map((r) => ({ productId: r.productId, quantity: stockQuantityOf(r.quantity)!, unitId: r.unitId })),
      {
        onSuccess: (res) => {
          setRows(null);
          setSaved(`${res.recipes} ürün reçetesine yazıldı${res.recipesCreated ? ` (${res.recipesCreated} reçete açıldı)` : ''}.`);
        },
      },
    );
  };
  const coverage = option.covered < itemCount ? `${option.covered}/${itemCount} ürünün reçetesinde` : `${itemCount} ürünün reçetesinde`;

  if (!editing)
    return (
      <Box sx={{ bgcolor: 'action.hover', borderRadius: 1.5, p: 1.25 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
              Malzemeler{option.lines.length ? ` · ${coverage}` : ''}
            </Typography>
            <Typography variant="body2">{option.lines.length ? option.lines.map((l) => `${l.productName} ${String(l.quantity).replace('.', ',')} ${l.unit}`).join(' · ') : 'Malzeme yok: satışta stoktan bir şey düşmez.'}</Typography>
            {option.varies && (
              <Typography variant="caption" color="warning.main" component="p" sx={{ m: 0 }}>
                Ürünlere göre farklı; kaydedince hepsine aynısı yazılır.
              </Typography>
            )}
            {saved && (
              <Typography variant="caption" color="success.main" role="status" component="p" sx={{ m: 0 }}>
                {saved}
              </Typography>
            )}
          </Box>
          <Button size="small" onClick={start} aria-label={`${option.name} malzemelerini düzenle`} sx={touchSx}>
            {option.lines.length ? 'Malzemeleri düzenle' : 'Malzeme ekle'}
          </Button>
        </Stack>
      </Box>
    );

  return (
    <Box component="form" onSubmit={submit} noValidate aria-label={`${option.name} malzemeleri`} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
      <Stack spacing={1}>
        {rows.map((r, i) => (
          <LineFields
            key={r.key}
            row={r}
            products={products}
            units={units}
            label={`${option.name} ${i + 1}. malzeme`}
            onChange={(p) => setRows((prev) => prev!.map((x) => (x.key === r.key ? { ...x, ...p } : x)))}
            onRemove={() => setRows((prev) => prev!.filter((x) => x.key !== r.key))}
          />
        ))}
        <Box>
          <Button size="small" startIcon={<AddIcon />} onClick={() => setRows((prev) => [...prev!, { key: draftKey(), productId: '', quantity: '', unitId: '' }])} sx={touchSx}>
            Malzeme satırı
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
            Vazgeç
          </Button>
          <Button type="submit" variant="contained" disabled={save.isPending} sx={touchSx}>
            {itemCount > 1 ? `${itemCount} ürüne kaydet` : 'Kaydet'}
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
          setDone(`${card?.name ?? 'Malzeme'} ${r.options} seçeneğe, ${r.recipes} ürün reçetesine yazıldı.`);
          setRow({ key: 'all', productId: '', quantity: '', unitId: '' });
        },
      },
    );
  return (
    <Box component="form" onSubmit={submit} noValidate aria-label="Tüm seçeneklere uygula" sx={{ mb: 2, p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
      <Typography fontWeight={600} sx={{ mb: 0.25 }}>
        Tüm seçeneklere uygula
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.25 }}>
        Bir malzemeyi {group.options.length} seçeneğin hepsine yazar (ör. her sosa 1 sos kabı). Seçenekte aynı stok kartı varsa miktarı değişir, diğer malzemeler kalır.
      </Typography>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} alignItems={{ md: 'flex-start' }}>
        <Box sx={{ flex: 1 }}>
          <LineFields row={row} products={products} units={units} label="Tüm seçenekler" onChange={(p) => setRow((r) => ({ ...r, ...p }))} />
        </Box>
        <Button type="submit" variant="outlined" disabled={apply.isPending} sx={{ ...touchSx, whiteSpace: 'nowrap' }}>
          Tümüne uygula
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
        title="Tüm seçeneklere uygula"
        text={`${card?.name ?? ''} ${row.quantity} ${unit?.abbreviation ?? ''}; "${group.name}" grubunun ${group.options.length} seçeneğine, ${recipes.items.length} ürünün (${recipes.items
          .slice(0, 4)
          .map((i) => i.name)
          .join(', ')}${recipes.items.length > 4 ? '…' : ''}) reçetesine yazılır.`}
        confirmLabel="Uygula"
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
  if (s.sourceCategoryId) return `Kategoriden: ${menu.categories.find((c) => c.id === s.sourceCategoryId)?.name ?? 'bulunamadı'}`;
  return `${s.items.length} ürün`;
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
  if (owner.isError || (slotsQ.data && !slot)) return <NotFound what="Menü bölümü" back={back} />;
  if (slotsQ.isError || menu.isError) return <ErrorAlert error={slotsQ.error ?? menu.error} onRetry={() => void (slotsQ.refetch(), menu.refetch())} />;
  if (!slot || !menu.data) return null;

  const doPause = (paused: boolean) =>
    pause.mutate(
      { id: slot.id, paused },
      {
        onSuccess: () => {
          setPausing(false);
          setNotice(paused ? 'Bölüm geçici kapatıldı; satış ekranında sorulmaz.' : 'Bölüm yeniden satışta.');
        },
      },
    );
  const doArchive = (archived: boolean) =>
    archive.mutate(archived, {
      onSuccess: () => {
        setArchiving(false);
        setNotice(archived ? 'Bölüm arşivlendi.' : 'Bölüm arşivden geri alındı.');
      },
    });
  const state = slot.archived ? (
    <StatusBadge status="locked" label="Arşivde" />
  ) : slot.paused ? (
    <StatusBadge status="behind" label="Geçici kapalı" />
  ) : !slot.sourceCategoryId && slot.items.filter((i) => i.active && !i.archived).length === 0 ? (
    <StatusBadge status="critical" label="Seçilecek ürün yok" />
  ) : (
    <StatusBadge status="ahead" label="Satışta" />
  );
  const components = slot.sourceCategoryId ? categoryItems.map((i) => ({ menuItemId: i.id, name: i.name, listPrice: i.price, archived: false, priceDelta: 0, isDefault: false, active: i.active })) : slot.items;

  return (
    <>
      <Crumbs section="Menü bölümleri" sectionTo={back} name={slot.name} />
      <PageHeader
        title={slot.name}
        subtitle={slot.prompt ?? undefined}
        action={
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!slot.archived && (
              <Button variant="contained" onClick={() => setEditing(true)} sx={touchSx}>
                Düzenle
              </Button>
            )}
            {!slot.archived &&
              (slot.paused ? (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => doPause(false)} sx={touchSx}>
                  Satışa aç
                </Button>
              ) : (
                <Button variant="outlined" disabled={pause.isPending} onClick={() => (slot.usedBy.length ? setPausing(true) : doPause(true))} sx={touchSx}>
                  Geçici kapat
                </Button>
              ))}
            <Button variant="outlined" onClick={() => setCopying(true)} sx={touchSx}>
              Kopyala
            </Button>
            {slot.archived ? (
              <Button variant="outlined" disabled={archive.isPending} onClick={() => doArchive(false)} sx={touchSx}>
                Arşivden geri al
              </Button>
            ) : (
              <Button variant="outlined" color="error" disabled={archive.isPending} onClick={() => (slot.usedBy.length ? setArchiving(true) : doArchive(true))} sx={touchSx}>
                Arşivle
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
          Geçici kapalı. {pauseImpact(slot)}
        </Alert>
      )}
      <Stack spacing={2.5}>
        <SectionCard>
          <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
            <Fact label="Durum">{state}</Fact>
            <Fact label="Bileşenler">{slotSummary(slot, menu.data)}</Fact>
            <Fact label="Seçim">{slot.minSelect === slot.maxSelect ? (slot.minSelect === 0 ? 'İsteğe bağlı' : `${slot.minSelect}`) : `${slot.minSelect}–${slot.maxSelect}`}</Fact>
            <Fact label="Tekrar seçim">{slot.allowRepeat ? 'Evet' : 'Hayır'}</Fact>
            <Fact label="Kullanan menü">{slot.usedBy.length}</Fact>
          </Stack>
          <Stack direction="row" spacing={1} sx={{ mt: 2 }} flexWrap="wrap" useFlexGap>
            <Button component={RouterLink} to={setComponentsReportPath(slot.name)} size="small" sx={touchSx}>
              Bileşen satışları raporu →
            </Button>
          </Stack>
        </SectionCard>

        <SectionCard title="Bileşenler" subtitle={slot.sourceCategoryId ? 'Kategorinin satıştaki ürünleri; kategoriye eklenen ürün kendiliğinden gelir (menü ürünü gelmez).' : 'Müşterinin bu adımda seçebileceği ürünler, sırasıyla. Fiyat farkı menü fiyatına eklenir.'}>
          {components.length === 0 ? (
            <EmptyState title="Seçilecek ürün yok" text="Düzenle ile ürün ekleyin ya da kaynak kategori seçin; boş zorunlu bölüm menüyü satıştan düşürür." />
          ) : (
            <Stack component="ol" spacing={0.75} aria-label="Bileşenler" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {components.map((c) => (
                <Card key={c.menuItemId} component="li" variant="outlined" sx={{ px: 1.5, py: 1, opacity: c.active && !c.archived ? 1 : 0.75 }}>
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                    <Typography fontWeight={600} sx={{ flex: 1, minWidth: 140 }}>
                      {c.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Liste {fmtMoney(c.listPrice)}
                    </Typography>
                    {c.priceDelta > 0 && <StatusBadge status="info" label={`Fark ${deltaText(c.priceDelta)}`} />}
                    {c.isDefault && <StatusBadge status="ontrack" label="Varsayılan" />}
                    {!c.active && <StatusBadge status="behind" label="Kapalı" />}
                    {c.archived && <StatusBadge status="locked" label="Arşivde" />}
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </SectionCard>

        <SectionCard title="Bu bölümü kullanan menüler" subtitle="Menü ürünlerinin bölümleri katalogda ürün penceresinden değişir.">
          {slot.usedBy.length === 0 ? (
            <EmptyState title="Hiçbir menüde kullanılmıyor" text="Katalogda bir ürünü “menü ürünü” yapıp bu bölümü bağlayın; ürün penceresinden “Yeni bölüm” de açabilirsiniz." />
          ) : (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap component="ul" aria-label="Kullanan menüler" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {slot.usedBy.map((u) => (
                <li key={u.id}>
                  <Chip label={u.alternativeGroup ? `${u.name} · alternatif: ${u.alternativeGroup}` : u.name} variant="outlined" />
                </li>
              ))}
            </Stack>
          )}
        </SectionCard>
      </Stack>

      {editing && <SetSlotDialog menu={menu.data} slot={slot} onSaved={() => setNotice('Menü bölümü güncellendi.')} onClose={() => setEditing(false)} />}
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
        title="Bölümü geçici kapat"
        text={`"${slot.name}" arşivlenmeden satıştan çekilir. ${pauseImpact(slot)} İstediğiniz an "Satışa aç" ile geri alırsınız.`}
        confirmLabel="Geçici kapat"
        busy={pause.isPending}
        error={pause.error}
        onConfirm={() => doPause(true)}
        onClose={() => setPausing(false)}
      />
      <ConfirmDialog
        open={archiving}
        title="Bölümü arşivle"
        text={`"${slot.name}" ${slot.usedBy.length} menüde kullanılıyor (${slot.usedBy
          .map((u) => u.name)
          .slice(0, 5)
          .join(', ')}). Arşivlenince bu menülerde sorulmaz. Arşivden geri alınabilir.`}
        confirmLabel="Arşivle"
        danger
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => doArchive(true)}
        onClose={() => setArchiving(false)}
      />
    </>
  );
}
