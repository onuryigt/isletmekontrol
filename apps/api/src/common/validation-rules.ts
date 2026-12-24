/**
 * class-validator her nesne için, sınıfın kurallarını bütün uçların kural
 * sınıflarını baştan tarayarak bulur. Binlerce satırlık dosyada (Excel ile
 * ürün, fiyat, satış) bu tarama sunucuyu saniyelerce kilitler: tek iş
 * parçacığı olduğundan kasanın isteği de bekler, işlem süresi dolarsa 503 alır.
 * Bir sınıfın kuralları yeni kural eklenene kadar değişmez; bir kez bulunur.
 */
import { getMetadataStorage } from 'class-validator';

type Storage = ReturnType<typeof getMetadataStorage>;
type Rules = ReturnType<Storage['getTargetValidationMetadatas']>;

const done = new WeakSet<Storage>();

/** Uygulama açılırken bir kez çağrılır; yinelenen çağrı bir şey yapmaz. */
export function rememberValidationRules() {
  const storage = getMetadataStorage();
  if (done.has(storage)) return;
  done.add(storage);
  let known = new WeakMap<Function, Map<string, Rules>>();
  const find = storage.getTargetValidationMetadatas.bind(storage);
  const add = storage.addValidationMetadata.bind(storage);
  storage.addValidationMetadata = (rule) => {
    known = new WeakMap();
    add(rule);
  };
  storage.getTargetValidationMetadatas = (target, schema, always, strictGroups, groups) => {
    // Grup kullanan denetim (uygulamada yok) saklanmaz.
    if (always || strictGroups || groups?.length) return find(target, schema, always, strictGroups, groups);
    // `schema`: iç içe nesnede üst sınıfın adı.
    let bySchema = known.get(target);
    if (!bySchema) known.set(target, (bySchema = new Map()));
    let rules = bySchema.get(schema);
    if (!rules) bySchema.set(schema, (rules = find(target, schema, always, strictGroups, groups)));
    return rules;
  };
}
