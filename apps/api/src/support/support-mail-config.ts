import { ServiceUnavailableException } from '@nestjs/common';
import type { PrismaService, Tx } from '../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import { inboundDriver } from './support-mail';

export interface SupportMailConfig {
  teamEmail: string;
  replyAddress: string;
  driver: 'none' | 'webhook';
  secret: string;
}
const context = 'platform:support-mail:v1';
export const sealMailConfig = (value: SupportMailConfig) => sealConnectionSecret(context, value);

export async function readMailConfig(tx: Tx, lock = false) {
  type Row = { revision: number; sealed: string | null };
  const [row] = lock
    ? await tx.$queryRaw<Row[]>`SELECT revision, sealed FROM platform_support_mail WHERE id = 1 FOR UPDATE`
    : await tx.$queryRaw<Row[]>`SELECT revision, sealed FROM platform_support_mail WHERE id = 1`;
  if (!row) throw new ServiceUnavailableException('Destek postası ayarları okunamadı.');
  if (row.sealed) {
    try {
      return { revision: row.revision, config: openConnectionSecret<SupportMailConfig>(context, row.sealed), unreadable: false };
    } catch {
      // Şifreleme anahtarı değiştiyse sunucudaki eski alıcıları yeniden etkinleştirme.
      const disabled: SupportMailConfig = { teamEmail: '', replyAddress: '', driver: 'none', secret: '' };
      return { revision: row.revision, config: disabled, unreadable: true };
    }
  }
  const config: SupportMailConfig = {
    teamEmail: process.env.SUPPORT_TEAM_EMAIL?.trim() ?? '',
    replyAddress: process.env.SUPPORT_REPLY_ADDRESS?.trim() ?? '',
    driver: inboundDriver() === 'none' ? 'none' : 'webhook',
    secret: process.env.SUPPORT_INBOUND_SECRET ?? '',
  };
  return { revision: 0, config, unreadable: false };
}

export function supportMailConfig(db: PrismaService) {
  return db.run({}, async tx => (await readMailConfig(tx)).config);
}
