/**
 * Promosyon düzenleyicisi (POS-4, POS-4b): Uygulama biçimi (otomatik, elle,
 * kupon), Kapsam, Koşul, Etki (kampanya koşulları kural kurucusu dahil),
 * Zaman (gün başına saat programı ve satış yoğunluk haritası), Öncelik ve
 * kaydetmeden önce örnek sepet simülatörü. Gövde her kayıtta tam gönderilir
 * (PUT tam nesne ister). Tarih ve saatler işletmenin saat diliminde.
 */
import AddIcon from '@mui/icons-material/Add';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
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
  DialogTitle,
  FormControlLabel,
  FormGroup,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, type KeyboardEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import type { SalesBreakdown } from '../../../api/types';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import type { MenuAdmin } from '../../../lib/pos';
import { type OrderType, ORDER_TYPE_TEXT, ORDER_TYPES } from '../../../lib/posOps';
import {
  APPLY_MODE_HINT,
  APPLY_MODE_LABEL,
  type ApplyMode,
  type CouponKind,
  COND_EFFECT_LABEL,
  type CondDraft,
  type CondEffect,
  type DayDraft,
  EFFECT_LABEL,
  EMPTY_APP,
  emptyCondition,
  maskDate,
  maskTime,
  type PromoKind,
  PROMO_KINDS,
  type PromoAppDraft,
  type PromoDraft,
  type PromoEffect,
  promoBody,
  type PromoScope,
  POS_PROMOS_INVALIDATE,
  SCOPE_LABEL,
  type SideDraft,
  type SimulateResult,
  trDate,
  WEEKDAYS,
  ymdOf,
  zonedIso,
  zonedOf,
} from '../../../lib/posPromos';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { PromotionCalendar } from './PromotionCalendar';
import { salesQuery } from '../salesFilters';
import { useNarrow } from './common';
import { AppImageField } from '../loyalty/AppMedia';
import { MemberPicker } from '../loyalty/MemberPicker';
import { useCustomerTypes } from './customers/CustomerTypesDialog';
import { t as translate, tx, currentLocale } from '../../../i18n';

type Opt = { id: string; name: string; group?: string };

function MultiPicker({ label, options, value, onChange, helperText, disabled }: { label: string; options: Opt[]; value: string[]; onChange(ids: string[]): void; helperText?: string; disabled?: boolean }) {
  const chosen = options.filter((o) => value.includes(o.id));
  return (
    <Autocomplete
      multiple
      size="small"
      options={options}
      value={chosen}
      disabled={disabled}
      groupBy={options.some((o) => o.group) ? (o) => o.group ?? '' : undefined}
      getOptionLabel={(o) => o.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      disableCloseOnSelect
      filterSelectedOptions
      onChange={(_, v) => onChange(v.map((o) => o.id))}
      noOptionsText={translate('Eşleşen yok')}
      renderInput={(params) => <TextField {...params} label={label} helperText={helperText} slotProps={{ htmlInput: { ...params.inputProps, 'aria-label': label } }} />}
    />
  );
}

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  const ds = useDs();
  const id = useId();
  return (
    <Box component="section" aria-labelledby={id} sx={{ border: `1px solid ${ds.line}`, borderRadius: 3, p: 2 }}>
      <Typography id={id} component="h3" sx={{ fontWeight: 700, fontSize: 15 }}>
        {title}
      </Typography>
      {hint && <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.25, mb: 1.5 }}>{hint}</Typography>}
      <Stack spacing={2} sx={{ mt: hint ? 0 : 1.5 }}>
        {children}
      </Stack>
    </Box>
  );
}

/** Gün alanı: GG.AA.YYYY (tarayıcının yerel biçiminden bağımsız). */
export function DateField({ label, value, onChange, helperText, width = 150 }: { label: string; value: string; onChange(v: string): void; helperText?: string; width?: number | string }) {
  const bad = !!value && value.length === 10 && !ymdOf(value);
  return (
    <TextField
      label={label}
      value={value}
      placeholder={translate('GG.AA.YYYY')}
      onChange={(e) => onChange(maskDate(e.target.value))}
      error={bad}
      helperText={bad ? translate('Geçersiz gün') : helperText}
      slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 10 }, inputLabel: { shrink: true } }}
      sx={{ width }}
    />
  );
}

/** Saat alanı: SS:DD (24 saat). */
function TimeField({ label, value, onChange, helperText, width = 120, size, ariaLabel }: { label?: string; value: string; onChange(v: string): void; helperText?: string; width?: number | string; size?: 'small'; ariaLabel?: string }) {
  const bad = value.length === 5 && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  return (
    <TextField
      label={label}
      size={size}
      value={value}
      placeholder={translate('SS:DD')}
      onChange={(e) => onChange(maskTime(e.target.value))}
      error={bad}
      helperText={bad ? translate('Geçersiz saat') : helperText}
      slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5, ...(ariaLabel ? { 'aria-label': ariaLabel } : {}) }, inputLabel: { shrink: true } }}
      sx={{ width }}
    />
  );
}

/** Müşterinin uygulamada gördüğü hâl. Kasadaki kural bundan etkilenmez. */
function AppLook({ value, onChange, businessId, canUpload, listed, onBusy }: { value: PromoAppDraft; onChange(v: PromoAppDraft): void; businessId: string; canUpload: boolean; listed: boolean; onBusy(b: boolean): void }) {
  const set = (patch: Partial<PromoAppDraft>) => onChange({ ...value, ...patch });
  const shown = listed && !value.hidden;
  return (
    <Section title={translate('Müşteri uygulaması')} hint={translate('Kampanyanın uygulamada nasıl görüneceği. Kasadaki indirimi değiştirmez.')}>
      {!listed && <Alert severity="info">{translate('Müşteri türüne ya da kişiye özel kampanya uygulamada herkese gösterilmez.')}</Alert>}
      <FormControlLabel control={<Switch checked={shown} disabled={!listed} onChange={(e) => set({ hidden: !e.target.checked })} />} label={translate('Uygulamada göster')} />
      {value.hidden && listed && <Typography variant="body2" color="text.secondary">{translate('Uygulamada listelenmez; kasada uygulanmaya devam eder.')}</Typography>}
      <TextField multiline minRows={2} label={translate('Müşteriye açıklama')} value={value.text} onChange={(e) => set({ text: e.target.value })}
        helperText={translate('Koşulları da buraya yazın. Yukarıdaki personel notu müşteriye gösterilmez.')} slotProps={{ htmlInput: { maxLength: 500 } }} />
      {shown && (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
            <TextField label={translate('Sabit sıra')} value={value.pin} onChange={(e) => set({ pin: e.target.value.replace(/\D/g, '').slice(0, 2) })}
              helperText={translate('1 en üstte. Boş: sabit değil.')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: { xs: '100%', sm: 220 } }} />
            <FormControlLabel control={<Switch checked={value.featured} onChange={(e) => set({ featured: e.target.checked })} />} label={translate('Öne çıkar')} />
          </Stack>
          {canUpload && <AppImageField label={translate('Kampanya görseli')} value={value.imageUrl} onChange={(imageUrl) => set({ imageUrl })} upload businessId={businessId} onBusy={onBusy} />}
        </>
      )}
    </Section>
  );
}

