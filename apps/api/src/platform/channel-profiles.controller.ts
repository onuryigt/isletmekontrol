import {
  BadRequestException, Body, ConflictException, Controller, Get, Header,
  HttpCode, NotFoundException, Param, ParseUUIDPipe, Post,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService, type Tx } from '../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import {
  ChannelRuntime, checked, decode, describe, mailer, messenger, read, validateChannel,
  type Config, type Kind, type Row,
} from './channels.controller';
import { CurrentPlatformAdmin, PlatformOnly, type PlatformActor } from './decorators';
import { platformAudit } from './platform-audit';

const trimmed = () => Transform(({ value }) => typeof value === 'string' ? value.normalize('NFC').trim() : value);
class Change {
  @IsInt() @Min(0) @Max(2147483646) revision!: number;
  @trimmed() @IsString() @Length(12, 200) @Matches(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u) reason!: string;
}
class Snapshot extends Change {
  @trimmed() @IsString() @Length(2, 60) @Matches(/^[\p{L}\p{M}\p{N} ._()+-]+$/u) name!: string;
}

type Profile = { id: string; name: string; sealed: string; createdAt: Date };
const context = (kind: Kind, id: string) => 'channel-profile:' + kind + ':' + id;
function unpack(kind: Kind, profile: Profile) {
  try { return openConnectionSecret<Config>(context(kind, profile.id), profile.sealed); }
  catch { return null; }
}

async function profiles(tx: Tx, kind: Kind) {
  return tx.$queryRaw<Profile[]>`SELECT id, name, sealed, created_at AS "createdAt" FROM platform_channel_profiles
    WHERE kind=${kind} ORDER BY created_at DESC, id`;
}
function summary(kind: Kind, rows: Profile[]) {
  return { items: rows.map(row => {
    const c = unpack(kind, row);
    return { id: row.id, name: row.name, driver: c?.driver ?? 'unavailable', from: c?.from ?? '', createdAt: row.createdAt };
  }) };
}

// All profile mutations serialize on the same row as manual channel changes.
// Recheck the UI revision after acquiring the lock, including for removals.
async function locked(tx: Tx, kind: Kind, change: Change, name = '') {
  const row = await read(tx, kind, true);
  if (row.revision !== change.revision) throw new ConflictException('Kanal ayarları değişti. Yenileyip tekrar deneyin.');
  const rows = await profiles(tx, kind);
  let config: Config | null;
  try { config = decode(row); } catch { config = null; }
  const text = name + '\n' + change.reason;
  if (/(?:parola|şifre|token|secret|api[_ -]?key)\s*[:=]|\bbearer\s+|\b(?:sk-|ghp_|AIza)[a-z0-9_-]{8,}/i.test(text)
    || [config, ...rows.map(p => unpack(kind, p))].some(c => c?.secret && text.includes(c.secret)))
    throw new BadRequestException('Ad ve işlem nedenine erişim bilgisi yazmayın.');
  return { rows, config };
}
function find(rows: Profile[], id: string) {
  const item = rows.find(p => p.id === id.toLowerCase());
  if (!item) throw new NotFoundException('Bu kanalda kayıtlı profil bulunamadı.');
  return item;
}

@Controller('platform/channel-profiles')
export class ChannelProfilesController {
  constructor(private db: PrismaService, private runtime: ChannelRuntime) {}

  @Get(':kind') @PlatformOnly('ADMIN') @Header('Cache-Control', 'no-store')
  list(@CurrentPlatformAdmin() actor: PlatformActor, @Param('kind') key: string) {
    const kind = checked(key);
    return this.db.run(actor, async tx => {
      await platformAudit(tx, actor.userId, { action: 'channels.profiles', targetType: kind });
      return summary(kind, await profiles(tx, kind));
    });
  }

  @Post(':kind') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control', 'no-store')
  snapshot(@CurrentPlatformAdmin() actor: PlatformActor, @Param('kind') key: string, @Body() dto: Snapshot) {
    const kind = checked(key);
    return this.db.run(actor, async tx => {
      const { rows, config } = await locked(tx, kind, dto, dto.name);
      if (!config?.secret || config.driver === 'none')
        throw new BadRequestException('Önce panelden bir sağlayıcı kaydedin.');
      if (config.from.includes(config.secret)) throw new BadRequestException('Gönderici alanını kontrol edin.');
      if (rows.length >= 20) throw new ConflictException('Bir kanalda en fazla 20 profil tutulabilir.');
      const id = randomUUID();
      const sealed = sealConnectionSecret(context(kind, id), config);
      const n = await tx.$executeRaw`INSERT INTO platform_channel_profiles(id,kind,name,sealed)
        VALUES (${id}::uuid,${kind},${dto.name},${sealed}) ON CONFLICT DO NOTHING`;
      if (!n) throw new ConflictException('Bu kanalda aynı adlı profil var.');
      await platformAudit(tx, actor.userId, {
        action: 'channels.snapshot', targetType: kind, targetId: id, reason: dto.reason,
        meta: { revision: dto.revision, driver: config.driver },
      });
      return summary(kind, await profiles(tx, kind));
    });
  }

  @Post(':kind/:id/activate') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control', 'no-store')
  async activate(@CurrentPlatformAdmin() actor: PlatformActor, @Param('kind') key: string,
    @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: Change) {
    const kind = checked(key);
    const row = await this.db.run(actor, async tx => {
      const { rows } = await locked(tx, kind, dto);
      const copy = unpack(kind, find(rows, id));
      if (!copy?.secret || copy.driver === 'none')
        throw new ConflictException('Profil açılamadı. Etkin kanal değiştirilmedi.');
      // Re-run current destination and credential checks without borrowing live fields.
      const config = validateChannel(kind, { ...copy, revision: dto.revision, reason: dto.reason }, null);
      if (kind === 'mail') mailer(config); else messenger(config);
      const sealed = sealConnectionSecret('channel:' + kind, config);
      const [saved] = await tx.$queryRaw<Row[]>`UPDATE platform_channels SET revision=revision+1, sealed=${sealed}
        WHERE kind=${kind} AND revision=${dto.revision} RETURNING *`;
      if (!saved) throw new ConflictException('Kanal ayarları değişti. Lütfen yenileyin.');
      await platformAudit(tx, actor.userId, {
        action: 'channels.activate', targetType: kind, targetId: id, reason: dto.reason,
        meta: { revision: saved.revision, driver: config.driver },
      });
      return saved;
    });
    this.runtime.apply(row);
    return describe(row);
  }

  @Post(':kind/:id/remove') @HttpCode(200) @PlatformOnly('ADMIN') @Header('Cache-Control', 'no-store')
  remove(@CurrentPlatformAdmin() actor: PlatformActor, @Param('kind') key: string,
    @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: Change) {
    const kind = checked(key);
    return this.db.run(actor, async tx => {
      const { rows } = await locked(tx, kind, dto);
      const item = find(rows, id);
      await tx.$executeRaw`DELETE FROM platform_channel_profiles WHERE kind=${kind} AND id=${item.id}::uuid`;
      await platformAudit(tx, actor.userId, {
        action: 'channels.remove', targetType: kind, targetId: item.id, reason: dto.reason,
        meta: { revision: dto.revision },
      });
      return summary(kind, rows.filter(p => p !== item));
    });
  }
}
