/**
 * `AI_PANEL_CATALOG=on`: asistanın sağlayıcısı, modelleri ve kredi çarpanları HQ >
 * Yapay zekâ ekranından gelir. HQ'da açılan her "Asistan" modeli müşterinin
 * listesinde görünür; müşteri istediğini seçer ya da sırasını belirler.
 *
 * Modeller bellekte tutulur, çünkü arayüz (`models()`) eşzamanlıdır. HQ'daki
 * kayıt listeyi hemen yeniler; başka bir süreçteki değişiklik en geç bir
 * sonraki istekten sonra görünür. Okuma hatasında son bilinen liste kalır.
 */
import { Logger } from '@nestjs/common';

import type { PrismaService } from '../db/prisma.service';
import { type AssistantOffer, CATALOG_CONTEXT, platformAssistantOffers } from '../platform/ai-settings.controller';
import { fetchTransport, type HttpTransport, type OwnKeyProvider, PROVIDER_INFO } from './own-key/providers';
import { onPanelChange, type PanelKeys } from './platform-key';
import { PlatformKeyStore } from './platform-key-store';
import {
  type AiCompletion, type AiCompletionInput, type AiDocumentAnswer, type AiDocumentQuestionInput, type AiDocumentRead, type AiDocumentReadInput,
  type AiModel, type AiProvider, PlatformAiProvider, platformError,
} from './provider';

const STALE_MS = 30_000;

export class PanelAiProvider implements AiProvider {
  readonly driver = 'panel' as const;
  /** HQ'da yalnız PDF de okuyabilen sağlayıcılar seçilebilir. */
  readonly readsPdf = true;
  /** Testler sahte taşıyıcıyla değiştirir. */
  transport: HttpTransport = fetchTransport;
  private offers: AssistantOffer[] = [];
  private readAt = -Infinity;
  private pending: Promise<void> | null = null;

  constructor(
    private readonly readOffers: () => Promise<AssistantOffer[]>,
    private readonly keys: { read(): Promise<PanelKeys | null>; reset(): Promise<void> },
    private readonly clock: () => number = Date.now,
  ) {}

  private refresh(): Promise<void> {
    this.pending ??= this.readOffers()
      // Seçim yapmamış müşteri listenin ilkini kullanır; HQ'ya önce pahalı model eklense de en ucuzu olsun.
      .then((offers) => void (this.offers = [...offers].sort((a, b) => a.multiplier - b.multiplier)))
      .catch(() => new Logger('PanelAiProvider').warn('HQ yapay zekâ model listesi okunamadı; son bilinen liste kullanılıyor.'))
      .finally(() => {
        this.readAt = this.clock();
        this.pending = null;
      });
    return this.pending;
  }

  /** HQ'da kayıt değişti: süren eski okumayı bekleyip yeniden okur. */
  reload = async (): Promise<void> => {
    await this.pending;
    await Promise.all([this.keys.reset(), this.refresh()]);
  };

  private current(): AssistantOffer[] {
    if (this.clock() - this.readAt >= STALE_MS) void this.refresh();
    return this.offers;
  }

  get available(): boolean {
    return this.current().length > 0;
  }

  models(): AiModel[] {
    return this.current().map((offer, i) => ({
      ...this.route(offer).models()[0]!,
      label: offer.label,
      recommended: i === 0,
      description: PROVIDER_INFO[offer.provider].suggestions.find((s) => s.id === offer.id)?.note ?? 'Platform modeli; yapay zekâ kredisi harcar.',
      speed: offer.multiplier <= 0.5 ? 3 : offer.multiplier <= 2 ? 2 : 1,
    }));
  }

  private route(offer: AssistantOffer): PlatformAiProvider {
    const client = new PlatformAiProvider(
      { provider: offer.provider satisfies OwnKeyProvider, apiKey: null, models: [offer.id], taskModels: {}, multipliers: { [offer.id]: offer.multiplier }, timeoutMs: null },
      () => this.keys.read(),
    );
    client.transport = (req) => this.transport(req);
    return client;
  }

  private pick(model: string): PlatformAiProvider {
    const offer = this.offers.find((o) => o.id === model);
    if (!offer) throw platformError('MODEL_NOT_FOUND');
    return this.route(offer);
  }

  async complete(input: AiCompletionInput): Promise<AiCompletion> {
    return this.pick(input.model).complete(input);
  }
  async readDocument(input: AiDocumentReadInput): Promise<AiDocumentRead> {
    return this.pick(input.model).readDocument(input);
  }
  async askDocument(input: AiDocumentQuestionInput): Promise<AiDocumentAnswer> {
    return this.pick(input.model).askDocument(input);
  }
  async countDocument(input: AiDocumentQuestionInput): Promise<number | null> {
    return this.pick(input.model).countDocument(input);
  }
}

/** Sunucuda `AI_PANEL_CATALOG=on` ise sağlayıcı; değilse null. */
export async function panelProvider(db: Pick<PrismaService, 'run'>, env: NodeJS.ProcessEnv = process.env): Promise<PanelAiProvider | null> {
  if ((env.AI_PANEL_CATALOG ?? '').trim().toLowerCase() !== 'on') return null;
  const provider = new PanelAiProvider(() => db.run(CATALOG_CONTEXT, platformAssistantOffers), new PlatformKeyStore(db));
  onPanelChange(provider.reload);
  await provider.reload();
  return provider;
}
