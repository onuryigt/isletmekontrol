/**
 * Yapay zekâ sağlayıcısı için takılabilir arayüz (56. aşama).
 *
 * Uygulama belirli bir sağlayıcıya bağlı değildir. Asistanın hazır soruları
 * sağlayıcı olmadan, kurallarla yanıtlanır (kredi harcamaz). Serbest soru,
 * belge okuma, vardiya önerisinin "neden bu öneri" açıklaması ve fatura
 * okuma gibi işler bir sağlayıcı ister; sağlayıcı bu arayüzü uygulayan bir
 * sınıftır ve `aiProviderFromEnv` içine bağlanır
 * (bkz. docs/yapay-zeka-saglayici.md).
 *
 * `AI_DRIVER`:
 *  - `none` (varsayılan): sağlayıcı yok. Yalnızca kural tabanlı yanıtlar.
 *  - `fake`: test ve geliştirme. Hiçbir yere gitmeyen, her zaman aynı
 *    yanıtı veren sahte sağlayıcı. Üretimde açılamaz.
 *
 * Gerçek bir sağlayıcı istemcisi bu aşamada yazılmadı; anahtar ya da SDK yok.
 */
export const AI_PROVIDER = Symbol('AI_PROVIDER');

export type AiDriver = 'none' | 'fake';

export interface AiModel {
  /** Sağlayıcı içinde benzersiz anahtar (ör. `fake-hizli`). */
  key: string;
  label: string;
  provider: string;
  providerLabel: string;
  /** Hız: 1 (yavaş) – 3 (hızlı). */
  speed: 1 | 2 | 3;
  /** Kredi çarpanı: bir yanıtın temel kredisiyle çarpılır. */
  creditMultiplier: number;
  recommended: boolean;
  description: string;
}

export interface AiCompletionInput {
  model: string;
  /** Sistem yönergesi (Türkçe). */
  system: string;
  /** Konuşmanın son mesajları, eskiden yeniye. */
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** Soruya eklenen belge metni (kırpılmış). */
  document?: { name: string; text: string } | null;
  /** Modelin bakabileceği hazır veri (araçların çıktısı), JSON olarak. */
  context?: unknown;
  /** Yanıtın en çok uzunluğu (çıktı birimi); yoksa sürücünün varsayılanı. */
  maxOutputTokens?: number;
  /** Asistandaki çaba seçimi; sağlayıcı destekliyorsa düşünme çabası olarak da gider. */
  effort?: 'low' | 'medium' | 'high';
}

export interface AiCompletion {
  text: string;
  model: string;
  /** Sağlayıcının saydığı birim (ör. sözcük parçası); krediye çevrilir. */
  inputUnits: number;
  outputUnits: number;
}

/** Belgeden yapılandırılmış veri okuma (ör. fatura fotoğrafı ya da PDF'i). */
export interface AiDocumentReadInput {
  model: string;
  /** Okunacak belge türü; sağlayıcı buna göre alanları çıkarır. */
  kind: 'INVOICE';
  fileName: string;
  mimeType: string;
  bytes: Buffer;
}

export interface AiDocumentRead {
  /**
   * Sağlayıcının çıkardığı alanlar (JSON). Uygulama bunu doğrular ve
   * kendi biçimine çevirir; sağlayıcıya güvenmez.
   */
  data: unknown;
  model: string;
  inputUnits: number;
  outputUnits: number;
}

export interface AiProvider {
  readonly driver: AiDriver;
  /** Serbest metin üretebilir mi? `none` sağlayıcıda false. */
  readonly available: boolean;
  models(): AiModel[];
  complete(input: AiCompletionInput): Promise<AiCompletion>;
  /** Belgeden alan okur (56. aşama: fatura okuma sürücüsü bunu kullanır). */
  readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead>;
}

