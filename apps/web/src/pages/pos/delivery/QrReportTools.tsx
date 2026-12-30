import { Autocomplete, TextField } from '@mui/material';
import { t as translate } from '../../../i18n';
import type { QrReport } from './types';

const MAX_ITEMS = 100;
const TOP = 20;

/** Raporun tıklama sayılarını seçilen ürünlere daraltır; hiçbiri seçili değilken bütün ürünler sayılır. */
export function ProductFilter({ products, value, onChange }: { products: Map<string, string>; value: string[]; onChange: (ids: string[]) => void }) {
  return <Autocomplete multiple size="small" disableCloseOnSelect limitTags={2} sx={{ flex: '1 1 260px', maxWidth: 520 }}
    options={[...products.keys()]} value={value} onChange={(_, ids) => onChange(ids)}
    getOptionLabel={id => products.get(id) ?? id} getOptionKey={id => id}
    getOptionDisabled={id => value.length >= MAX_ITEMS && !value.includes(id)}
    noOptionsText={translate('Bu aralıkta ürün tıklaması yok.')}
    renderInput={params => <TextField {...params} label={translate('Ürün süzgeci')} placeholder={value.length ? undefined : translate('Bütün ürünler')} />} />;
}

/** Tek menü varken seçim gösterilmez. Ana menü `main` diye gönderilir. */
export function MenuFilter({ menus, value, onChange }: { menus: NonNullable<QrReport['menus']>; value: string; onChange: (id: string) => void }) {
  if (menus.length < 2 && !value) return null;
  return <label>{translate('Menü')} <select value={value} onChange={e => onChange(e.target.value)}>
    <option value="">{translate('Bütün menüler')}</option>
    {menus.map(m => <option key={m.id ?? 'main'} value={m.id ?? 'main'}>{m.id ? m.name : translate('Ana menü')}</option>)}
  </select></label>;
}

/** Sunucu ürünleri tıklamaya göre azalan sırada gönderir. */
export function TopProducts({ products }: { products: QrReport['products'] }) {
  const rows = products.filter(p => p.clicks).slice(0, TOP);
  if (!rows.length) return null;
  const title = translate('En çok tıklanan {n} ürün', { n: TOP });
  return <section className="card stack" aria-label={title}><h2>{title}</h2>
    <ol className="p7-top">{rows.map((p, i) => <li key={p.itemId ?? i}>
      <span className="row spread"><bdi>{p.name}</bdi><strong>{p.clicks}</strong></span>
      <progress value={p.clicks} max={rows[0].clicks} aria-hidden="true" />
    </li>)}</ol>
  </section>;
}
