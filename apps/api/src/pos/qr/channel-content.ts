/**
 * Kanala özel ad ve görsel yalnız misafirin gördüğü menüdedir. Sipariş satırı
 * ürünün kimliğiyle yazılır; mutfak, fiş ve raporlar ürünün asıl adını kullanır.
 */
import { BadRequestException } from '@nestjs/common';
import { I18nError, normalizeI18n, type I18nNames } from '../catalog-extras';
import type { QrItemDto } from '../delivery/delivery.dto';
import type { ChannelContentDto, ItemChannelsDto } from './channel-content.dto';
import type { MenuChannel } from './visibility';

export const CONTENT_CHANNELS = ['QR', 'APP', 'KIOSK'] as const satisfies readonly MenuChannel[];

/** Kayıtlı içerik; ad boşsa çeviri de yoktur. */
export function contentOf(meta: Pick<QrItemDto, 'channels'> | undefined, channel: MenuChannel): { name?: string; names?: I18nNames | null; imageUrl?: string } {
  const c = meta?.channels?.[channel];
  return { ...(c?.name ? { name: c.name, names: c.names ?? null } : {}), ...(c?.imageUrl ? { imageUrl: c.imageUrl } : {}) };
}

/** Ürünün bu menüdeki sırası: menünün kendi sırası, yoksa ortak sıra, o da yoksa katalog. */
export const rankIn = (meta: Pick<QrItemDto, 'channels' | 'rank'> | undefined, channel: MenuChannel, fallback: number): number => meta?.channels?.[channel]?.rank ?? meta?.rank ?? fallback;

/** Boş alanlar ve boş kanallar atılır; hiçbir şey kalmazsa null. */
export function cleanChannels(channels: ItemChannelsDto): ItemChannelsDto | null {
  const out: ItemChannelsDto = {};
  for (const channel of CONTENT_CHANNELS) {
    const c = channels[channel];
    const name = c?.name?.trim(), imageUrl = c?.imageUrl;
    const names = name ? namesOf(c?.names) : null;
    const next: ChannelContentDto = { ...(name ? { name } : {}), ...(names ? { names } : {}), ...(imageUrl ? { imageUrl } : {}), ...(c?.rank != null ? { rank: c.rank } : {}) };
    if (Object.keys(next).length) out[channel] = next;
  }
  return Object.keys(out).length ? out : null;
}
function namesOf(v: unknown) {
  try {
    return normalizeI18n(v) as Record<string, string> | null;
  } catch (e) {
    if (e instanceof I18nError) throw new BadRequestException(e.message);
    throw e;
  }
}
export const channelImages = (rows: QrItemDto[]) => rows.flatMap((r) => CONTENT_CHANNELS.flatMap((c) => r.channels?.[c]?.imageUrl ?? []));