export function PromotionDialog({
  menu,
  businessId,
  timezone,
  promotionId,
  initial,
  title,
  personal,
  inApp,
  canUpload,
  onClose,
}: {
  menu: MenuAdmin;
  businessId: string;
  timezone: string;
  /** Düzenlenen promosyon; yoksa yeni. */
  promotionId: string | null;
  initial: PromoDraft;
  title: string;
  /** Sunucu kişiye özel kampanyayı biliyor ve kullanıcı üye listesini açabiliyor. */
  personal?: boolean;
  /** Sunucu uygulama görünümünü biliyor ve işletmede sadakat açık. */
  inApp?: boolean;
  /** Uygulama görseli yükleme yetkisi. */
  canUpload?: boolean;
  onClose(): void;
}) {
  const ds = useDs();
  const narrow = useNarrow();
  const [d, setD] = useState<PromoDraft>(initial);
  const [tried, setTried] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [uploading, setUploading] = useState(false);
  const save = useAccountMutation(
    (api, body: object) => (promotionId ? api.put(`/pos/ops/promotions/${promotionId}`, body) : api.post('/pos/ops/promotions', { businessId, ...body })),
    POS_PROMOS_INVALIDATE,
  );
  const set = (patch: Partial<PromoDraft>) => setD((x) => ({ ...x, ...patch }));
  const result = promoBody(d, timezone);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);

  const categories = useMemo<Opt[]>(() => menu.categories.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name })), [menu]);
  const items = useMemo<Opt[]>(() => {
    const cat = new Map(menu.categories.map((c) => [c.id, c.name]));
    return menu.items
      .filter((i) => !i.archived)
      .map((i) => ({ id: i.id, name: i.name, group: i.menuCategoryId ? (cat.get(i.menuCategoryId) ?? translate('Kategorisiz')) : translate('Kategorisiz') }))
      .sort((a, b) => a.group.localeCompare(b.group, 'tr') || a.name.localeCompare(b.name, 'tr'));
  }, [menu]);
  const branches = menu.branches.map((b) => ({ id: b.id, name: b.name }));
  // Liste okunamazsa (eski sunucu, işletme yetkisi yok) alan çıkmaz, kayıtlı seçim değişmez.
  const customerTypes = useCustomerTypes(businessId).data?.types ?? [];
  const conditional = d.effectType === 'CONDITIONS';
  const ticketOnlyEffects = d.effectType === 'FIXED_PRICE' || d.effectType === 'BUY_X_PAY_Y' || d.effectType === 'FREE_ITEM' || conditional;
  const crossesMidnight = !!d.dailyStart && !!d.dailyEnd && d.dailyEnd < d.dailyStart;

  const close = () => (dirty && !save.isPending ? setConfirmClose(true) : onClose());
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!result.body) return;
    save.mutate(result.body, { onSuccess: onClose });
  };

  return (
    <Dialog open onClose={close} maxWidth="md" fullWidth fullScreen={narrow} scroll="paper" aria-labelledby="pos-promo-title">
      <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
        <DialogTitle id="pos-promo-title">{title}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select label={translate('Promosyon türü')} value={d.kind} onChange={e => set({ kind: e.target.value as PromoKind })} sx={{ width: { xs: '100%', sm: 170 }, flexShrink: 0 }}>
                {Object.entries(PROMO_KINDS).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
              </TextField>
              <TextField autoFocus label={translate('Ad')} required value={d.name} onChange={(e) => set({ name: e.target.value })} helperText={translate('Satış ekranında kalemin yanında ve fişte görünür.')} slotProps={{ htmlInput: { maxLength: 80 } }} sx={{ flex: 1 }} />
              <TextField label={translate('Açıklama')} value={d.description} onChange={(e) => set({ description: e.target.value })} helperText={translate('İsteğe bağlı; personel için not.')} slotProps={{ htmlInput: { maxLength: 300 } }} sx={{ flex: 1.4 }} />
            </Stack>

            <Section title={translate('Uygulama biçimi')} hint={translate(APPLY_MODE_HINT[d.applyMode])}>
              <ToggleButtonGroup
                exclusive
                value={d.applyMode}
                onChange={(_, v: ApplyMode | null) => v && set({ applyMode: v })}
                aria-label={translate('Uygulama biçimi')}
                sx={{ flexWrap: 'wrap' }}
              >
                {(Object.keys(APPLY_MODE_LABEL) as ApplyMode[]).map((m) => (
                  <ToggleButton key={m} value={m} sx={{ minHeight: 44, px: 2 }}>
                    {translate(APPLY_MODE_LABEL[m])}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                {d.applyMode === 'COUPON' && (
                  <TextField
                    select
                    label={translate('Kupon türü')}
                    value={d.couponKind}
                    onChange={(e) => set({ couponKind: e.target.value as CouponKind })}
                    helperText={d.couponKind === 'SINGLE' ? translate('Kaydettikten sonra listede "Kodlar" ile üretilir.') : undefined}
                    sx={{ width: { xs: '100%', sm: 260 } }}
                  >
                    <MenuItem value="SHARED">{translate('Herkese aynı kod')}</MenuItem>
                    <MenuItem value="SINGLE">{translate('Tek kullanımlık kodlar')}</MenuItem>
                  </TextField>
                )}
                {d.applyMode === 'COUPON' && d.couponKind === 'SHARED' && (
                  <TextField
                    label={translate('Kupon kodu')}
                    value={d.couponCode}
                    onChange={(e) => set({ couponCode: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32) })}
                    helperText={translate('3–32 karakter: harf, rakam, - ve _. Büyük harfle saklanır.')}
                    slotProps={{ htmlInput: { maxLength: 32, autoCapitalize: 'characters' } }}
                    sx={{ width: { xs: '100%', sm: 260 } }}
                  />
                )}
                <TextField
                  label={translate('Kullanım sınırı')}
                  value={d.usageLimit}
                  onChange={(e) => set({ usageLimit: e.target.value.replace(/\D/g, '').slice(0, 7) })}
                  helperText={translate('Toplam kaç adisyonda uygulanabilir. Boş: sınırsız.')}
                  slotProps={{ htmlInput: { inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">{translate('adisyon')}</InputAdornment> } }}
                  sx={{ width: { xs: '100%', sm: 240 } }}
                />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }} flexWrap="wrap" useFlexGap>
                <TextField
                  select
                  label={translate('Müşteri başına')}
                  value={d.customerLimitMode}
                  onChange={(e) => set({ customerLimitMode: e.target.value as PromoDraft['customerLimitMode'] })}
                  helperText={d.customerLimitMode ? translate('Müşterisi belli olmayan adisyonda uygulanmaz.') : undefined}
                  slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                  sx={{ width: { xs: '100%', sm: 260 } }}
                >
                  <MenuItem value="">{translate('Sınır yok')}</MenuItem>
                  <MenuItem value="ONCE">{translate('Tek sefer')}</MenuItem>
                  <MenuItem value="DAYS">{translate('Belirli günde belirli kez')}</MenuItem>
                </TextField>
                {d.customerLimitMode === 'DAYS' && ([['customerLimitDays', tx('Kaç günde'), tx('gün')], ['customerLimit', tx('Kaç kez'), tx('kez')]] as const).map(([key, label, unit]) => (
                  <TextField
                    key={key}
                    label={translate(label)}
                    value={d[key]}
                    onChange={(e) => set({ [key]: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                    slotProps={{ htmlInput: { inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">{translate(unit)}</InputAdornment> } }}
                    sx={{ width: { xs: '100%', sm: 150 } }}
                  />
                ))}
              </Stack>
            </Section>

            <Section
              title={translate('Kapsam')}
              hint={
                conditional
                  ? translate('Kampanya koşullarında ürünler her koşulun içinde seçilir. Şube ve sipariş türü boşsa hepsinde geçerlidir.')
                  : translate('İndirimin uygulanacağı ürünler. Kategori ya da ürün seçmezseniz bütün ürünlere uygulanır. Şube ve sipariş türü boşsa hepsinde geçerlidir.')
              }
            >
              {!conditional && (
                <>
                  <MultiPicker label={translate('Kategoriler')} options={categories} value={d.categoryIds} onChange={(v) => set({ categoryIds: v })} />
                  <MultiPicker label={translate('Ürünler')} options={items} value={d.itemIds} onChange={(v) => set({ itemIds: v })} />
                </>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                {branches.length > 1 && (
                  <Box sx={{ flex: 1 }}>
                    <MultiPicker label={translate('Şubeler')} options={branches} value={d.branchIds} onChange={(v) => set({ branchIds: v })} helperText={translate('Boş: bütün şubeler')} />
                  </Box>
                )}
                <FormGroup row aria-label={translate('Sipariş türleri')} sx={{ flex: 1 }}>
                  {ORDER_TYPES.map((o) => (
                    <FormControlLabel
                      key={o}
                      control={<Checkbox checked={d.orderTypes.includes(o)} onChange={(e) => set({ orderTypes: ORDER_TYPES.filter((x) => (x === o ? e.target.checked : d.orderTypes.includes(x))) })} />}
                      label={translate(ORDER_TYPE_TEXT[o])}
                    />
                  ))}
                </FormGroup>
              </Stack>
              {d.orderTypes.length === 0 && <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{translate('Sipariş türü seçilmedi: masada, gel-al ve paket serviste geçerli.')}</Typography>}
            </Section>

            <Section
              title={translate('Koşul')}
              hint={
                conditional
                  ? translate('Kampanya koşulları "Etki" bölümünde. Burada yalnız sepet tutarı ve müşteri şartı.')
                  : translate('Promosyonun geçerli olması için adisyonda bulunması gerekenler. Tetikleyen ürün ("birincil ürün"): ör. burger alana içecek %50 — burger tetikleyen, içecek kapsamdaki üründür.')
              }
            >
              {!conditional && (
                <>
                  <MultiPicker label={translate('Tetikleyen kategoriler')} options={categories} value={d.triggerCategoryIds} onChange={(v) => set({ triggerCategoryIds: v })} />
                  <MultiPicker label={translate('Tetikleyen ürünler')} options={items} value={d.triggerItemIds} onChange={(v) => set({ triggerItemIds: v })} />
                </>
              )}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
                {!conditional && (
                  <TextField
                    label={translate('Tetikleyenden en az')}
                    value={d.triggerQty}
                    disabled={!d.triggerItemIds.length && !d.triggerCategoryIds.length}
                    onChange={(e) => set({ triggerQty: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                    slotProps={{ htmlInput: { inputMode: 'numeric' }, input: { endAdornment: <InputAdornment position="end">{translate('adet')}</InputAdornment> } }}
                    sx={{ width: { xs: '100%', sm: 200 } }}
                  />
                )}
                <TextField
                  label={translate('En az sepet tutarı')}
                  value={d.minSubtotal}
                  onChange={(e) => set({ minSubtotal: e.target.value })}
                  helperText={translate('Boş: tutar şartı yok')}
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }}
                  sx={{ width: { xs: '100%', sm: 200 } }}
                />
              </Stack>
              <FormControlLabel control={<Switch checked={d.requireCustomer} onChange={(e) => set({ requireCustomer: e.target.checked })} />} label={translate('Yalnız müşteri (sadakat) tanımlı adisyonda')} />
              {customerTypes.length > 0 && (
                <MultiPicker label={translate('Müşteri türleri')} options={customerTypes} value={d.customerTypeIds ?? []} onChange={(v) => set({ customerTypeIds: v })} helperText={d.customerTypeIds?.length ? translate('Yalnız bu türdeki müşterinin adisyonunda uygulanır; müşteri uygulamasında gösterilmez.') : translate('Boş: tür koşulu yok')} />
              )}
              {personal ? (
                <MemberPicker businessId={businessId} label={translate('Kişiye özel üyeler')} value={d.members ?? []} max={200} onChange={(members) => set({ members })}
                  helperText={d.members?.length ? translate('Yalnız bu üyelerde uygulanır. Kampanya adına kişi adı yazmayın: ad fişte ve internet yokken kasada görünür.') : translate('Boş: herkese açık')} />
              ) : !!d.members?.length && <Typography variant="body2" color="text.secondary">{translate('Yalnız seçili üyelerde uygulanır: {adlar}', { adlar: d.members.map((m) => m.name).join(', ') })}</Typography>}
            </Section>

            <Section title={translate('Etki')} hint={(d.applyMode === 'AUTO' ? translate('Otomatik uygulanır; yönetici onayı istemez. Elle indirim ya da ikram yapılmış kaleme promosyon uygulanmaz.') : translate('Seçilince uygulanır; yönetici onayı istemez. Elle indirim ya da ikram yapılmış kaleme promosyon uygulanmaz.'))}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }} flexWrap="wrap" useFlexGap>
                <TextField
                  select
                  label={translate('Etki')}
                  value={d.effectType}
                  onChange={(e) => {
                    const t = e.target.value as PromoEffect;
                    set({
                      effectType: t,
                      effectValue: '',
                      scope: t === 'FIXED_PRICE' || t === 'BUY_X_PAY_Y' || t === 'CONDITIONS' || t === 'FREE_ITEM' ? 'LINE' : d.scope,
                      conditions: t === 'CONDITIONS' && !d.conditions.length ? [emptyCondition(1)] : d.conditions,
                    });
                  }}
                  sx={{ minWidth: 220 }}
                >
                  {(Object.keys(EFFECT_LABEL) as PromoEffect[]).map((k) => (
                    <MenuItem key={k} value={k} disabled={k === 'FREE_ITEM' && d.applyMode !== 'COUPON'}>
                      {translate(EFFECT_LABEL[k])}
                    </MenuItem>
                  ))}
                </TextField>
                {d.effectType === 'BUY_X_PAY_Y' ? (
                  <>
                    <TextField label={translate('Al (X)')} value={d.buyQty} onChange={(e) => set({ buyQty: e.target.value.replace(/\D/g, '').slice(0, 2) })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 140 }} />
                    <TextField label={translate('Öde (Y)')} value={d.payQty} onChange={(e) => set({ payQty: e.target.value.replace(/\D/g, '').slice(0, 2) })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: 140 }} />
                  </>
                ) : conditional || d.effectType === 'FREE_ITEM' ? null : (
                  <TextField
                    label={d.effectType === 'PERCENT' ? translate('Oran') : d.effectType === 'FIXED_PRICE' ? translate('Birim fiyat') : d.scope === 'TICKET' ? translate('Adisyondan indirim') : translate('Adet başı indirim')}
                    value={d.effectValue}
                    onChange={(e) => set({ effectValue: e.target.value })}
                    slotProps={{
                      htmlInput: { inputMode: 'decimal', maxLength: 12 },
                      input: d.effectType === 'PERCENT' ? { startAdornment: <InputAdornment position="start">%</InputAdornment> } : { endAdornment: <InputAdornment position="end">₺</InputAdornment> },
                    }}
                    sx={{ width: { xs: '100%', sm: 200 } }}
                  />
                )}
                {!conditional && d.effectType !== 'FREE_ITEM' && (
                  <TextField
                    select
                    label={translate('Uygulandığı yer')}
                    value={d.scope}
                    onChange={(e) => set({ scope: e.target.value as PromoScope })}
                    sx={{ minWidth: 220 }}
                    helperText={ticketOnlyEffects ? translate('Sabit fiyat ve X al Y öde yalnız kalemlere uygulanır.') : undefined}
                  >
                    {(Object.keys(SCOPE_LABEL) as PromoScope[]).map((k) => (
                      <MenuItem key={k} value={k} disabled={k === 'TICKET' && ticketOnlyEffects}>
                        {translate(SCOPE_LABEL[k])}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              </Stack>
              {conditional ? (
                <ConditionsEditor conditions={d.conditions} onChange={(c) => set({ conditions: c })} categories={categories} items={items} />
              ) : (
                <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
                  {d.effectType === 'BUY_X_PAY_Y'
                    ? translate('Kapsamdaki adetler fiyatına göre sıralanır; her X adette en ucuz (X − Y) adet bedava olur.')
                    : d.effectType === 'FREE_ITEM'
                      ? translate('Kapsamda seçtiğiniz ürünlerden adisyondaki en ucuz bir adet ücretsiz olur. Puan istemez.')
                    : d.effectType === 'FIXED_PRICE'
                      ? translate('Kapsamdaki ürünlerin birim fiyatı bu tutara iner (fiyatı zaten düşükse değişmez).')
                      : d.scope === 'TICKET'
                        ? translate('Kapsamdaki kalemlerin toplamından düşülür; kalem promosyonu almış kalemler hesaba katılmaz.')
                        : translate('Kapsamdaki her kaleme ayrı uygulanır.')}
                </Typography>
              )}
            </Section>

            <Section title={translate('Zaman')} hint={translate('Kalem promosyonu her kalemin sipariş saatine, adisyon promosyonu o anki saate göre değerlendirilir. Tarih ve saatler işletmenin saat diliminde ({timezone}).', { timezone })}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }} flexWrap="wrap" useFlexGap>
                <DateField label={translate('Başlangıç günü')} value={d.startDate} onChange={(v) => set({ startDate: v })} helperText={translate('Boş: hemen')} />
                <TimeField label={translate('Başlangıç saati')} value={d.startTime} onChange={(v) => set({ startTime: v })} helperText={translate('Boş: gün başı')} />
                <PromotionCalendar label={translate('Başlangıç')} timezone={timezone} date={d.startDate} time={d.startTime}
                  onChange={(startDate, startTime) => set({ startDate, startTime })} />
                <DateField label={translate('Bitiş günü')} value={d.endDate} onChange={(v) => set({ endDate: v })} helperText={translate('Boş: süresiz')} />
                <TimeField label={translate('Bitiş saati')} value={d.endTime} onChange={(v) => set({ endTime: v })} helperText={translate('Boş: gün sonu')} />
                <PromotionCalendar label={translate('Bitiş')} timezone={timezone} date={d.endDate} time={d.endTime} start={d.startDate}
                  onChange={(endDate, endTime) => set({ endDate, endTime })} />
              </Stack>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={d.scheduleMode}
                onChange={(_, v: 'simple' | 'days' | null) => v && set({ scheduleMode: v, days: v === 'days' && d.scheduleMode === 'simple' ? simpleToDays(d) : d.days })}
                aria-label={translate('Program türü')}
              >
                <ToggleButton value="simple" sx={{ minHeight: 44 }}>
                  {translate('Her gün aynı saat')}
                </ToggleButton>
                <ToggleButton value="days" sx={{ minHeight: 44 }}>
                  {translate('Gün başına saat')}
                </ToggleButton>
              </ToggleButtonGroup>
              {d.scheduleMode === 'simple' ? (
                <>
                  <Box>
                    <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }} id="pos-promo-days">
                      {translate('Günler')}
                    </Typography>
                    <ToggleButtonGroup size="small" value={d.weekdays} onChange={(_, v: number[]) => set({ weekdays: [...v].sort((a, b) => a - b) })} aria-labelledby="pos-promo-days" sx={{ flexWrap: 'wrap' }}>
                      {WEEKDAYS.map((w) => (
                        <ToggleButton key={w.n} value={w.n} aria-label={w.long} sx={{ minWidth: 48, minHeight: 44 }}>
                          {w.short}
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                    <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.5 }}>{d.weekdays.length === 0 ? translate('Gün seçilmedi: her gün geçerli.') : translate('{n} gün seçili.', { n: d.weekdays.length })}</Typography>
                  </Box>
                  <Stack direction="row" spacing={2} alignItems="flex-start" flexWrap="wrap" useFlexGap>
                    <TimeField label={translate('Saat başlangıcı')} value={d.dailyStart} onChange={(v) => set({ dailyStart: v })} width={150} />
                    <TimeField label={translate('Saat bitişi')} value={d.dailyEnd} onChange={(v) => set({ dailyEnd: v })} width={150} />
                    {(d.dailyStart || d.dailyEnd) && (
                      <Button onClick={() => set({ dailyStart: '', dailyEnd: '' })} sx={{ minHeight: 44, mt: 0.5 }}>
                        {translate('Saati kaldır')}
                      </Button>
                    )}
                  </Stack>
                  <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
                    {crossesMidnight
                      ? translate('Gece yarısını aşıyor: {dailyStart}–{dailyEnd} aralığının gece yarısından sonraki kısmı bir önceki günün sayılır (ör. Cuma {dailyStart2}–{dailyEnd2}, Cumartesi sabahını da kapsar).', { dailyStart: d.dailyStart, dailyEnd: d.dailyEnd, dailyStart2: d.dailyStart, dailyEnd2: d.dailyEnd })
                      : translate('Boş: gün boyu. Bitiş saati dahil değildir.')}
                  </Typography>
                </>
              ) : (
                <DaySchedule days={d.days} onChange={(days) => set({ days })} />
              )}
              <HeatPicker businessId={businessId} branchId={d.branchIds.length === 1 ? d.branchIds[0] : undefined} onApply={(days) => set({ scheduleMode: 'days', days })} />
            </Section>

            <Section
              title={translate('Öncelik')}
              hint={translate('Promosyonlar yüksek öncelikten düşüğe değerlendirilir; listede sürükleyerek de sıralayabilirsiniz. Birleştirilemeyen promosyon, başka promosyon almış kaleme uygulanmaz; birleştirilemeyen bir promosyon almış kaleme de başka promosyon eklenmez.')}
            >
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} flexWrap="wrap" useFlexGap>
                <TextField label={translate('Öncelik')} value={d.priority} onChange={(e) => set({ priority: e.target.value.replace(/[^\d-]/g, '').slice(0, 5) })} helperText={translate('-1000 ile 1000 arası; büyük olan önce')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} sx={{ width: { xs: '100%', sm: 200 } }} />
                <FormControlLabel control={<Switch checked={d.stackable} onChange={(e) => set({ stackable: e.target.checked })} />} label={translate('Diğer promosyonlarla birleştirilebilir')} />
                <FormControlLabel control={<Switch checked={d.active} onChange={(e) => set({ active: e.target.checked })} />} label={translate('Etkin')} />
              </Stack>
            </Section>

            {inApp && <AppLook value={d.app ?? EMPTY_APP} onChange={(app) => set({ app })} businessId={businessId} canUpload={!!canUpload} listed={!d.customerTypeIds?.length && !d.members?.length} onBusy={setUploading} />}

            <Simulator menu={menu} businessId={businessId} timezone={timezone} draft={result} editingId={promotionId ?? null} customerTypes={customerTypes} members={d.members ?? []} />

            {tried && result.problem && (
              <Alert severity="error" role="alert">
                {result.problem}
              </Alert>
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} sx={{ minHeight: 44 }}>
            {translate('Vazgeç')}
          </Button>
          <Button type="submit" variant="contained" disabled={save.isPending || uploading} sx={{ minHeight: 44 }}>
            {promotionId ? translate('Kaydet') : translate('Promosyonu ekle')}
          </Button>
        </DialogActions>
      </form>
      <ConfirmDialog
        open={confirmClose}
        title={translate('Kaydedilmemiş değişiklikler')}
        text={translate('Promosyonda kaydedilmemiş değişiklikler var. Kapatırsanız kaybolur.')}
        confirmLabel={translate('Değişiklikleri at')}
        danger
        onClose={() => setConfirmClose(false)}
        onConfirm={onClose}
      />
    </Dialog>
  );
}

/** Basit programdan (günler + tek saat) gün başına programa geçiş. */
function simpleToDays(d: PromoDraft): DayDraft[] {
  return WEEKDAYS.map((w) => ({ on: !d.weekdays.length || d.weekdays.includes(w.n), start: d.dailyStart, end: d.dailyEnd }));
}

// ---- Kampanya koşulları (kural kurucu) ----

function ConditionsEditor({ conditions, onChange, categories, items }: { conditions: CondDraft[]; onChange(c: CondDraft[]): void; categories: Opt[]; items: Opt[] }) {
  const ds = useDs();
  const update = (i: number, patch: Partial<CondDraft>) => onChange(conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const side = (i: number, which: 'primary' | 'secondary', patch: Partial<SideDraft>) => update(i, { [which]: { ...conditions[i][which], ...patch } });
  return (
    <Stack spacing={1.5}>
      <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
        {translate('Her koşul tekrarlıdır: her n birincil adet, m ikincil adede indirim kazandırır; indirimi en ucuz ikincil adetler alır. Ör. "1 burger → 1 içecek %50": 2 burger + 2 içecekte iki içecek indirimli.')}
      </Typography>
      <Stack component="ol" spacing={1.5} aria-label={translate('Kampanya koşulları')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {conditions.map((c, i) => (
          <Card key={i} component="li" variant="outlined" aria-label={c.title || translate('Koşul {n}', { n: i + 1 })} sx={{ p: 1.5 }}>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1} alignItems="flex-start">
                <TextField size="small" label={translate('Koşul adı')} value={c.title} onChange={(e) => update(i, { title: e.target.value.slice(0, 80) })} sx={{ flex: 1 }} />
                <IconButton aria-label={translate('{kosul} koşulunu sil', { kosul: c.title || translate('Koşul {n}', { n: i + 1 }) })} onClick={() => onChange(conditions.filter((_, j) => j !== i))} sx={{ width: 44, height: 44 }}>
                  <DeleteOutlineIcon />
                </IconButton>
              </Stack>
              {(['primary', 'secondary'] as const).map((w) => (
                <Stack key={w} direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
                  <TextField
                    size="small"
                    label={w === 'primary' ? translate('Birincil adet') : translate('İkincil adet')}
                    value={c[w].qty}
                    onChange={(e) => side(i, w, { qty: e.target.value.replace(/\D/g, '').slice(0, 2) })}
                    slotProps={{ htmlInput: { inputMode: 'numeric' } }}
                    sx={{ width: { xs: '100%', md: 140 }, flexShrink: 0 }}
                  />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <MultiPicker label={w === 'primary' ? translate('Birincil kategoriler') : translate('İkincil kategoriler')} options={categories} value={c[w].categoryIds} onChange={(v) => side(i, w, { categoryIds: v })} />
                  </Box>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <MultiPicker label={w === 'primary' ? translate('Birincil ürünler') : translate('İkincil ürünler')} options={items} value={c[w].itemIds} onChange={(v) => side(i, w, { itemIds: v })} />
                  </Box>
                </Stack>
              ))}
              <Stack direction="row" spacing={1.5} alignItems="flex-start" flexWrap="wrap" useFlexGap>
                <TextField select size="small" label={translate('İkincile etki')} value={c.effectType} onChange={(e) => update(i, { effectType: e.target.value as CondEffect, effectValue: '' })} sx={{ minWidth: 180 }}>
                  {(Object.keys(COND_EFFECT_LABEL) as CondEffect[]).map((k) => (
                    <MenuItem key={k} value={k}>
                      {translate(COND_EFFECT_LABEL[k])}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  size="small"
                  label={c.effectType === 'PERCENT' ? translate('Oran') : c.effectType === 'AMOUNT' ? translate('Adet başı indirim') : translate('Birim fiyat')}
                  value={c.effectValue}
                  onChange={(e) => update(i, { effectValue: e.target.value })}
                  slotProps={{
                    htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': translate('{kosul}: değer', { kosul: c.title || translate('Koşul {n}', { n: i + 1 }) }) },
                    input: c.effectType === 'PERCENT' ? { startAdornment: <InputAdornment position="start">%</InputAdornment> } : { endAdornment: <InputAdornment position="end">₺</InputAdornment> },
                  }}
                  sx={{ width: 180 }}
                />
              </Stack>
            </Stack>
          </Card>
        ))}
      </Stack>
      <Box>
        <Button startIcon={<AddIcon />} variant="outlined" disabled={conditions.length >= 20} onClick={() => onChange([...conditions, emptyCondition(conditions.length + 1)])} sx={{ minHeight: 44 }}>
          {translate('Koşul ekle')}
        </Button>
      </Box>
    </Stack>
  );
}

// ---- Gün başına saat programı ----

function DaySchedule({ days, onChange }: { days: DayDraft[]; onChange(d: DayDraft[]): void }) {
  const ds = useDs();
  const setDay = (i: number, patch: Partial<DayDraft>) => onChange(days.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const sameForAll = () => {
    const src = days.find((d) => d.on && (d.start || d.end)) ?? days.find((d) => d.on) ?? days[0];
    onChange(days.map(() => ({ on: true, start: src.start, end: src.end })));
  };
  return (
    <Stack spacing={1}>
      <Stack component="ul" spacing={0.5} aria-label={translate('Haftalık program')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {WEEKDAYS.map((w, i) => {
          const d = days[i];
          return (
            <Stack key={w.n} component="li" direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap aria-label={w.long} sx={{ minHeight: 48 }}>
              <FormControlLabel control={<Switch checked={d.on} onChange={(e) => setDay(i, { on: e.target.checked })} />} label={w.long} sx={{ width: 150, mr: 0 }} />
              <TimeField size="small" ariaLabel={translate('{long} başlangıç', { long: w.long })} value={d.start} onChange={(v) => setDay(i, { start: v })} width={100} />
              <Typography aria-hidden sx={{ color: ds.ink3 }}>
                –
              </Typography>
              <TimeField size="small" ariaLabel={translate('{long} bitiş', { long: w.long })} value={d.end} onChange={(v) => setDay(i, { end: v })} width={100} />
              <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{!d.on ? translate('Geçerli değil') : !d.start && !d.end ? translate('Tüm gün') : d.start && d.end && d.end < d.start ? translate('Gece yarısını aşıyor') : ''}</Typography>
            </Stack>
          );
        })}
      </Stack>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
        <Button variant="outlined" onClick={sameForAll} sx={{ minHeight: 44 }}>
          {translate('Her gün aynı')}
        </Button>
        <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{translate('İlk dolu günün saatini bütün günlere uygular. Saat boşsa o gün tüm gün geçerlidir; bitiş saati dahil değildir.')}</Typography>
      </Stack>
    </Stack>
  );
}

// ---- Satış yoğunluk haritası ----

const hh = (h: number) => String(h).padStart(2, '0');
const DAY_MS = 86_400_000;
const ymd = (d: Date) => `${d.getFullYear()}-${hh(d.getMonth() + 1)}-${hh(d.getDate())}`;

/**
 * Haftanın günü × saat yoğunluğu (satış raporlarındaki `/sales/breakdown`,
 * son 8 hafta). Hücre seçip "Programa aktar" ile happy hour saatleri
 * doldurulur: her gün seçilen ilk saatten son saatin sonuna kadar.
 */
function HeatPicker({ businessId, branchId, onApply }: { businessId: string; branchId?: string; onApply(days: DayDraft[]): void }) {
  const ds = useDs();
  const { api, accountId } = useSession();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const cells = useRef(new Map<string, HTMLButtonElement>());
  const range = useMemo(() => {
    const today = new Date();
    return { from: ymd(new Date(today.getTime() - 55 * DAY_MS)), to: ymd(today) };
  }, []);
  const path = `/sales/breakdown?${salesQuery({ from: range.from, to: range.to, businessId, branchId: branchId ?? '', compare: '' })}`;
  const q = useQuery({ queryKey: ['sales-breakdown', accountId, path], queryFn: () => api.get<SalesBreakdown>(path), enabled: open && !!accountId });

  const data = q.data;
  const heat = data?.heatmap ?? [];
  const active = heat.filter((c) => c.receipts > 0 || c.net !== 0).map((c) => c.hour);
  let lo = active.length ? Math.min(...active) : 0;
  let hi = active.length ? Math.max(...active) : 23;
  while (hi - lo < 7) {
    if (hi < 23) hi += 1;
    else lo -= 1;
  }
  const hours = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const byKey = new Map(heat.map((c) => [`${c.weekday}-${c.hour}`, c]));
  const max = Math.max(0, ...heat.map((c) => c.avgNet));
  const toggle = (k: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const move = (k: string, dw: number, dh: number) => {
    const [w, h] = k.split('-').map(Number);
    const nw = Math.min(7, Math.max(1, w + dw));
    const nh = Math.min(hours[hours.length - 1], Math.max(hours[0], h + dh));
    const nk = `${nw}-${nh}`;
    setFocus(nk);
    cells.current.get(nk)?.focus();
  };
  const onKey = (k: string) => (e: KeyboardEvent) => {
    const map: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (map[e.key]) {
      e.preventDefault();
      move(k, ...map[e.key]);
    }
  };
  const apply = () => {
    const days: DayDraft[] = WEEKDAYS.map((w) => {
      const hs = [...sel].filter((k) => k.startsWith(`${w.n}-`)).map((k) => Number(k.split('-')[1]));
      if (!hs.length) return { on: false, start: '', end: '' };
      const a = Math.min(...hs);
      const b = Math.max(...hs) + 1;
      return { on: true, start: `${hh(a)}:00`, end: `${hh(b % 24)}:00` };
    });
    onApply(days);
    setSel(new Set());
  };
  const forbidden = q.error instanceof ApiError && q.error.status === 403;
  const first = `1-${hours[0]}`;

  if (!open) {
    return (
      <Box>
        <Button variant="outlined" onClick={() => setOpen(true)} sx={{ minHeight: 44 }}>
          {translate('Satış yoğunluğundan saat seç')}
        </Button>
      </Box>
    );
  }
  return (
    <Box component="section" aria-label={translate('Satış yoğunluk haritası')} sx={{ border: `1px dashed ${ds.line2}`, borderRadius: 2, p: 1.5 }}>
      <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{translate('Satış yoğunluğu (son 8 hafta)')}</Typography>
      <Typography sx={{ fontSize: 12.5, color: ds.ink3, mb: 1 }}>
        {translate('Gün başına ortalama ciro; koyu hücreler en yoğun saatler. Happy hour için genelde sakin saatler seçilir. Hücrelere dokunarak (ya da oklar ve Boşluk ile) seçin, sonra "Programa aktar".')}
      </Typography>
      {forbidden ? (
        <Alert severity="info">{translate('Satış yoğunluğunu görmek için "Satışları görme" yetkisi gerekir.')}</Alert>
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      ) : !data ? (
        <Loading label={translate('Satış yoğunluğu yükleniyor')} rows={2} />
      ) : heat.length === 0 || !active.length ? (
        <Alert severity="info">{translate('Son 8 haftada satış kaydı yok; harita boş. Saatleri elle girebilirsiniz.')}</Alert>
      ) : (
        <>
          <Box sx={{ overflowX: 'auto' }}>
            <Box role="grid" aria-label={translate('Gün ve saate göre ortalama ciro')} sx={{ display: 'grid', gridTemplateColumns: `44px repeat(${hours.length}, minmax(32px, 1fr))`, gap: '3px', minWidth: 44 + hours.length * 35 }}>
              <Box role="row" sx={{ display: 'contents' }}>
                <Box role="columnheader" />
                {hours.map((h) => (
                  <Typography key={h} role="columnheader" variant="caption" sx={{ color: ds.ink3, textAlign: 'center' }}>
                    {hh(h)}
                  </Typography>
                ))}
              </Box>
              {WEEKDAYS.map((w) => (
                <Box key={w.n} role="row" sx={{ display: 'contents' }}>
                  <Typography role="rowheader" variant="caption" sx={{ color: ds.ink3, alignSelf: 'center' }}>
                    {w.short}
                  </Typography>
                  {hours.map((h) => {
                    const k = `${w.n}-${h}`;
                    const c = byKey.get(k);
                    const ratio = c && max > 0 ? Math.max(0, c.avgNet) / max : 0;
                    const on = sel.has(k);
                    return (
                      <Box role="gridcell" key={k} sx={{ display: 'flex' }}>
                        <Box
                          component="button"
                          type="button"
                          ref={(el: HTMLButtonElement | null) => {
                            if (el) cells.current.set(k, el);
                            else cells.current.delete(k);
                          }}
                          tabIndex={(focus ?? first) === k ? 0 : -1}
                          aria-pressed={on}
                          aria-label={`${w.long} ${hh(h)}:00–${hh((h + 1) % 24)}:00, ${c ? translate('ortalama {tutar}', { tutar: fmtMoney(c.avgNet) }) : translate('satış yok')}`}
                          onClick={() => {
                            setFocus(k);
                            toggle(k);
                          }}
                          onKeyDown={onKey(k)}
                          sx={{
                            flex: 1,
                            height: 36,
                            border: on ? `2px solid ${ds.ink}` : '1px solid transparent',
                            borderRadius: '4px',
                            cursor: 'pointer',
                            p: 0,
                            bgcolor: ratio > 0 ? alpha(ds.series1, 0.12 + 0.88 * ratio) : ds.surface2,
                            color: ds.ink,
                            fontSize: 12,
                            '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 1 },
                          }}
                        >
                          {on ? '✓' : ''}
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              ))}
            </Box>
          </Box>
          <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap alignItems="center">
            <Button variant="contained" disabled={!sel.size} onClick={apply} sx={{ minHeight: 44 }}>
              {translate('Programa aktar ({n} saat)', { n: sel.size })}
            </Button>
            <Button disabled={!sel.size} onClick={() => setSel(new Set())} sx={{ minHeight: 44 }}>
              {translate('Seçimi temizle')}
            </Button>
            <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{translate('Her gün için seçilen ilk saatten son saatin sonuna kadar program kurulur; seçilmeyen günler kapanır.')}</Typography>
          </Stack>
        </>
      )}
      <Box sx={{ mt: 1 }}>
        <Button size="small" onClick={() => setOpen(false)}>
          {translate('Haritayı kapat')}
        </Button>
      </Box>
    </Box>
  );
}

// ---- Örnek sepet simülatörü ----

type SimLine = { itemId: string; qty: string };

function Simulator({ menu, businessId, timezone, draft, editingId, customerTypes, members }: { customerTypes: Opt[]; members: Opt[]; menu: MenuAdmin; businessId: string; timezone: string; draft: ReturnType<typeof promoBody>; editingId: string | null }) {
  const ds = useDs();
  const { api } = useSession();
  const now = useMemo(() => zonedOf(new Date().toISOString(), timezone), [timezone]);
  const [lines, setLines] = useState<SimLine[]>([{ itemId: '', qty: '1' }]);
  const [date, setDate] = useState(trDate(now.date));
  const [time, setTime] = useState(now.time);
  const [orderType, setOrderType] = useState<OrderType>('DINE_IN');
  const [branchId, setBranchId] = useState(menu.branches.length === 1 ? menu.branches[0].id : '');
  const [hasCustomer, setHasCustomer] = useState(false);
  const [customerTypeId, setCustomerTypeId] = useState('');
  const [picked, setMemberId] = useState('');
  const memberId = members.some((m) => m.id === picked) ? picked : '';
  const [coupons, setCoupons] = useState('');
  // Düzenlerken kayıtlı hali sunucuda dışlanır (excludePromotionIds): taslak, diğer promosyonlarla birlikte bir kez değerlendirilir.
  const [includeExisting, setIncludeExisting] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const items = useMemo(() => menu.items.filter((i) => !i.archived).sort((a, b) => a.name.localeCompare(b.name, 'tr')), [menu]);
  const run = useMutation({ mutationFn: (body: object) => api.post<SimulateResult>('/pos/ops/promotions/simulate', body) });

  // Taslak veya sepet değiştiğinde önceki tutar yeni hesap gibi görünmesin.
  const key = JSON.stringify([draft.body, lines, date, time, orderType, branchId, hasCustomer, customerTypeId, memberId, coupons, includeExisting]);
  const [testedKey, setTestedKey] = useState('');
  const r = key === testedKey ? run.data : undefined;

  const go = () => {
    const filled = lines.filter((l) => l.itemId);
    if (!filled.length) return setProblem(translate('Sepete en az bir ürün ekleyin.'));
    const qtyOf = (t: string) => Number(t.replace(',', '.'));
    if (filled.some((l) => !(qtyOf(l.qty) > 0 && qtyOf(l.qty) <= 9999))) return setProblem(translate('Adetleri 0\'dan büyük girin.'));
    if (filled.some((l) => !/^\d+(?:[.,]\d{1,3})?$/.test(l.qty))) return setProblem(translate('Adette en çok üç ondalık basamak kullanın.'));
    const day = ymdOf(date);
    if (!day || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return setProblem(translate('Sepet zamanını GG.AA.YYYY ve SS:DD olarak girin.'));
    if (!draft.body) return setProblem(translate('Taslakta sorun var: {sorun}', { sorun: draft.problem }));
    setProblem(null);
    setTestedKey(key);
    run.mutate({
      businessId,
      ...(branchId ? { branchId } : {}),
      at: zonedIso(day, time, timezone),
      orderType,
      hasCustomer,
      ...(hasCustomer && customerTypeId ? { customerTypeId } : {}),
      ...(hasCustomer && memberId ? { memberId } : {}),
      promotion: draft.body,
      includeExisting,
      ...(editingId ? { excludePromotionIds: [editingId] } : {}),
      couponCodes: coupons
        .split(/[\s,]+/)
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 10),
      lines: filled.map((l) => ({ itemId: l.itemId, quantity: qtyOf(l.qty) })),
    });
  };

  return (
    <Section title={translate('Örnek sepetle dene')} hint={translate('Kaydetmeden önce bu taslağı örnek bir sepette deneyin: gerçek fiyatlama ve promosyon motoruyla kalem kalem indirim ve her promosyonun neden uygulandığı ya da uygulanmadığı. Hiçbir şey kaydedilmez.')}>
      <Stack component="ul" spacing={1} aria-label={translate('Örnek sepet')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {lines.map((l, i) => (
          <Stack key={i} component="li" direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
            <Autocomplete
              size="small"
              options={items}
              value={items.find((x) => x.id === l.itemId) ?? null}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              onChange={(_, v) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, itemId: v?.id ?? '' } : x)))}
              noOptionsText={translate('Eşleşen yok')}
              renderInput={(params) => <TextField {...params} label={translate('Ürün {n}', { n: i + 1 })} />}
              sx={{ flex: { xs: '1 1 100%', sm: 1 }, minWidth: 0 }}
            />
            <TextField
              size="small"
              label={translate('Adet')}
              value={l.qty}
              onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: e.target.value.replace(/[^\d,.]/g, '').slice(0, 7) } : x)))}
              slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': translate('Ürün {n} adedi', { n: i + 1 }) } }}
              sx={{ width: 90 }}
            />
            <IconButton aria-label={translate('Ürün {n} satırını sil', { n: i + 1 })} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} sx={{ width: 44, height: 44 }}>
              <DeleteOutlineIcon />
            </IconButton>
          </Stack>
        ))}
      </Stack>
      <Box>
        <Button startIcon={<AddIcon />} onClick={() => setLines((ls) => [...ls, { itemId: '', qty: '1' }])} disabled={lines.length >= 100} sx={{ minHeight: 44 }}>
          {translate('Ürün ekle')}
        </Button>
      </Box>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap alignItems="flex-start">
        <DateField label={translate('Sepet günü')} value={date} onChange={setDate} />
        <TimeField label={translate('Sepet saati')} value={time} onChange={setTime} />
        <TextField select label={translate('Sipariş türü')} value={orderType} onChange={(e) => setOrderType(e.target.value as OrderType)} sx={{ minWidth: 160 }}>
          {ORDER_TYPES.map((o) => (
            <MenuItem key={o} value={o}>
              {translate(ORDER_TYPE_TEXT[o])}
            </MenuItem>
          ))}
        </TextField>
        {menu.branches.length > 1 && (
          <TextField select label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 180 }} helperText={branchId ? undefined : translate('Şube kısıtı denetlenmez')}>
            <MenuItem value="">{translate('Şube seçilmedi')}</MenuItem>
            {menu.branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField label={translate('Kupon kodları')} value={coupons} onChange={(e) => setCoupons(e.target.value.toUpperCase())} helperText={translate('Virgülle ayırın (isteğe bağlı)')} sx={{ minWidth: 200 }} />
      </Stack>
      <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap>
        <FormControlLabel control={<Switch checked={hasCustomer} onChange={(e) => setHasCustomer(e.target.checked)} />} label={translate('Müşteri tanımlı')} />
        {hasCustomer && customerTypes.length > 0 && (
          <TextField select size="small" label={translate('Müşteri türü')} value={customerTypeId} onChange={(e) => setCustomerTypeId(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Türü yok')}</MenuItem>
            {customerTypes.map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
          </TextField>
        )}
        {hasCustomer && members.length > 0 && (
          <TextField select size="small" label={translate('Denenen üye')} value={memberId} onChange={(e) => setMemberId(e.target.value)} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }} sx={{ minWidth: 180 }}>
            <MenuItem value="">{translate('Başka bir müşteri')}</MenuItem>
            {members.map((x) => <MenuItem key={x.id} value={x.id}>{x.name}</MenuItem>)}
          </TextField>
        )}
        <FormControlLabel control={<Switch checked={includeExisting} onChange={(e) => setIncludeExisting(e.target.checked)} />} label={translate('Kayıtlı diğer promosyonlar da değerlendirilsin')} />
      </Stack>
      <Box>
        <Button variant="contained" color="secondary" onClick={go} disabled={run.isPending} sx={{ minHeight: 44 }}>
          {run.isPending ? translate('Hesaplanıyor…') : translate('Sepeti dene')}
        </Button>
      </Box>
      {problem && (
        <Alert severity="warning" role="alert">
          {problem}
        </Alert>
      )}
      <ErrorAlert error={run.error} />
      {r && !run.isPending && (
        <Box aria-live="polite" component="section" aria-label={translate('Simülasyon sonucu')}>
          <Box component="ul" aria-label={translate('Sepet kalemleri')} sx={{ listStyle: 'none', p: 0, m: 0, border: `1px solid ${ds.line}`, borderRadius: 2 }}>
            {r.lines.map((l) => (
              <Box component="li" key={l.index} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, px: 1.5, py: 1, borderBottom: `1px solid ${ds.line}`, alignItems: 'baseline' }}>
                <Box sx={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography sx={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {l.quantity.toLocaleString(currentLocale())} × {l.name}
                  </Typography>
                  {l.promotionName && <Typography sx={{ fontSize: 12.5, color: ds.good }}>{l.promotionName}</Typography>}
                </Box>
                <Typography sx={{ fontSize: 13, color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(l.gross)}</Typography>
                {l.promo > 0 && <Typography sx={{ fontSize: 13, color: ds.good, fontVariantNumeric: 'tabular-nums' }}>−{fmtMoney(l.promo)}</Typography>}
                <Typography sx={{ fontSize: 14, fontWeight: 600, fontVariantNumeric: 'tabular-nums', minWidth: 80, textAlign: 'right' }}>{fmtMoney(l.net)}</Typography>
              </Box>
            ))}
            <Box component="li" sx={{ px: 1.5, py: 1, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, fontSize: 13.5 }}>
              <span>{translate('Ara toplam')}</span>
              <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                {fmtMoney(r.totals.subtotal)}
              </Box>
              <span>{translate('Promosyon indirimi')}</span>
              <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', color: ds.good }}>
                −{fmtMoney(r.totals.promoTotal)}
              </Box>
              <Box component="span" sx={{ fontWeight: 700 }}>
                {translate('Toplam')}
              </Box>
              <Box component="span" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                {fmtMoney(r.totals.total)}
              </Box>
            </Box>
          </Box>
          <Typography component="h4" sx={{ fontWeight: 700, fontSize: 14, mt: 1.5, mb: 0.5 }}>
            {translate('Neden uygulandı / uygulanmadı')}
          </Typography>
          <Stack component="ul" spacing={0.5} aria-label={translate('Promosyon açıklamaları')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {r.promotions.length === 0 && (
              <Typography component="li" sx={{ fontSize: 13.5, color: ds.ink3 }}>
                {translate('Değerlendirilen promosyon yok.')}
              </Typography>
            )}
            {r.promotions.map((n, i) => (
              <Stack key={`${n.promotionId ?? 'draft'}-${i}`} component="li" direction="row" spacing={1} alignItems="flex-start">
                {n.applied ? <CheckCircleIcon fontSize="small" sx={{ color: ds.good, mt: '2px' }} aria-label={translate('Uygulandı')} /> : <RemoveCircleOutlineIcon fontSize="small" sx={{ color: ds.ink3, mt: '2px' }} aria-label={translate('Uygulanmadı')} />}
                <Typography sx={{ fontSize: 13.5, overflowWrap: 'anywhere', minWidth: 0 }}>
                  <Box component="span" sx={{ fontWeight: 600 }}>
                    {n.name}
                    {n.draft ? ' ' + translate('(bu taslak)') : ''}
                  </Box>
                  {n.applied && n.amount ? ` · −${fmtMoney(n.amount)}` : ''} — {n.text}
                </Typography>
              </Stack>
            ))}
          </Stack>
          {r.coupons.length > 0 && (
            <Stack component="ul" spacing={0.5} aria-label={translate('Kuponlar')} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
              {r.coupons.map((c) => (
                <Typography key={c.code} component="li" sx={{ fontSize: 13.5, color: c.valid ? ds.good : ds.crit }}>
                  {c.code}: {c.valid ? translate('geçerli ({ad})', { ad: c.name }) : c.message}
                </Typography>
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Section>
  );
}
