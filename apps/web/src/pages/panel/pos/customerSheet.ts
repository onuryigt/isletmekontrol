import { SheetError, type Table } from '../../../lib/sheet';

export const customerFields = {
  name: ['Ad soyad', 'Ad', 'Adı soyadı', 'Müşteri adı', 'Müşteri', 'İsim', 'Full name'],
  phone: ['Telefon', 'Cep telefonu', 'GSM', 'Telefon numarası', 'Telefon no', 'Müşteri telefonu'],
  kind: ['Tip', 'Müşteri tipi', 'Müşteri türü'],
  address: ['Adres', 'Açık adres', 'Teslimat adresi'],
  label: ['Adres adı', 'Adres başlığı'],
  contact: ['İrtibat telefonu', 'Adres telefonu'],
  note: ['Adres notu', 'Not', 'Adres tarifi'],
  location: ['Konum', 'Koordinat'],
};
export type Field = keyof typeof customerFields;
export const fields = Object.keys(customerFields) as Field[];
export type Mapping = Record<Field, number>;
export const batchSize = 500;

const normalize = (cell: string) => cell.trim().toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/[^a-z0-9]/g, '');

export function customerSheet([header, ...data]: Table) {
  if (!header || !data.length) throw new SheetError('İlk satırda sütun başlıkları ve altında en az bir müşteri olmalı.');
  if (header.length > 200) throw new SheetError('Lütfen yalnız müşteri ve adres sütunlarını içeren bir dosya seçin.');
  const headers = header.map(h => String(h ?? '').trim());
  const mapping = {} as Mapping;
  for (const field of fields) {
    const names = [field, ...customerFields[field]].map(normalize);
    const matches = headers.flatMap((h, i) => names.includes(normalize(h)) ? [i] : []);
    mapping[field] = matches.length === 1 ? matches[0] : -1;
  }
  return { data, headers, mapping };
}

export function mappingError(mapping: Mapping) {
  if (mapping.name < 0 || mapping.phone < 0) return 'Ad soyad ve telefon sütunlarını seçin.';
  const columns = Object.values(mapping).filter(i => i >= 0);
  if (new Set(columns).size !== columns.length) return 'Bir sütunu yalnızca bir alana bağlayabilirsiniz.';
  if (mapping.address < 0 && [mapping.note, mapping.location, mapping.contact, mapping.label].some(i => i >= 0)) {
    return 'Adres ayrıntılarını aktarmak için adres sütununu seçin veya bu ayrıntıları atlayın.';
  }
}

// No raw columns, filenames or customer details in persistent storage or the query cache.
export function customerRows(data: Table, mapping: Mapping, offset: number) {
  return data.slice(offset, offset + batchSize).map(row => {
    const result: Partial<Record<Field, string>> = {};
    for (const key of fields) {
      const value = String(row[mapping[key]] ?? '').trim();
      if (value || key === 'name' || key === 'phone') result[key] = value;
    }
    return result;
  });
}
