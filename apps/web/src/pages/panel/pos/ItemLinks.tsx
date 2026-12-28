/**
 * Ürün penceresindeki POS-2 bölümleri: ürünün seçim grupları ve menü
 * ürününün bölümleri (sıralı; alternatif grup adıyla). Değişiklik pencere
 * kaydedilince gönderilir. POS-2b: grupların koşulları ("Şu seçilince sor").
 * d1c (Kardo çizelgesi B·P59/P59b/REA): "Yeni bölüm" ve "Bu ürüne özel
 * seçenek" kısa yolları (açılınca listeye eklenir, pencere kaydedilince
 * ürüne bağlanır), bağlı grup/bölüm adından detay sayfasına (yeni sekmede)
 * geçiş ve ürün bağında seçenek gizleme ("Bu üründe gizle").
 */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { Alert, Autocomplete, Box, Button, Card, IconButton, Link, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { itemPath } from '../../../lib/posD1b';
import type { MenuAdmin, OptionGroupAdmin, SetSlotAdmin } from '../../../lib/pos';
import { GROUP_TAB_LABEL, groupTab, type LimitDraft, limitProblem, lonelyAlternatives, POS_PATHS, pruneConditions, selectionText, usePosMenu, usePosOptionGroups, usePosSetSlots } from '../../../lib/posPanel';
import { optionGroupPath, setSlotPath } from '../../../lib/posOptionPages';
import { OptionGroupDialog, SetSlotDialog } from './optionEditors';
import { draggingSx, useSortable } from './Sortable';
import { ancestors } from '../../../lib/menuTree';
import { t } from '../../../i18n';
import { PART, withPart } from './common';

/** Ürün penceresinin içinde açılan pencerenin gönderimi ürün formuna taşmasın (React olayları portal üzerinden kabarır). */
const isolate = { onSubmit: (e: { stopPropagation(): void }) => e.stopPropagation(), onKeyDown: (e: { stopPropagation(): void }) => e.stopPropagation() };

/** Dokunmatik hedef (44 px). */
const iconSx = { width: 44, height: 44 } as const;

/** Bağlı grup/bölüm adı: detay sayfası yeni sekmede (pencere ve kaydedilmemiş değişiklikler kaybolmaz). */
function DetailLink({ to, name, kind }: { to: string; name: string; kind: 'group' | 'slot' }) {
  const label = kind === 'group' ? t('{ad} grubunun ayrıntısı (yeni sekmede açılır)', { ad: name }) : t('{ad} bölümünün ayrıntısı (yeni sekmede açılır)', { ad: name });
  return (
    <Link component={RouterLink} to={to} target="_blank" rel="noopener" underline="hover" color="inherit" aria-label={label}>
      {name}
    </Link>
  );
}

export type SlotLink = { slotId: string; alternativeGroup: string | null };

function SectionHead({ title, to, linkText, id }: { title: string; to: string; linkText: string; id: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 0.75 }}>
      <Typography fontWeight={600} id={id}>
        {title}
      </Typography>
      <Link component={RouterLink} to={to} variant="body2">
        {linkText}
      </Link>
    </Stack>
  );
}

type GroupOption = OptionGroupAdmin['options'][number] & { groupName: string };

/**
 * Ürünün seçim grupları: satış ekranında bu sırayla sorulur. POS-2b: her
 * grup (ilki hariç) "Şu seçilince sor" ile önceki grupların seçeneklerine
 * bağlanabilir; sıra değişince önceki grupta kalmayan seçenek koşuldan düşer.
 */