export class NoAiProvider implements AiProvider {
  readonly driver = 'none' as const;
  readonly available = false;
  models(): AiModel[] {
    return [];
  }
  async complete(): Promise<AiCompletion> {
    throw new Error('Yapay zekâ sağlayıcısı tanımlı değil.');
  }
  async readDocument(): Promise<AiDocumentRead> {
    throw new Error('Yapay zekâ sağlayıcısı tanımlı değil.');
  }
}

/** Kelime sayısı: sahte sağlayıcının birimi. */
export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/**
 * Sahte sağlayıcı: test ve geliştirme içindir. Yanıtı belirlenimci üretir,
 * dışarıya bağlanmaz.
 */
export class FakeAiProvider implements AiProvider {
  readonly driver = 'fake' as const;
  readonly available = true;
  calls: AiCompletionInput[] = [];
  documentCalls: Omit<AiDocumentReadInput, 'bytes'>[] = [];

  models(): AiModel[] {
    return [
      {
        key: 'fake-dengeli',
        label: 'Deneme Dengeli',
        provider: 'fake',
        providerLabel: 'Deneme sağlayıcısı',
        speed: 2,
        creditMultiplier: 1,
        recommended: true,
        description: 'Günlük sorular için dengeli hız ve maliyet.',
      },
      {
        key: 'fake-hizli',
        label: 'Deneme Hızlı',
        provider: 'fake',
        providerLabel: 'Deneme sağlayıcısı',
        speed: 3,
        creditMultiplier: 0.5,
        recommended: false,
        description: 'Kısa sorular için hızlı ve ucuz.',
      },
      {
        key: 'fake-derin',
        label: 'Deneme Derin',
        provider: 'fake',
        providerLabel: 'Deneme sağlayıcısı',
        speed: 1,
        creditMultiplier: 3,
        recommended: false,
        description: 'Uzun belge ve ayrıntılı açıklama için; daha çok kredi harcar.',
      },
    ];
  }

  async complete(input: AiCompletionInput): Promise<AiCompletion> {
    this.calls.push(input);
    const last = [...input.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const parts = [`Deneme yanıtı: "${last.slice(0, 120)}" sorusunu aldım.`];
    if (input.document) parts.push(`Eklenen belge "${input.document.name}" ${wordCount(input.document.text)} sözcük içeriyor.`);
    if (input.context) parts.push('Yetkinizdeki veriye baktım.');
    const text = parts.join(' ');
    const inputUnits = wordCount(input.system) + input.messages.reduce((a, m) => a + wordCount(m.content), 0) + (input.document ? wordCount(input.document.text) : 0);
    return { text, model: input.model, inputUnits, outputUnits: wordCount(text) };
  }

  /** Belgeden bağımsız, her zaman aynı fatura alanlarını döner (birimler sabit: 2 kredi). */
  async readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead> {
    const { bytes: _bytes, ...rest } = input;
    this.documentCalls.push(rest);
    return {
      model: input.model,
      inputUnits: 500,
      outputUnits: 100,
      data: {
        documentNo: 'YZ2027000000042',
        documentDate: '2027-01-15',
        supplierName: 'Yapay Zekâ Gıda Ltd.',
        supplierTaxId: '1234567890',
        lines: [
          { productName: 'Un (50 kg)', quantity: 2, unit: 'Çuval', unitPrice: 85_000, vatRate: 1 },
          { productName: 'Zeytinyağı', quantity: 4, unit: 'Lt', unitPrice: 32_500, vatRate: 10, vatIncluded: true },
        ],
        expectedTotal: 300_000,
      },
    };
  }
}

export function aiProviderFromEnv(env: NodeJS.ProcessEnv = process.env): AiProvider {
  const driver = (env.AI_DRIVER ?? 'none').trim().toLowerCase();
  switch (driver) {
    case '':
    case 'none':
      return new NoAiProvider();
    case 'fake':
      if (env.NODE_ENV === 'production') throw new Error('AI_DRIVER=fake üretimde kullanılamaz.');
      return new FakeAiProvider();
    default:
      throw new Error(`Bilinmeyen AI_DRIVER: ${driver}. Geçerli değerler: none, fake.`);
  }
}
