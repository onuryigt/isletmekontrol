/**
 * k4-sadakat (5): sürücünün platform paneli okuyucusu.
 *
 * Panelde mühürlü anahtar kısa bir süre (varsayılan 30 sn) bellekte tutulur;
 * panelden anahtar değişince en geç bu süre sonunda yeni anahtar kullanılır.
 * Okuma hatası günlüğe anahtarsız yazılır ve panel yok sayılır (sürücü ortam
 * anahtarına düşer).
 */
import { Logger } from '@nestjs/common';

import { PrismaService } from '../db/prisma.service';
import { platformPanelKeys } from '../platform/ai-settings.controller';
import { PanelKeys } from './platform-key';

export class PlatformKeyStore {
  private readonly logger = new Logger('PlatformKeyStore');
  private cached: { at: number; value: PanelKeys | null } | null = null;
  private pending: Promise<PanelKeys | null> | null = null;

  constructor(
    private readonly db: Pick<PrismaService, 'run'>,
    private readonly ttlMs = 30_000,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Önbelleği atar; süren okuma varsa bitmesini bekler ki eski değer geri yazılmasın. */
  reset = async (): Promise<void> => {
    await this.pending;
    this.cached = null;
  };

  /** Panel anahtarları (önbellekten ya da veritabanından). */
  read = async (): Promise<PanelKeys | null> => {
    const now = this.clock();
    if (this.cached && now - this.cached.at < this.ttlMs) return this.cached.value;
    this.pending ??= this.db
      .run({}, (tx) => platformPanelKeys(tx))
      .catch(() => {
        this.logger.warn('Platform panelindeki yapay zekâ anahtarı okunamadı; ortam anahtarı kullanılacak.');
        return null;
      })
      .then((value) => {
        this.cached = { at: this.clock(), value };
        return value;
      })
      .finally(() => {
        this.pending = null;
      });
    return this.pending;
  };
}