export function OptionGroupLinks({
  businessId,
  value,
  onChange,
  conditions = {},
  onConditions,
  hidden = {},
  onHidden,
  limits = {},
  onLimits,
  itemName,
}: {
  businessId: string;
  value: string[];
  onChange(ids: string[]): void;
  conditions?: Record<string, string[]>;
  onConditions?(c: Record<string, string[]>): void;
  /** d1c: bu üründe gizlenen seçenekler (grup → seçenekler). */
  hidden?: Record<string, string[]>;
  onHidden?(h: Record<string, string[]>): void;
  /** Bu üründe ayrı seçim sınırı (grup → giriş metni). */
  limits?: Record<string, LimitDraft>;
  onLimits?(l: Record<string, LimitDraft>): void;
  /** d1c: "Bu ürüne özel seçenek" önerisi için ürünün adı. */
  itemName?: string;
}) {
  const q = usePosOptionGroups(businessId);
  const menuQ = usePosMenu(businessId);
  const [picker, setPicker] = useState(0);
  const [notice, setNotice] = useState('');
  const [ownGroup, setOwnGroup] = useState(false);
  const [hiding, setHiding] = useState<string | null>(null);
  const [limiting, setLimiting] = useState<string | null>(null);
  const limitMax = q.data?.itemLimitMax;
  const groups = q.data?.groups ?? [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const optionGroup = new Map(groups.flatMap((g) => g.options.map((o) => [o.id, g.id] as const)));
  const linked = value.map((id) => byId.get(id) ?? ({ id, name: 'Bilinmeyen grup', archived: true } as OptionGroupAdmin));
  const candidates = groups.filter((g) => !g.archived && !value.includes(g.id));

  /** Grup listesi değişince koşullar sıraya göre ayıklanır; düşen koşul söylenir. */
  const change = (ids: string[]) => {
    onChange(ids);
    // Üründen kalkan grubun sınırı da kalkar.
    if (onLimits && Object.keys(limits).some((k) => !ids.includes(k))) onLimits(Object.fromEntries(Object.entries(limits).filter(([k]) => ids.includes(k))));
    if (!onConditions || !q.data) return;
    const next = pruneConditions(ids, conditions, optionGroup);
    const lost = ids.filter((id) => (conditions[id]?.length ?? 0) > (next[id]?.length ?? 0));
    if (lost.length || Object.keys(conditions).some((k) => !ids.includes(k))) onConditions(next);
    // Üründen kalkan grubun gizlemesi de kalkar.
    if (onHidden && Object.keys(hidden).some((k) => !ids.includes(k))) onHidden(Object.fromEntries(Object.entries(hidden).filter(([k]) => ids.includes(k))));
    if (lost.length)
      setNotice(
        lost
          .map((id) => {
            const name = byId.get(id)?.name ?? t('Grup');
            if (ids.indexOf(id) === 0) return t('{ad} artık ilk sırada; koşulu kaldırıldı.', { ad: name });
            return next[id]?.length ? t('{ad}: koşuldaki bazı seçenekler artık önceki gruplarda değil; çıkarıldı.', { ad: name }) : t('{ad}: koşuldaki seçenekler artık önceki gruplarda değil; koşul kaldırıldı.', { ad: name });
          })
          .join(' '),
      );
  };
  const sort = useSortable<OptionGroupAdmin>({ items: linked, getId: (g) => g.id, getLabel: (g) => g.name, onReorder: change });
  const optName = (id: string) => {
    const g = byId.get(optionGroup.get(id) ?? '');
    return g?.options.find((o) => o.id === id)?.name ?? t('Silinmiş seçenek');
  };
  return (
    <Box>
      <SectionHead id="pos-item-groups" title={t('Seçim grupları')} to={POS_PATHS.options} linkText={t('Grupları yönet →')} />
      {ownGroup && menuQ.data && (
        <Box {...isolate}>
          <OptionGroupDialog
            menu={menuQ.data}
            group={null}
            title={itemName ? t('{itemName}: bu ürüne özel seçenek', { itemName }) : t('Bu ürüne özel seçenek')}
            template={{ kind: 'OPTION', name: itemName ? t('{urun} seçenekleri', { urun: itemName }).slice(0, 60) : '', prompt: '', options: [{ name: '', priceDelta: 0, isDefault: false }] }}
            onClose={() => setOwnGroup(false)}
            onSaved={(id) => {
              if (!value.includes(id)) change([...value, id]);
              setNotice(t('Grup açıldı ve listeye eklendi; ürünü kaydedince bağlanır.'));
            }}
          />
        </Box>
      )}
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading rows={1} />
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('Ürün satılırken bu sırayla sorulur. Zorunlu grup seçilmeden ürün adisyona eklenmez.')}
            {onConditions ? t(' Bir grubu yalnız önceki bir grupta belli bir seçenek seçilince sordurmak için "Şu seçilince sor"u kullanın (ör. "Soslu" seçilince "Sos").') : ''}
          </Typography>
          {sort.live}
          {notice && (
            <Alert severity="info" role="status" onClose={() => setNotice('')} sx={{ mb: 1 }}>
              {notice}
            </Alert>
          )}
          {linked.length > 0 && (
            <Stack component="ol" spacing={0.75} aria-labelledby="pos-item-groups" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }}>
              {sort.ordered.map((g) => {
                const at = value.indexOf(g.id);
                const earlier: GroupOption[] = value
                  .slice(0, at)
                  .map((id) => byId.get(id))
                  .filter((x): x is OptionGroupAdmin => !!x?.options)
                  .flatMap((pg) => pg.options.map((o) => ({ ...o, groupName: pg.name })));
                const chosen = conditions[g.id] ?? [];
                const off = hidden[g.id] ?? [];
                const limit = limits[g.id];
                const limited = !!limit && !!(limit.min.trim() || limit.max.trim());
                const canLimit = !!onLimits && !!limitMax && !!g.options && g.kind !== 'PORTION';
                const limitErr = canLimit ? limitProblem(g, limit, limitMax) : null;
                const chosenOpts = chosen.map((id) => earlier.find((o) => o.id === id) ?? ({ id, name: optName(id), groupName: '' } as GroupOption));
                return (
                  <Card key={g.id} component="li" variant="outlined" {...sort.rowProps(g)} aria-label={g.name} sx={{ px: 1, py: 0.5, ...draggingSx }}>
                    <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                      {sort.handle(g)}
                      <Box sx={{ flex: '1 1 140px', minWidth: 0 }}>
                        <Typography variant="body2" fontWeight={600} noWrap>
                          {g.options ? <DetailLink to={optionGroupPath(g.id)} name={g.name} kind="group" /> : g.name}
                          {g.archived ? t(' (arşivde)') : ''}
                        </Typography>
                        {g.options && (
                          <Typography variant="caption" color="text.secondary" noWrap component="p" sx={{ m: 0 }}>
                            {selectionText(g)} · {g.options.map((o) => (off.includes(o.id) ? t('{secenek} (gizli)', { secenek: o.name }) : o.name)).join(', ')}
                          </Typography>
                        )}
                        <Stack direction="row" columnGap={1} flexWrap="wrap" useFlexGap>
                          {off.length > 0 && <StatusBadge status="behind" label={t('{adet} gizli', { adet: off.length })} />}
                          {chosen.length > 0 && <StatusBadge status="info" label={t('Koşullu')} />}
                          {limited && <StatusBadge status="info" label={t('Bu üründe ayrı sınır')} />}
                          {g.kind && <StatusBadge status={groupTab(g) === 'portion' ? 'info' : groupTab(g) === 'required' ? 'behind' : 'ontrack'} label={t(GROUP_TAB_LABEL[groupTab(g)])} />}
                        </Stack>
                      </Box>
                      <Stack direction="row" sx={{ ml: 'auto' }}>
                        {canLimit && (
                          <IconButton
                            size="small"
                            aria-label={t('{ad}: bu üründe seçim sınırı', { ad: g.name })}
                            aria-expanded={limiting === g.id || limited || !!limitErr}
                            onClick={() => setLimiting(limiting === g.id ? null : g.id)}
                            sx={{ ...iconSx, color: limited ? 'info.main' : undefined }}
                          >
                            <TuneOutlinedIcon fontSize="small" />
                          </IconButton>
                        )}
                        {onHidden && g.options && (
                          <IconButton
                            size="small"
                            aria-label={t('{ad}: bu üründe gizlenecek seçenekler', { ad: g.name })}
                            aria-expanded={hiding === g.id}
                            onClick={() => setHiding(hiding === g.id ? null : g.id)}
                            sx={{ ...iconSx, color: off.length ? 'warning.main' : undefined }}
                          >
                            <VisibilityOffOutlinedIcon fontSize="small" />
                          </IconButton>
                        )}
                        <IconButton size="small" aria-label={t('{ad} grubunu üründen kaldır', { ad: g.name })} onClick={() => change(value.filter((id) => id !== g.id))} sx={iconSx}>
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Stack>
                    {canLimit && (limiting === g.id || !!limit) && (
                      <Box sx={{ pl: { xs: 0, sm: 5 }, pb: 0.75, pt: 0.75 }}>
                        <Stack direction="row" spacing={1}>
                          {(['min', 'max'] as const).map((side) => (
                            <TextField
                              key={side}
                              size="small"
                              label={side === 'min' ? t('En az') : t('En çok')}
                              value={limit?.[side] ?? ''}
                              onChange={(e) => onLimits!({ ...limits, [g.id]: { ...(limit ?? { min: '', max: '' }), [side]: e.target.value } })}
                              placeholder={side === 'min' ? String(g.minSelect) : g.maxSelect === null ? t('Sınırsız') : String(g.maxSelect)}
                              error={!!limitErr}
                              slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: 'numeric', maxLength: 2, 'aria-label': side === 'min' ? t('{ad}: bu üründe en az', { ad: g.name }) : t('{ad}: bu üründe en çok', { ad: g.name }) } }}
                              sx={{ width: 120 }}
                            />
                          ))}
                        </Stack>
                        <Typography variant="caption" component="p" role={limitErr ? 'alert' : undefined} color={limitErr ? 'error' : 'text.secondary'} sx={{ m: 0, mt: 0.5 }}>
                          {limitErr ?? t('Yalnız bu üründe geçer. Boş kutuda grubun kendi sınırı kalır.')}
                        </Typography>
                      </Box>
                    )}
                    {onHidden && g.options && (hiding === g.id || off.length > 0) && (
                      <Box sx={{ pl: { xs: 0, sm: 5 }, pb: 0.75, pt: 0.25 }}>
                        <Autocomplete
                          multiple
                          size="small"
                          options={g.options}
                          value={g.options.filter((o) => off.includes(o.id))}
                          getOptionLabel={(o) => o.name}
                          isOptionEqualToValue={(a, b) => a.id === b.id}
                          disableCloseOnSelect
                          filterSelectedOptions
                          onChange={(_, v) => {
                            const next = { ...hidden };
                            if (v.length) next[g.id] = v.map((o) => o.id);
                            else delete next[g.id];
                            onHidden(next);
                          }}
                          noOptionsText={t('Gizlenecek seçenek kalmadı')}
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              label={t('Bu üründe gizle')}
                              placeholder={off.length ? undefined : t('Hepsi görünür')}
                              helperText={off.length ? t('Bu seçenekler bu üründe sorulmaz; grubu kullanan diğer ürünlerde görünür (ör. bu üründe yulaf sütü yok).') : t('Boş: grubun bütün seçenekleri sorulur.')}
                              slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': t('{ad}: bu üründe gizle', { ad: g.name }) } }}
                            />
                          )}
                          sx={{ maxWidth: 480 }}
                        />
                      </Box>
                    )}
                    {onConditions && at > 0 && (
                      <Box sx={{ pl: { xs: 0, sm: 5 }, pb: 0.75, pt: 0.25 }}>
                        <Autocomplete
                          multiple
                          size="small"
                          options={earlier}
                          value={chosenOpts}
                          groupBy={(o) => o.groupName}
                          getOptionLabel={(o) => o.name}
                          isOptionEqualToValue={(a, b) => a.id === b.id}
                          disableCloseOnSelect
                          filterSelectedOptions
                          onChange={(_, v) => {
                            const ids = v.map((o) => o.id);
                            const next = { ...conditions };
                            if (ids.length) next[g.id] = ids;
                            else delete next[g.id];
                            onConditions(next);
                          }}
                          noOptionsText={t('Önceki gruplarda seçenek yok')}
                          renderInput={(params) => (
                            <TextField
                              {...params}
                              label={t('Şu seçilince sor')}
                              placeholder={chosen.length ? undefined : t('Her zaman sorulur')}
                              helperText={chosen.length ? t('Yalnız {secenekler} seçilince sorulur; yoksa zorunluluğu aranmaz.', { secenekler: chosen.map(optName).join(t(' ya da ')) }) : t('Boş: her zaman sorulur.')}
                              slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': t('{grup}: Şu seçilince sor', { grup: g.name }) } }}
                            />
                          )}
                          sx={{ maxWidth: 480 }}
                        />
                      </Box>
                    )}
                  </Card>
                );
              })}
            </Stack>
          )}
          {groups.length === 0 ? (
            <Alert severity="info">
              {withPart(t('Henüz seçim grubu yok. {sayfa} sayfasından Boy, Süt ya da Ekstralar gibi gruplar kurun.', { sayfa: PART }), (
                <Link component={RouterLink} to={POS_PATHS.options}>
                  {t('Seçenekler')}
                </Link>
              ))}
            </Alert>
          ) : (
            <Autocomplete
              key={picker}
              size="small"
              options={candidates}
              getOptionLabel={(g) => g.name}
              onChange={(_, g) => {
                if (!g) return;
                change([...value, g.id]);
                setPicker((n) => n + 1);
              }}
              renderOption={(props, g) => {
                const { key, ...rest } = props as typeof props & { key: string };
                return (
                  <li key={key} {...rest}>
                    <Box>
                      <Typography variant="body2">{g.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {t(GROUP_TAB_LABEL[groupTab(g)])} · {selectionText(g)} · {t('{adet} seçenek', { adet: g.options.length })}
                      </Typography>
                    </Box>
                  </li>
                );
              }}
              noOptionsText={t('Eklenecek grup kalmadı')}
              renderInput={(params) => <TextField {...params} label={t('Seçim grubu ekle')} placeholder={t('Grup ara')} />}
              sx={{ maxWidth: 420 }}
            />
          )}
          <Button size="small" startIcon={<AddIcon />} onClick={() => setOwnGroup(true)} disabled={!menuQ.data} sx={{ mt: 1, minHeight: 44 }}>
            {t('Bu ürüne özel seçenek')}
          </Button>
        </>
      )}
    </Box>
  );
}

