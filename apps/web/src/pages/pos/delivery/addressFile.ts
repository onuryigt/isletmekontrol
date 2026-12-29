import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import { t } from '../../../i18n';
import { readSheetFile } from '../../../lib/sheet';
import { UserError } from '../../../lib/userError';
import type { Client } from './types';

/** Sunucu dosyanın başlıklarını istek diline çevirir (api `exportAddresses`); ilk altı sütun tanınır. */
export const ADDRESS_HEADERS: Record<string, string> = {
  tr: 'Ad|Tip|Telefon|Adres|Not|Konum',
  en: 'Name|Type|Phone|Address|Note|Location',
  de: 'Name|Typ|Telefon|Adresse|Notiz|Standort',
  fr: 'Nom|Type|Téléphone|Adresse|Note|Emplacement',
  es: 'Nombre|Tipo|Teléfono|Dirección|Nota|Ubicación',
  ru: 'Имя|Тип|Телефон|Адрес|Заметка|Местоположение',
  ar: 'الاسم|النوع|الهاتف|العنوان|ملاحظة|الموقع',
};
/** Sunucu bir istekte en çok 500 satır alır ve işlemi 5 saniyeyle sınırlar. */
const CHUNK = 200;
/** Telefon başka adla kayıtlıysa: KEEP kayıtlı adı korur, UPDATE yeni adı yazar. */
export type NameChoice = 'KEEP' | 'UPDATE';

/** Adres dosyasını okuyup parçalarla gönderir; gönderilen satır sayısını döndürür. */
export async function importAddressFile(api: Client, file: File, onNameConflict?: NameChoice): Promise<number> {
  const [header, ...data] = await readSheetFile(file);
  if (!header || !Object.values(ADDRESS_HEADERS).includes(header.slice(0, 6).join('|'))) throw new UserError(t('İndirilen adres şablonunu kullanın.'));
  if (!data.length) throw new UserError(t('Dosyada satır yok.'));
  const rows = data.map((row) => {
    const [name, kind, phone, address, note, location, label, contact] = Array.from({ length: 8 }, (_, i) => String(row[i] ?? ''));
    return { name, kind, phone, address: address || undefined, note, location, ...(header.length >= 8 ? { label, contact } : {}), ...(onNameConflict ? { onNameConflict } : {}) };
  });
  for (let sent = 0; sent < rows.length; sent += CHUNK) {
    try {
      await api.post('/import', { rows: rows.slice(sent, sent + CHUNK) });
    } catch (e) {
      const details = e instanceof ApiError && e.code === 'CUSTOMER_NAME_DIFFERENT' ? (e.details as { conflicts?: { row: number }[] } | undefined) : undefined;
      // Satır numarası parçaya göredir; dosyadaki satıra (başlık dahil) çevrilir. Seçimden sonra aynı dosya baştan yüklenebilir.
      if (details?.conflicts) throw new ApiError((e as ApiError).status, (e as ApiError).message, (e as ApiError).code, { ...details, conflicts: details.conflicts.map((c) => ({ ...c, row: c.row + sent + 1 })) });
      if (!sent) throw e;
      throw new UserError(t('İlk {kayitli} satır kaydedildi, kalan {kalan} satır tamamlanmadı. {neden} Aynı dosyayı yeniden yükleyebilirsiniz; kayıtlı adresler ikinci kez eklenmez.',
        { kayitli: sent, kalan: rows.length - sent, neden: errorText(e) }));
    }
  }
  return rows.length;
}
