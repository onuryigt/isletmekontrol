/**
 * Platformdaki ürün ve seçenek kodlarının kataloğa eşlenmesi (docs/sozlesme/platform-eslemesi.md).
 * Ürün ve seçenek kodu ayrı alandır: aynı kod ikisinde de bulunabilir.
 */
import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { audit, type AuditActor } from '../../audit/audit';
import { type ChangeRow, changeRows } from '../../audit/changes';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { normKey } from '../../sales/parse';
import { loadMenuDefs, type MenuDefs } from '../option-defs';
import { marketplaces } from './bridge';
import { PLATFORMS } from './delivery.dto';
import type { Connection } from './drivers';
import { type BranchScope, requireRetest, saveSettings, settings } from './settings';

/** Bağlantı ekranının kaydettiği sınırla aynıdır; fazlası o ekranı kaydedemez hale getirirdi. */
const MAX_ITEM_CODES = 500;
const MAX_OPTION_CODES = 1000;
const MAX_ROWS = 500;
const TEXT = /^[^\p{Cc}\p{Cs}]*$/u;

type Kind = 'ITEM' | 'OPTION';
type Target = { kind: Kind; id: string; name: string; group: string | null };

export class MappingQueryDto {
  @IsOptional() @IsIn(['mapped', 'unmapped']) status?: 'mapped' | 'unmapped';
  @IsOptional() @IsIn(['ITEM', 'OPTION']) kind?: Kind;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
}
export class MappingChangeDto {
  @IsString() @Length(1, 80) @Matches(/\S/) @Matches(TEXT) code!: string;
  @IsOptional() @IsUUID() itemId?: string | null;
  @IsOptional() @IsUUID() optionId?: string | null;
  /** Hedefsiz satır kodu kaldırır; seçenek koduysa `true`. */
  @IsOptional() @IsBoolean() option?: boolean;
}
export class MappingSetDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @ValidateNested({ each: true }) @Type(() => MappingChangeDto) set!: MappingChangeDto[];
}
export class PlatformProductDto {
  @IsString() @Length(1, 80) @Matches(/\S/) @Matches(TEXT) code!: string;
  @IsString() @Length(1, 200) @Matches(TEXT) name!: string;
  @IsOptional() @IsBoolean() option?: boolean;
}
export class MappingSuggestDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_ROWS) @ValidateNested({ each: true }) @Type(() => PlatformProductDto) rows!: PlatformProductDto[];
}

/** Platformlar adı büyük harfle ya da Türkçe harfsiz yazabilir. */
const fold = (s: string) => normKey(s).replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function targetsOf(defs: MenuDefs) {
  const items = new Map<string, Target>(), options = new Map<string, Target>();
  for (const i of defs.items.values()) {
    items.set(i.id, { kind: 'ITEM', id: i.id, name: i.name, group: null });
    for (const g of [...i.groups, ...i.slots.flatMap(s => s.components.flatMap(c => c.groups))]) {
      for (const o of g.options) options.set(o.id, { kind: 'OPTION', id: o.id, name: o.name, group: g.name });
    }
  }
  return { ITEM: items, OPTION: options };
}
const codesOf = (c: Connection | undefined) => ({
  ITEM: new Map((c?.mappings ?? []).map(m => [m.code, m.itemId])),
  OPTION: new Map((c?.optionMappings ?? []).map(m => [m.code, m.optionId])),
});
function requirePlatform(platform: string) {
  if (!PLATFORMS.includes(platform)) throw new BadRequestException('Platform geçersiz.');
}
async function load(tx: Tx, s: BranchScope, platform: string, lock = false) {
  requirePlatform(platform);
  const cfg = await settings(tx, s, lock);
  const connection = cfg.platforms[platform] as Connection | undefined;
  return { cfg, connection, codes: codesOf(connection), targets: targetsOf(await loadMenuDefs(tx, s.businessId, s.branchId, null)) };
}

export async function listMappings(tx: Tx, s: BranchScope, platform: string, q: MappingQueryDto) {
  const { codes, targets } = await load(tx, s, platform);
  const byTarget = new Map<string, string[]>();
  for (const map of [codes.ITEM, codes.OPTION]) for (const [code, id] of map) byTarget.set(id, [...byTarget.get(id) ?? [], code]);
  const name = new Intl.Collator('tr', { numeric: true });
  const all = (['ITEM', 'OPTION'] as const).flatMap(kind => [...targets[kind].values()]
    .sort((a, b) => name.compare(a.group ?? '', b.group ?? '') || name.compare(a.name, b.name) || (a.id < b.id ? -1 : 1)))
    .map(t => ({ ...t, codes: (byTarget.get(t.id) ?? []).sort(name.compare) }));
  const text = fold(q.q ?? '');
  return {
    platform,
    counts: { mapped: all.filter(t => t.codes.length).length, unmapped: all.filter(t => !t.codes.length).length },
    items: all.filter(t => (!q.kind || t.kind === q.kind) && (!q.status || (q.status === 'mapped') === !!t.codes.length) &&
      (!text || [t.name, t.group ?? '', ...t.codes].some(v => fold(v).includes(text)))),
    /** Hedefi satıştan kalkmış kodlar; sipariş bu kodla gelirse reddedilir. */
    stale: (['ITEM', 'OPTION'] as const).flatMap(kind => [...codes[kind]].filter(([, id]) => !targets[kind].has(id)).map(([code]) => ({ kind, code }))),
  };
}