/** Menü ürününün bölümleri; aynı alternatif grup adını taşıyan bölümlerden biri doldurulur. */
// Menü tek satırken de ayrı bileşenlerin tanımlı hedeflerini gösterir.
// Şube ve baskı ayarlarına göre son kararı mutfak verir.
export function ComponentRoutes({ menu, slot }: { menu: MenuAdmin; slot: SetSlotAdmin }) {
  const categories = new Map(menu.categories.map(c => [c.id, c]));
  const ids = new Set(slot.items.filter(i => i.active && !i.archived).map(i => i.menuItemId));
  const items = menu.items.filter(i => !i.archived && i.kind === 'ITEM' && (slot.sourceCategoryId ? i.menuCategoryId === slot.sourceCategoryId : ids.has(i.id)));
  return <details>
    <summary>{t('Bileşen yönlendirmesi ({adet})', { adet: items.length })}</summary>
    {items.map(item => {
      const cat = categories.get(item.menuCategoryId ?? '');
      // Mutfak yönlendirmesi gibi: ürün, kategorisi, sonra bütün üstleri (yakından köke).
      const chain = cat ? [cat, ...ancestors(menu.categories, cat.id).reverse()] : [];
      const target = [item, ...chain].find(x => x?.stationNames?.length || x?.printerIds?.length);
      const printers = menu.printers?.filter(p => target?.printerIds?.includes(p.id)).map(p => [menu.branches.find(b => b.id === p.branchId)?.name, p.name].filter(Boolean).join(' · '));
      const names = [...(target?.stationNames ?? []), ...(printers ?? [])];
      return <Typography variant="body2" key={item.id}>
        <Link component={RouterLink} target="_blank" rel="noopener" to={itemPath(item.id, menu.business.id)}>{item.name}</Link>
        {' → '}{names.join(', ') || t('Şube varsayılanı')}{target && target !== item && ' (kategoriden)'}
      </Typography>;
    })}
  </details>;
}

