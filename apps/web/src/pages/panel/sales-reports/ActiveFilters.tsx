/** Etkin süzgeçlerin çipleri; rapor sayfasında ve rapor aboneliğinde aynı adlarla görünür. */
import { Button, Chip, Stack } from '@mui/material';

import { currentLocale, t as translate, tx } from '../../../i18n';
import { SALE_MARKS } from '../../../lib/saleSearch';
import { productKeys, type ReportOptions } from '../../../lib/salesReports';

/** `preset`: tarihler hazır bir dönemden geldiyse adı; "Bu hafta" pazartesi "Bugün" ile karışmaz. */
export type Setter = (patch: Record<string, string | undefined>, preset?: string) => void;

/** Etkin süzgeç çipleri: her süzgeç tek tıkla kalkar; "Tümünü temizle" dönemi ve görünümü korur. */
const CHIP_LABELS: Record<string, string> = {
  businessId: tx('İşletme'), branchId: tx('Şube'), staff: tx('Garson'), staffs: tx('Personel'), category: tx('Kategori'), categories: tx('Kategoriler'), device: tx('Cihaz'), devices: tx('Cihazlar'),
  channel: tx('Kanal'), table: tx('Masa'), method: tx('Ödeme tipi'), methods: tx('Ödeme yöntemleri'), integrations: tx('Entegrasyonlar'), payState: tx('Ödeme durumu'),
  orderType: tx('Satış türü'), groupId: tx('Rapor grubu'), products: tx('Ürünler'), product: tx('Ürün'), optionGroups: tx('Seçim grupları'), minQty: tx('En az adet'), q: tx('Ara'),
  line: tx('Kalem türü'), state: tx('Fiş durumu'), platform: tx('Platform'), segment: tx('Kanal'), excludeStaff: tx('Çalışan satışları hariç'), deleted: tx('Silindi'),
  treated: tx('İkram'), discounted: tx('İndirim'), waste: tx('Atık'), unposted: tx('Masaya eklenmedi'), approved: tx('Onaylandı'), unknownKitchen: tx('Gönderim bilgisi yok'),
  discountLabel: tx('İndirim'), usage: tx('Dönem kullanımı'), cost: tx('Maliyet ve kâr'), regions: tx('Bölge'), formats: tx('Şube formatı'), excludeBranches: tx('Rapordan çıkarılan'), amountMin: tx('Tutar'), amountMax: tx('Üst tutar'),
  ...Object.fromEntries(SALE_MARKS.map((m) => [m.key, m.label])),
};
export const amountText = (kurus: string) => (Number(kurus) / 100).toLocaleString(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Görünüm seçimi olan, süzgeç çipi çıkmayan alanlar. */
const KEEP_ON_CLEAR = ['from', 'to', 'groupBy', 'dim', 'bucket', 'measure', 'limit', 'offset', 'weekly', 'days', 'day', 'day2', 'from2', 'to2', 'until', 'bos', 'sort'];
const MULTI = ['regions', 'formats', 'excludeBranches', 'staffs', 'devices', 'categories', 'products', 'methods', 'integrations', 'optionGroups'];

export function ActiveFilters({ params, set, options, branches, businesses }: { businesses?: { id: string; name: string }[]; params: URLSearchParams; set: Setter; options?: ReportOptions; branches?: { id: string; name: string }[] }) {
  const active = [...params.keys()].filter((k, i, all) => all.indexOf(k) === i && CHIP_LABELS[k] && !KEEP_ON_CLEAR.includes(k) && params.get(k) && !(k === 'amountMax' && params.get('amountMin')));
  if (!active.length) return null;
  const show = (k: string) => {
    const value = params.get(k) ?? '';
    if (MULTI.includes(k)) {
      const list = productKeys(value);
      const names = k === 'regions' ? options?.regions : k === 'formats' ? options?.formats : k === 'excludeBranches' ? options?.branches : undefined;
      if (names) return list.map((x) => names.find((o) => o.value === x)?.label ?? x).join(', ');
      if (k === 'staffs') return list.map((x) => options?.staff.find((o) => o.value === x)?.label ?? x).join(', ');
      return list.length > 2 ? translate('{length} seçili', { length: list.length }) : list.join(', ');
    }
    if (k === 'amountMin') return [...new Set([value, params.get('amountMax') || value])].map(amountText).join(' – ');
    if (k === 'amountMax') return amountText(value);
    if (k === 'staff') return options?.staff.find((o) => o.value === value)?.label ?? value;
    if (k === 'businessId') return businesses?.find((b) => b.id === value)?.name ?? translate('Seçili işletme');
    if (k === 'branchId') return branches?.find((b) => b.id === value)?.name ?? translate('Seçili şube');
    if (k === 'groupId') return options?.groups.find((g) => g.id === value)?.name ?? value;
    if (value === 'yes') return translate('Evet');
    if (value === 'no') return translate('Hayır');
    return value;
  };
  return (
    <Stack direction="row" spacing={0.75} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mt: 1.25 }} role="group" aria-label={translate('Etkin süzgeçler')}>
      {active.map((k) => (
        <Chip key={k} size="small" color="primary" variant="outlined" label={`${translate(CHIP_LABELS[k])}: ${show(k)}`} onDelete={() => set({ [k]: undefined, ...(k === 'discountLabel' ? { discountGroup: undefined } : {}), ...(k === 'amountMin' ? { amountMax: undefined } : {}) })} />
      ))}
      {active.length > 0 && (
        <Button size="small" onClick={() => set(Object.fromEntries([...active, 'discountGroup', 'amountMax'].map((k) => [k, undefined])))}>
          {translate('Tümünü temizle')}
        </Button>
      )}
    </Stack>
  );
}