/** Yalnız gönderilen kodlar değişir; biri geçersizse hiçbiri yazılmaz. */
export async function setMappings(tx: Tx, s: BranchScope, actor: AuditActor, platform: string, dto: MappingSetDto) {
  const { cfg, connection, codes, targets } = await load(tx, s, platform, true);
  if (!connection) throw new BadRequestException('Önce bağlantı ayarlarını tamamlayın.');
  const seen = new Set<string>();
  const rows: ChangeRow[] = [];
  const result = { added: 0, moved: 0, removed: 0, unchanged: 0 };
  for (const row of dto.set) {
    if (row.itemId && row.optionId) throw new BadRequestException(tmsg('Bir kod ya ürüne ya seçeneğe bağlanır.'));
    const kind: Kind = row.optionId || row.option ? 'OPTION' : 'ITEM';
    const code = row.code.trim(), next = row.itemId ?? row.optionId ?? null, old = codes[kind].get(code) ?? null;
    if (row.itemId && row.option) throw new BadRequestException(tmsg('Bir kod ya ürüne ya seçeneğe bağlanır.'));
    if (seen.has(kind + code)) throw new BadRequestException('Her dış ürün kodunu bir kez girin.');
    seen.add(kind + code);
    const target = next && targets[kind].get(next);
    if (next && !target) throw new BadRequestException(kind === 'ITEM' ? 'Eşlenen ürün bulunamadı.' : tmsg('Eşlenen seçenek bulunamadı.'));
    if (next === old) { result.unchanged++; continue; }
    result[!next ? 'removed' : old ? 'moved' : 'added']++;
    if (next) codes[kind].set(code, next); else codes[kind].delete(code);
    rows.push({ item: code, channel: platform, field: 'platformTarget', before: old && (targets[kind].get(old)?.name ?? old), after: target ? target.name : null });
  }
  if (codes.ITEM.size > MAX_ITEM_CODES || codes.OPTION.size > MAX_OPTION_CODES) {
    throw new BadRequestException(tmsg('Bir platformda en çok {urun} ürün ve {secenek} seçenek kodu eşlenir.', { urun: MAX_ITEM_CODES, secenek: MAX_OPTION_CODES }));
  }
  if (!rows.length) return result;
  connection.mappings = [...codes.ITEM].map(([code, itemId]) => ({ code, itemId }));
  connection.optionMappings = [...codes.OPTION].map(([code, optionId]) => ({ code, optionId }));
  if (marketplaces.includes(platform)) await requireRetest(tx, s, platform);
  await saveSettings(tx, s, cfg);
  await audit(tx, actor, { action: 'pos.channel_mapping', entityType: 'Branch', entityId: s.branchId, meta: { platform, ...changeRows(rows) } });
  return result;
}

const overlap = (a: Set<string>, b: Set<string>) => {
  const both = [...a].filter(w => b.has(w)).length;
  return both / (a.size + b.size - both || 1);
};

/** Platformun ürün listesini kataloğa adla yaklaştırır. Hiçbir şey kaydetmez. */
export async function suggestMappings(tx: Tx, s: BranchScope, platform: string, dto: MappingSuggestDto) {
  const { codes, targets } = await load(tx, s, platform);
  const index = (kind: Kind) => [...targets[kind].values()].map(t => ({ t, key: fold(t.name), words: new Set(fold(t.name).split(' ')) }));
  const known = { ITEM: index('ITEM'), OPTION: index('OPTION') };
  const kindOf = (r: PlatformProductDto): Kind => r.option ? 'OPTION' : 'ITEM';
  const sameName = new Map<string, string[]>();
  for (const r of dto.rows) {
    const key = kindOf(r) + fold(r.name);
    sameName.set(key, [...sameName.get(key) ?? [], r.code.trim()]);
  }
  return {
    platform,
    rows: dto.rows.map(r => {
      const kind = kindOf(r), code = r.code.trim(), key = fold(r.name);
      const base = { code, name: r.name, option: kind === 'OPTION', alike: sameName.get(kind + key)!.filter(c => c !== code) };
      const saved = targets[kind].get(codes[kind].get(code) ?? '');
      if (saved) return { ...base, match: 'MAPPED' as const, target: saved, candidates: [] };
      const exact = key ? known[kind].filter(k => k.key === key).map(k => k.t) : [];
      if (exact.length === 1) return { ...base, match: 'EXACT' as const, target: exact[0], candidates: [] };
      // Aynı adda birden çok ürün: hangisi olduğunu kişi seçer.
      if (exact.length) return { ...base, match: 'CLOSE' as const, target: null, candidates: exact.slice(0, 5) };
      const words = new Set(key.split(' ').filter(Boolean));
      const close = known[kind].map(k => ({ t: k.t, score: overlap(words, k.words) })).filter(c => c.score >= 0.5).sort((a, b) => b.score - a.score);
      if (!close.length) return { ...base, match: 'NONE' as const, target: null, candidates: [] };
      const clear = close.length === 1 || close[0].score > close[1].score;
      return { ...base, match: 'CLOSE' as const, target: clear ? close[0].t : null, candidates: close.slice(0, 5).map(c => c.t) };
    }),
  };
}