export function SetSlotLinks({ businessId, value, onChange, tried }: { businessId: string; value: SlotLink[]; onChange(v: SlotLink[]): void; tried: boolean }) {
  const q = usePosSetSlots(businessId);
  const menuQ = usePosMenu(businessId);
  const [picker, setPicker] = useState(0);
  const [newSlot, setNewSlot] = useState(false);
  const [notice, setNotice] = useState('');
  const slots = q.data?.slots ?? [];
  const byId = new Map(slots.map((s) => [s.id, s]));
  const lonely = new Set(lonelyAlternatives(value));
  const altNames = [...new Set(value.map((v) => v.alternativeGroup?.trim()).filter((x): x is string => !!x))];
  const candidates = slots.filter((s) => !s.archived && !value.some((v) => v.slotId === s.id));
  const rows = value.map((v) => ({ ...v, slot: byId.get(v.slotId) }));
  type Row = (typeof rows)[number];
  const sort = useSortable<Row>({ items: rows, getId: (r) => r.slotId, getLabel: (r) => r.slot?.name ?? t('Bölüm'), onReorder: (ids) => onChange(ids.map((id) => value.find((v) => v.slotId === id)!)) });
  const summary = (s: SetSlotAdmin) => (s.sourceCategoryId ? t('kategoriden') : t('{adet} ürün', { adet: s.items.length })) + ` · ${s.minSelect === s.maxSelect ? t('{adet} seçim', { adet: s.minSelect }) : t('{en_az}–{en_cok} seçim', { en_az: s.minSelect, en_cok: s.maxSelect })}`;
  return (
    <Box>
      <SectionHead id="pos-item-slots" title={t('Menü bölümleri')} to={`${POS_PATHS.options}?sekme=bolumler`} linkText={t('Bölümleri yönet →')} />
      {newSlot && menuQ.data && (
        <Box {...isolate}>
          <SetSlotDialog
            menu={menuQ.data}
            slot={null}
            onClose={() => setNewSlot(false)}
            onSaved={(id) => {
              if (!value.some((v) => v.slotId === id)) onChange([...value, { slotId: id, alternativeGroup: null }]);
              setNotice(t('Bölüm açıldı ve menüye eklendi; ürünü kaydedince bağlanır.'));
            }}
          />
        </Box>
      )}
      {notice && (
        <Alert severity="success" role="status" onClose={() => setNotice('')} sx={{ mb: 1 }}>
          {notice}
        </Alert>
      )}
      <ErrorAlert error={q.error} />
      {q.isPending ? (
        <Loading rows={1} />
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('Satışta bu sırayla sorulur. İki ya da daha çok bölüme aynı alternatif grup adını verirseniz (ör. “Yan ürün”) müşteri bunlardan birini doldurur.')}
          </Typography>
          {sort.live}
          {value.length > 0 && (
            <Stack component="ol" spacing={0.75} aria-labelledby="pos-item-slots" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1 }}>
              {sort.ordered.map((r) => {
                const alt = r.alternativeGroup?.trim() ?? '';
                const bad = !!alt && lonely.has(alt);
                const name = r.slot?.name ?? t('Bilinmeyen bölüm');
                return (
                  <Card key={r.slotId} component="li" variant="outlined" {...sort.rowProps(r)} aria-label={name} sx={{ px: 1, py: 0.75, ...draggingSx }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} spacing={1}>
                      <Stack direction="row" alignItems="center" spacing={1} sx={{ flex: 1, minWidth: 0 }}>
                        {sort.handle(r)}
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600} noWrap>
                            {r.slot ? <DetailLink to={setSlotPath(r.slotId)} name={name} kind="slot" /> : name}
                            {r.slot?.archived ? t(' (arşivde)') : ''}
                          </Typography>
                          {menuQ.data && r.slot && <ComponentRoutes menu={menuQ.data} slot={r.slot} />}
                          {r.slot?.paused && !r.slot.archived && <StatusBadge status="behind" label={t('Geçici kapalı')} />}
                          {r.slot && (
                            <Typography variant="caption" color="text.secondary">
                              {summary(r.slot)}
                            </Typography>
                          )}
                        </Box>
                      </Stack>
                      <Stack direction="row" alignItems="flex-start" spacing={0.5}>
                        <TextField
                          size="small"
                          label={t('Alternatif grup')}
                          value={r.alternativeGroup ?? ''}
                          onChange={(e) => onChange(value.map((v) => (v.slotId === r.slotId ? { ...v, alternativeGroup: e.target.value || null } : v)))}
                          error={bad && tried}
                          helperText={bad ? t('En az iki bölüm aynı adı taşımalı') : t('Boş: her zaman sorulur')}
                          slotProps={{ htmlInput: { maxLength: 40, list: 'pos-alt-groups', 'aria-label': t('{ad} alternatif grubu', { ad: name }) } }}
                          sx={{ width: { xs: '100%', sm: 220 } }}
                        />
                        <IconButton size="small" aria-label={t('{ad} bölümünü menüden kaldır', { ad: name })} onClick={() => onChange(value.filter((v) => v.slotId !== r.slotId))} sx={iconSx}>
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Stack>
                  </Card>
                );
              })}
            </Stack>
          )}
          <datalist id="pos-alt-groups">
            {altNames.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {slots.length === 0 ? (
            <Alert severity="info">
              {withPart(t('Henüz menü bölümü yok. {sayfa} sayfasından Ana yemek, Yan ürün, İçecek gibi bölümler kurun.', { sayfa: PART }), (
                <Link component={RouterLink} to={`${POS_PATHS.options}?sekme=bolumler`}>
                  {t('Seçenekler › Menü bölümleri')}
                </Link>
              ))}
            </Alert>
          ) : (
            <Autocomplete
              key={picker}
              size="small"
              options={candidates}
              getOptionLabel={(s) => s.name}
              onChange={(_, s) => {
                if (!s) return;
                onChange([...value, { slotId: s.id, alternativeGroup: null }]);
                setPicker((n) => n + 1);
              }}
              renderOption={(props, s) => {
                const { key, ...rest } = props as typeof props & { key: string };
                return (
                  <li key={key} {...rest}>
                    <Box>
                      <Typography variant="body2">{s.name}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {summary(s)}
                      </Typography>
                    </Box>
                  </li>
                );
              }}
              noOptionsText={t('Eklenecek bölüm kalmadı')}
              renderInput={(params) => <TextField {...params} label={t('Bölüm ekle')} placeholder={t('Bölüm ara')} />}
              sx={{ maxWidth: 420 }}
            />
          )}
          <Button size="small" startIcon={<AddIcon />} onClick={() => setNewSlot(true)} disabled={!menuQ.data} sx={{ mt: 1, minHeight: 44 }}>
            {t('Yeni bölüm')}
          </Button>
        </>
      )}
    </Box>
  );
}
