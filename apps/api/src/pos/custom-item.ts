/**
 * Menüde olmayan ürün: kasiyer adını, fiyatını ve KDV'sini yazar. Katalog ürünü değildir; anahtarı menü
 * ürünleriyle çakışmaz, reçetesi aranmaz ve stoktan düşmez. Raporda yazılan adla görünür.
 */
import { normKey } from '../sales/parse';

const PREFIX = 'pos:custom:';
export const CUSTOM_CATEGORY = 'Menü dışı ürün';

export const customItemKey = (name: string) => `${PREFIX}${normKey(name)}`.slice(0, 200);
export const isCustomItem = (item: { productKey?: string | null }) => !!item.productKey?.startsWith(PREFIX);
export const CUSTOM_KEY_LIKE = `${PREFIX}%`;
