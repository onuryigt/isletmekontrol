/**
 * Hedef türleri (38. aşama): plan formunun hedef türü ve tarih aralığı
 * alanları, plan listesinin durum sekmeleri ve silinen planı geri alma.
 * Prim sayfası (BonusPage) bu parçaları kullanır.
 */
import { Box, Button, Card, CardContent, Chip, MenuItem, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';

import type { BonusPlan } from '../../../api/types';
import { ErrorAlert } from '../../../components/common';
import { BONUS_PAYMENT_LABEL, METRIC_LABEL, type PlanForm, SCOPE_METRICS, TARGET_KIND_LABEL, type TargetKind, targetKindOf, targetText } from '../../../lib/bonus';
import { fmtDate } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { t as translate, tx } from '../../../i18n';

export type PlanTab = 'active' | 'past' | 'deleted';
const TABS: { value: PlanTab; label: string }[] = [
  { value: 'active', label: tx('Aktif') },
  { value: 'past', label: tx('Geçmiş') },
  { value: 'deleted', label: tx('Silinen') },
];

export function PlanStateTabs({ value, onChange }: { value: PlanTab; onChange(v: PlanTab): void }) {
  return (
    <Tabs value={value} onChange={(_, v: PlanTab) => onChange(v)} sx={{ mb: 2 }} aria-label={translate('Plan durumu')}>
      {TABS.map((t) => (
        <Tab key={t.value} value={t.value} label={translate(t.label)} />
      ))}
    </Tabs>
  );
}

export const PLAN_TAB_EMPTY: Record<Exclude<PlanTab, 'active'>, { title: string; text: string }> = {
  past: {
    get title() { return translate('Geçmiş hedef yok'); },
    get text() { return translate('Tarih aralığı biten hedefler burada durur; sonuçlarına ve hakedişlerine buradan bakarsınız.'); },
  },
  deleted: {
    get title() { return translate('Silinen plan yok'); },
    get text() { return translate('Kaldırdığınız planlar burada durur ve geri alınabilir.'); },
  },
};

/** Silinen plan: açılmaz, geri alınır. Ödeme kayıtları yerinde durur. */
export function DeletedPlanCard({ plan, invalidate }: { plan: BonusPlan; invalidate: string[] }) {
  const restore = useAccountMutation((api, _: void) => api.post(`/bonus/plans/${plan.id}/restore`), invalidate);
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
          <Chip size="small" label={plan.kindLabel} variant="outlined" />
          <Chip size="small" label={plan.periodLabel} variant="outlined" />
        </Stack>
        <Typography variant="h6">{plan.name}</Typography>
        <Typography variant="body2" color="text.secondary">
          {plan.branchName ? `${plan.businessName} · ${plan.branchName}` : translate('{businessName} · bütün şubeler', { businessName: plan.businessName })}
          {plan.archivedAt ? ' · ' + translate('{fmtDate} tarihinde kaldırıldı', { fmtDate: fmtDate(plan.archivedAt.slice(0, 10)) }) : ''}
        </Typography>
        {plan.kind === 'TARGET' && (
          <Typography variant="body2" sx={{ mt: 1 }}>
            {targetText(plan)}
          </Typography>
        )}
        <ErrorAlert error={restore.error} />
        <Button size="small" variant="outlined" sx={{ mt: 1.5 }} disabled={restore.isPending} onClick={() => restore.mutate()}>
          {translate('Geri al|arşiv')}
        </Button>
      </CardContent>
    </Card>
  );
}

/** Tarih aralıklı hedefin aralığı: "1 Ara 2026 – 15 Oca 2027". */
export function planRangeText(p: Pick<BonusPlan, 'period' | 'startsOn' | 'endsOn'>): string | null {
  if (p.period !== 'CUSTOM' || !p.startsOn || !p.endsOn) return null;
  return `${fmtDate(p.startsOn)} – ${fmtDate(p.endsOn)}`;
}

