/**
 * Dış asistan bağlantısının (MCP) yenilikleri: hangi araç ne zaman geldi.
 * Yeni yazma aracı eklenince buraya da yazılır; birim testi eksik aracı söyler.
 * Kişiye yalnız kendi yetkisiyle verebileceği araçlar gösterilir.
 */
import type { Access } from '../access/access';
import { usableWriteTools } from './write-tools';

export interface AssistantChange {
  /** Ekran metni bu anahtardan seçilir; ekran tanımadığı anahtarı göstermez. */
  key: string;
  /** Yayına giriş günü (İstanbul). */
  at: string;
  /** Gelen yazma araçları; yoksa yenilik araçla ilgili değildir. */
  tools?: string[];
}

export const ASSISTANT_CHANGES: readonly AssistantChange[] = [
  { key: 'RECIPE_FIXES', at: '2026-12-31', tools: ['recete_guncelle_oner', 'secenek_recetesi_oner'] },
  { key: 'FIX_WRITES', at: '2026-12-31', tools: ['satir_eslemesi_guncelle_oner', 'satir_eslemesi_kaldir_oner', 'stok_maliyeti_oner'] },
  { key: 'STOCK_WRITES', at: '2026-12-30', tools: ['stok_kategorisi_oner', 'recete_oner'] },
  { key: 'REPORT_CHOICE', at: '2026-12-30' },
  { key: 'MATCH_WRITES', at: '2026-12-24', tools: ['satir_eslemesi_oner', 'stok_kalemi_oner'] },
  { key: 'TOOL_PERMISSIONS', at: '2026-12-24' },
  { key: 'FIRST_WRITES', at: '2026-12-21', tools: ['fatura_taslagi_yaz', 'tahsilat_taslagi_yaz', 'cari_kart_oner', 'cari_kart_guncelleme_oner', 'vardiya_taslagi_yaz'] },
];

export function assistantChanges(access: Access) {
  const usable = usableWriteTools(access);
  return ASSISTANT_CHANGES.map((c) => ({
    key: c.key,
    at: c.at,
    tools: (c.tools ?? []).flatMap((name) => usable.filter((t) => t.name === name).map((t) => ({ name: t.name, title: t.title, needsApproval: t.needsApproval }))),
    about: !!c.tools,
  }))
    .filter((c) => !c.about || c.tools.length)
    .map(({ about: _about, ...c }) => c);
}
