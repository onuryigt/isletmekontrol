import { SheetError, type Table } from '../../../lib/sheet';
import { t, tx } from '../../../i18n';

// Dosya başlığı eşleme sözcükleri: yüklenen Türkçe dosyanın sütunlarıyla karşılaştırılır, çevrilmez.
export const customerFields = {
  name: ['Ad soyad', 'Ad', 'Adı soyadı', 'Müşteri adı', 'Müşteri', 'İsim', 'Full name'], // i18n-ignore eşleme sözcükleri
  phone: ['Telefon', 'Cep telefonu', 'GSM', 'Telefon numarası', 'Telefon no', 'Müşteri telefonu'], // i18n-ignore eşleme sözcükleri
  kind: ['Tip', 'Müşteri tipi', 'Müşteri türü'], // i18n-ignore eşleme sözcükleri
  address: ['Adres', 'Açık adres', 'Teslimat adresi'], // i18n-ignore eşleme sözcükleri
  label: ['Adres adı', 'Adres başlığı'], // i18n-ignore eşleme sözcükleri
  contact: ['İrtibat telefonu', 'Adres telefonu'], // i18n-ignore eşleme sözcükleri
  note: ['Adres notu', 'Not', 'Adres tarifi'], // i18n-ignore eşleme sözcükleri
  location: ['Konum', 'Koordinat'],
};
/** Ekranda görünen alan adları (eşleme listesinin ilk sözcüğü). */
export const fieldLabel: Record<keyof typeof customerFields, string> = {
  name: tx('Ad soyad'), phone: tx('Telefon'), kind: tx('Tip'), address: tx('Adres'),
  label: tx('Adres adı'), contact: tx('İrtibat telefonu'), note: tx('Adres notu'), location: tx('Konum'),
};
export type Field = keyof typeof customerFields;
export const fields = Object.keys(customerFields) as Field[];
export type Mapping = Record<Field, number>;
export const batchSize = 500;

const normalize = (cell: string) => cell.trim().toLowerCase().replace(/ı/g, 'i').normalize('NFD').replace(/[^a-z0-9]/g, '');

export function customerSheet([header, ...data]: Table, source?: number[]) {
  if (!header || !data.length) throw new SheetError(t('İlk satırda sütun başlıkları ve altında en az bir müşteri olmalı.'));
  if (header.length > 200) throw new SheetError(t('Lütfen yalnız müşteri ve adres sütunlarını içeren bir dosya seçin.'));
  const headers = header.map(h => String(h ?? '').trim());
  const mapping = {} as Mapping;
  for (const field of fields) {
    const names = [field, ...customerFields[field]].map(normalize);
    const matches = headers.flatMap((h, i) => names.includes(normalize(h)) ? [i] : []);
    mapping[field] = matches.length === 1 ? matches[0] : -1;
  }
  const lines = source?.slice(1) ?? data.map((_, i) => i + 2);
  return { data, headers, mapping, lines };
}

export function mappingError(mapping: Mapping) {
  if (mapping.name < 0 || mapping.phone < 0) return t('Ad soyad ve telefon sütunlarını seçin.');
  const columns = Object.values(mapping).filter(i => i >= 0);
  if (new Set(columns).size !== columns.length) return t('Bir sütunu yalnızca bir alana bağlayabilirsiniz.');
  if (mapping.address < 0 && [mapping.note, mapping.location, mapping.contact, mapping.label].some(i => i >= 0)) {
    return t('Adres ayrıntılarını aktarmak için adres sütununu seçin veya bu ayrıntıları atlayın.');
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

// Match the legacy API's mobile normalization and DTO length limits. The server
// still checks stored customers and all matching rules before any commit.
function mobile(raw: string) {
  if (!/^[\d\s+()-]+$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, '').replace(/^00/, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = '90' + digits.slice(1);
  else if (digits.length === 10 && digits.startsWith('5')) digits = '90' + digits;
  return /^905\d{9}$/.test(digits) ? digits : null;
}
const limits: Record<Field, number> = { name: 80, phone: 24, kind: 35, address: 300, label: 60, contact: 24, note: 140, location: 120 };
const compare = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');

export function checkCustomerFile(sheet: ReturnType<typeof customerSheet>) {
  const people = new Map<string, { line: number; name: string; kind: string; addresses: Map<string, { line: number; value: string }> }>();
  const issues: { row: number; message: string }[] = [];
  let duplicates = 0;
  for (let offset = 0; offset < sheet.data.length; offset += batchSize) {
    for (const [i, row] of customerRows(sheet.data, sheet.mapping, offset).entries()) {
      const index = i + offset;
      const line = sheet.lines[index];
      const issue = (message: string) => issues.push({ row: index + 1, message });
      const invalid = fields.find(key => [...(row[key] ?? '')].length > limits[key]);
      const phone = mobile(row.phone ?? '');
      const contact = row.contact ? mobile(row.contact) : '';
      if (invalid) issue(t('{alan} en çok {sinir} karakter olabilir.', { alan: t(fieldLabel[invalid]), sinir: limits[invalid] }));
      else if (Object.values(row).some(s => s.includes('\0'))) issue(t('Desteklenmeyen karakter var.'));
      else if (!row.name) issue(t('Ad soyad eksik.'));
      else if (!phone) issue(t('Türkiye cep telefonu numarasını kontrol edin.'));
      else if (contact === null) issue(t('İrtibat için cep telefonu numarasını kontrol edin.'));
      else if (!row.address && (row.note || row.label || row.location || contact)) issue(t('Adres ayrıntıları için açık adres gerekli.'));
      else {
        const known = people.get(phone);
        const person = known ?? { line, name: compare(row.name), kind: compare(row.kind || 'Bireysel'), addresses: new Map() }; // i18n-ignore içe aktarılan dosyadaki tür değeriyle karşılaştırma
        if (known && (compare(row.name) !== known.name || (row.kind && compare(row.kind) !== known.kind))) {
          issue(t('Aynı telefon için ad veya müşteri tipi farklı. Satır {satir} ile karşılaştırın.', { satir: known.line }));
          continue;
        }
        people.set(phone, person);
        if (!row.address) {
          if (known) duplicates++;
          continue;
        }
        const key = compare(row.address);
        const value = JSON.stringify([row.label, row.note, row.location, contact]);
        const previous = person.addresses.get(key);
        if (!previous) person.addresses.set(key, { line, value });
        else if (previous.value === value) duplicates++;
        else issue(t('Aynı adresin ayrıntıları farklı. Satır {satir} ile karşılaştırın.', { satir: previous.line }));
      }
    }
    if (issues.length >= 50) break;
  }
  return { issues: issues.slice(0, 50), duplicates };
}