/** Plan formunda tarih aralığı: dönem "Tarih aralığı" seçilince görünür. */
export function RangeFields({ f, set }: { f: PlanForm; set(patch: Partial<PlanForm>): void }) {
  if (f.period !== 'CUSTOM') return null;
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
      <TextField type="date" label={translate('Başlangıç günü')} value={f.startsOn ?? ''} onChange={(e) => set({ startsOn: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} required fullWidth />
      <TextField
        type="date"
        label={translate('Bitiş günü')}
        value={f.endsOn ?? ''}
        onChange={(e) => set({ endsOn: e.target.value })}
        slotProps={{ inputLabel: { shrink: true } }}
        helperText={translate('Bitiş günü dahildir. Hedef bitince Geçmiş sekmesine düşer ve hakediş ödenir.')}
        required
        fullWidth
      />
    </Stack>
  );
}

/** Plan formunda hedef türü, ölçü ve türe göre eşleşme alanı. */
export function TargetFields({ f, set }: { f: PlanForm; set(patch: Partial<PlanForm>): void }) {
  const kind = targetKindOf(f);
  const scope = kind === 'MEMBERS' || kind === 'SUBSCRIPTIONS' ? 'ALL' : kind;
  const metrics = kind === 'MEMBERS' ? (['LOYALTY_MEMBERS'] as const) : kind === 'SUBSCRIPTIONS' ? (['SUBSCRIPTIONS'] as const) : SCOPE_METRICS[scope];
  return (
    <>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField
          select
          label={translate('Hedef türü')}
          value={kind}
          onChange={(e) => {
            const next = e.target.value as TargetKind;
            // Üyelik hedefi: genel kapsam, yeni üye ölçütü, kaydedene yazılır.
            if (next === 'MEMBERS') return set({ targetScope: 'ALL', metric: 'LOYALTY_MEMBERS', attribution: 'SHIFT' });
            // Abonelik/üyelik satışı (P14): genel kapsam; ürün listesi abonelik ürünleridir.
            if (next === 'SUBSCRIPTIONS') return set({ targetScope: 'ALL', metric: 'SUBSCRIPTIONS' });
            const allowed = next === 'ALL' ? (['REVENUE', 'RECEIPTS'] as const) : SCOPE_METRICS[next];
            set({ targetScope: next, metric: (allowed as readonly string[]).includes(f.metric) ? f.metric : allowed[0] });
          }}
          fullWidth
        >
          {(Object.keys(TARGET_KIND_LABEL) as TargetKind[]).map((k) => (
            <MenuItem key={k} value={k}>
              {translate(TARGET_KIND_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          label={translate('Ölçülen')}
          value={f.metric}
          // Genel hedefte adet seçilirse hedef ürün hedefine döner.
          onChange={(e) => set({ metric: e.target.value as PlanForm['metric'], ...(scope === 'ALL' && e.target.value === 'QUANTITY' ? { targetScope: 'PRODUCT' as const } : {}) })}
          fullWidth
        >
          {metrics.map((k) => (
            <MenuItem key={k} value={k}>
              {translate(METRIC_LABEL[k])}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {scope === 'PRODUCT' && (
        <TextField
          label={translate('Sayılacak ürünler')}
          value={f.productMatch}
          onChange={(e) => set({ productMatch: e.target.value })}
          helperText={translate('Virgülle ayırın; kasadaki ürün adı ya da ürün kodu (ör. latte, mocha). İkram edilen ürün sayılmaz.')}
        />
      )}
      {scope === 'CATEGORY' && (
        <TextField
          label={translate('Sayılacak kategoriler')}
          value={f.categoryMatch ?? ''}
          onChange={(e) => set({ categoryMatch: e.target.value })}
          helperText={translate('Virgülle ayırın; kasadaki kategori adı ya da kendi kategoriniz (ör. İçecek, Tatlı).')}
        />
      )}
      {scope === 'PAYMENT' && (
        <TextField
          select
          label={translate('Sayılacak ödeme tipleri')}
          value={f.paymentMethods ?? []}
          onChange={(e) => set({ paymentMethods: (typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value) as string[] })}
          slotProps={{ select: { multiple: true, renderValue: (v) => (v as string[]).map((m) => (BONUS_PAYMENT_LABEL[m] ? translate(BONUS_PAYMENT_LABEL[m]) : m)).join(', ') } }}
          helperText={translate('Ciroda bu tiplerle ödenen tutar, fişte bu tiplerden ödemesi olan fiş sayılır.')}
        >
          {Object.entries(BONUS_PAYMENT_LABEL).map(([k, label]) => (
            <MenuItem key={k} value={k}>
              {label}
            </MenuItem>
          ))}
        </TextField>
      )}
      {kind === 'SUBSCRIPTIONS' && (
        <>
          <TextField
            label={translate('Abonelik ürünleri')}
            value={f.productMatch}
            onChange={(e) => set({ productMatch: e.target.value })}
            helperText={translate('Virgülle ayırın; kasada abonelik ya da ön ödemeli paket olarak satılan ürünün adı ya da kodu (ör. Aylık kahve aboneliği). Boş bırakırsanız yalnız yeni sadakat üyeleri sayılır.')}
          />
          <Typography variant="body2" color="text.secondary">
            {translate(
              'Sayılan: listedeki ürünlerin satış adedi (iade düşer, ikram sayılmaz) ve dönemde kaydedilen yeni sadakat üyeleri. Ürün satışı satana, üye kaydedene yazılır; takım hedefinde şubenin toplamı herkese sayılır.',
            )}
          </Typography>
        </>
      )}
      {kind === 'MEMBERS' && (
        <Typography variant="body2" color="text.secondary">
          {translate('Dönem içinde kişinin satış ekranında ya da panelde kaydettiği yeni sadakat üyeleri sayılır. Katılım bağlantısıyla kendi kaydolan üye kimseye yazılmaz; silinen (anonimleştirilen) üye sayımdan düşer. Üyenin şubesi tutulmadığından şube toplamı (takım hedefi) seçilemez.')}
        </Typography>
      )}
      {kind !== 'MEMBERS' && kind !== 'SUBSCRIPTIONS' && scope !== 'ALL' && (
        <Box>
          <Typography variant="body2" color="text.secondary">
            {scope === 'PAYMENT'
              ? translate('Ödeme tipi hedefi, kasa ödeme satırlarını gönderiyorsa hesaplanır.')
              : translate('Yalnızca eşleşen kalemler sayılır: ciroda kalem tutarı, adette miktar, fişte eşleşen kalemi olan fiş.')}
          </Typography>
        </Box>
      )}
    </>
  );
}
