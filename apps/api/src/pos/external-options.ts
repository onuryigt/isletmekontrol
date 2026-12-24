/**
 * Dış programdan seçim grubu ve seçenek yazma. Kurallar ekrandakiyle aynıdır
 * (`checkGroup`). `options` tam listedir ama yalnız dış programın seçeneklerini
 * yönetir: ekrandan eklenen (dış kodu olmayan) seçenek silinmez.
 */
import { HttpException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { AuditEntry } from '../audit/audit';
import { auditMany } from '../audit/audit';
import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { normKey } from '../sales/parse';
import { barcodeOwner } from './catalog-extras';
import { type CodeRow, type ExternalActor, fieldChanges, loadCodes, RowFail, RowReport, saveCodes, toMinor, via, type WriteResult } from './external-catalog';
import { checkGroup, checkItemRules, normalizeRules } from './options.service';
import { optionSaleKey, syncSourceGroup } from './options-source';

export interface ExternalOption {
  externalId: string;
  name?: string;
  price?: number;
  isDefault?: boolean;
  active?: boolean;
}

export interface ExternalGroup {
  externalId: string;
  id?: string;
  name?: string;
  prompt?: string | null;
  kind?: string;
  minSelect?: number;
  maxSelect?: number | null;
  allowRepeat?: boolean;
  archived?: boolean;
  options?: ExternalOption[];
}

/** Grupta tutulabilecek seçenek (ekrandakiyle aynı sınır). */
const MAX_OPTIONS = 60;
const GROUP_FIELDS = ['name', 'prompt', 'kind', 'minSelect', 'maxSelect', 'allowRepeat'] as const;
const OPTION_FIELDS = ['name', 'priceDelta', 'isDefault', 'active', 'sortOrder'] as const;
type OptionRow = { id: string; name: string; priceDelta: number; isDefault: boolean; active: boolean; sortOrder: number; archivedAt: Date | null; barcode: string | null; sourceItemId: string | null };

/** Ekranın kural denetimini satır hatasına çevirir. */
function rule(id: string | undefined, fn: () => void) {
  try {
    fn();
  } catch (e) {
    if (e instanceof HttpException) throw new RowFail('GROUP_INVALID', e.message, id);
    throw e;
  }
}

export async function writeGroups(tx: Tx, a: ExternalActor, businessId: string, rows: ExternalGroup[]): Promise<WriteResult> {
  const { accountId } = a;
  const report = new RowReport(rows.length);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-product-import:' + businessId}, 0))`;
  const groupOf = new Map((await loadCodes(tx, 'GROUP', [businessId])).map((c) => [c.externalId, c.target]));
  const codeOf = new Map([...groupOf].map(([code, id]) => [id, code]));
  const ids = [...new Set(rows.flatMap((r) => [groupOf.get(r.externalId), r.id].filter((x): x is string => !!x)))];
  await tx.$executeRaw`SELECT g.id FROM ${idList(ids)} JOIN pos_option_groups g ON g.id = w.id WHERE g.account_id = ${accountId}::uuid ORDER BY g.id FOR NO KEY UPDATE OF g`;
  // Kategoriden dolan grup, ekrandaki gibi önce kategorisiyle eşitlenir; kuralları güncel seçeneklerle denetlenir.
  for (const { id } of await tx.posOptionGroup.findMany({ where: { id: { in: ids }, businessId, archivedAt: null, sourceCategoryId: { not: null } }, orderBy: { id: 'asc' }, select: { id: true } })) await syncSourceGroup(tx, id, null, true);
  const groups = new Map((await tx.posOptionGroup.findMany({ where: { id: { in: ids }, businessId }, include: { options: { orderBy: { sortOrder: 'asc' } } } })).map((g) => [g.id, g]));
  const optionCodes = new Map<string, CodeRow[]>();
  for (const c of await loadCodes(tx, 'OPTION', ids)) optionCodes.set(c.scopeId, [...(optionCodes.get(c.scopeId) ?? []), c]);
  // Arşivden dönecek boyun barkodu bu arada başka ürüne verilmiş olabilir.
  const lostBarcodes = new Map<string, string>();
  for (const o of [...groups.values()].flatMap((g) => g.options)) {
    const owner = o.archivedAt && o.barcode ? await barcodeOwner(tx, businessId, o.barcode, null) : null;
    if (owner) lostBarcodes.set(o.id, owner);
  }
  // Ürüne özgü sınırı ya da gizlenen seçeneği olan bağlar: grup o üründe de seçilebilir kalmalı.
  const itemLinks = await tx.posMenuItemOptionGroup.findMany({
    where: { groupId: { in: ids }, OR: [{ hiddenOptionIds: { isEmpty: false } }, { minSelect: { not: null } }, { maxSelect: { not: null } }] },
    select: { groupId: true, hiddenOptionIds: true, minSelect: true, maxSelect: true, item: { select: { name: true } } },
  });
  // Seçeneğe çevrilen boy grubunda eksi şube farkı kalamaz (ekrandaki kural).
  const leaving = rows.filter((r) => r.kind === 'OPTION').map((r) => groups.get(r.id ?? groupOf.get(r.externalId) ?? '')).flatMap((g) => (g?.kind === 'PORTION' ? [g.id] : []));
  const minus = leaving.length
    ? new Set((await tx.posOptionPrice.findMany({ where: { priceDelta: { lt: 0 }, option: { groupId: { in: leaving }, archivedAt: null }, branch: { archivedAt: null } }, select: { option: { select: { groupId: true } } } })).map((p) => p.option.groupId))
    : new Set<string>();

  const newGroups: { id: string; name: string; prompt: string | null; kind: string; minSelect: number; maxSelect: number | null; allowRepeat: boolean }[] = [];
  const newOptions: (Omit<OptionRow, 'archivedAt' | 'barcode' | 'sourceItemId'> & { groupId: string; saleKey: string })[] = [];
  const changedGroups: ((typeof newGroups)[number] & { archivedAt: Date | null })[] = [];
  const changedOptions: OptionRow[] = [];
  const linkedGroups: CodeRow[] = [];
  const linkedOptions: CodeRow[] = [];
  const toPortion: string[] = [];
  const toOption: string[] = [];
  const audits: AuditEntry[] = [];
  const handled = new Set<string>();
  const now = new Date();

  rows.forEach((r, index) => report.row(index, r.externalId, () => plan(r)));

  function plan(r: ExternalGroup) {
    const known = groupOf.get(r.externalId);
    if (r.id && !groups.has(r.id)) throw new RowFail('GROUP_NOT_FOUND', tmsg('Bu kimlikle seçim grubu yok.'));
    if (r.id && known && known !== r.id) throw new RowFail('EXTERNAL_ID_TAKEN', tmsg('Bu dış kod başka bir seçim grubunda kullanılıyor.'), known);
    const g = groups.get(r.id ?? known ?? '');
    if (!g && r.archived) return 'unchanged';
    if (!g && (!r.name || !r.options?.length)) throw new RowFail('GROUP_FIELDS', tmsg('Yeni seçim grubu için ad ve en az bir seçenek gerekli.'));
    if (g && handled.has(g.id)) throw new RowFail('DUPLICATE', tmsg('Bu seçim grubu istekte birden çok kez var.'), g.id);
    if (g?.archivedAt && r.archived == null) throw new RowFail('GROUP_ARCHIVED', tmsg('Seçim grubu arşivde; açmak için archived: false gönderin.'), g.id);
    if (g?.sourceCategoryId && r.options) throw new RowFail('GROUP_SOURCE', tmsg('Bu grubun seçenekleri bir satış kategorisinden doluyor; seçenek gönderilmez.'), g.id);

    const id = g?.id ?? (randomUUID() as string);
    const before = g && { id, name: g.name, prompt: g.prompt, kind: g.kind, minSelect: g.minSelect, maxSelect: g.maxSelect, allowRepeat: g.allowRepeat };
    const kind = r.kind ?? g?.kind ?? 'OPTION';
    // Boy grubuna çevrilirken gönderilmeyen kural boyun kuralıdır: tam bir seçim.
    const base = r.kind && r.kind !== g?.kind ? undefined : g;
    const rules = normalizeRules(kind, r.minSelect ?? base?.minSelect, r.maxSelect === undefined ? base?.maxSelect : r.maxSelect, r.allowRepeat ?? base?.allowRepeat);
    const after = { id, name: r.name ?? g!.name, prompt: r.prompt === undefined ? (g?.prompt ?? null) : r.prompt || null, ...rules };
    const archivedAt = r.archived == null ? (g?.archivedAt ?? null) : r.archived ? (g?.archivedAt ?? now) : null;

    const o = planOptions(r, g ? g.options : [], new Map((optionCodes.get(id) ?? []).map((c) => [c.externalId, c.target])), g?.id);
    const live = o.final.filter((x) => !x.archivedAt);
    if (live.length > MAX_OPTIONS) throw new RowFail('GROUP_INVALID', tmsg('Bir grupta en çok {max} seçenek olabilir.', { max: MAX_OPTIONS }), g?.id);
    if (g?.sourceCategoryId && kind === 'PORTION') throw new RowFail('GROUP_INVALID', tmsg('Porsiyon (boy) grubu kategoriden doldurulmaz; seçenek grubu seçin.'), g.id);
    if (!archivedAt) {
      rule(g?.id, () => {
        // Türü değişen grubun boy çarpanı ya da seçenek KDV'si aşağıda silinir; burada engel sayılmaz.
        checkGroup(rules, live.map((x) => ({ ...x, taxRateBp: null, multiplierMilli: null })));
        for (const l of itemLinks.filter((x) => x.groupId === id)) {
          checkItemRules({ ...rules, name: after.name, options: live }, { ...l, hiddenOptionIds: l.hiddenOptionIds.filter((x) => live.some((y) => y.id === x)) }, l.item.name);
        }
      });
    }
    if (g && kind === 'OPTION' && minus.has(g.id)) throw new RowFail('GROUP_INVALID', tmsg('Bir şubede eksi fark girilmiş; porsiyonu seçeneğe çevirmeden önce şube fiyatlarını kaldırın.'), g.id);

    // Buradan sonra satır hata vermez.
    handled.add(id);
    if (g && g.kind !== kind) (kind === 'PORTION' ? toPortion : toOption).push(id);
    const relinked = known !== id;
    if (relinked) {
      const old = codeOf.get(id);
      if (old) groupOf.delete(old);
      groupOf.set(r.externalId, id);
      codeOf.set(id, r.externalId);
      linkedGroups.push({ scopeId: businessId, externalId: r.externalId, target: id });
    }
    linkedOptions.push(...o.linked.map((l) => ({ ...l, scopeId: id })));
    newOptions.push(...o.fresh.map(({ archivedAt: _, barcode: __, sourceItemId: ___, ...x }) => ({ ...x, groupId: id, saleKey: optionSaleKey(after.name, x.name) })));
    changedOptions.push(...o.changed.map((c) => c.after));
    const options = [
      ...o.fresh.map((x) => ({ name: x.name, priceDelta: { before: null, after: x.priceDelta } })),
      ...o.changed.map((c) => ({ name: c.after.name, ...fieldChanges(c.before, c.after, [...OPTION_FIELDS]), ...(!c.before.archivedAt !== !c.after.archivedAt ? { archived: { before: !!c.before.archivedAt, after: !!c.after.archivedAt } } : {}) })),
    ];
    if (!before) {
      newGroups.push(after);
      audits.push({ action: 'pos.option_group_created', entityType: 'PosOptionGroup', entityId: id, meta: { name: after.name, kind, ...via(a, r.externalId), options } });
      return 'created';
    }
    const changes = fieldChanges(before, after, [...GROUP_FIELDS]);
    const stateChanged = !g!.archivedAt !== !archivedAt;
    if (Object.keys(changes).length || stateChanged) changedGroups.push({ ...after, archivedAt });
    if (!Object.keys(changes).length && !stateChanged && !options.length && !relinked && !o.linked.length) return 'unchanged';
    audits.push({
      action: stateChanged && archivedAt ? 'pos.option_group_archived' : 'pos.option_group_updated', entityType: 'PosOptionGroup', entityId: id,
      meta: { name: after.name, ...via(a, r.externalId), ...(Object.keys(changes).length ? { changes } : {}), ...(options.length ? { options } : {}) },
    });
    return 'updated';
  }

  if (newGroups.length) {
    let order = ((await tx.posOptionGroup.aggregate({ where: { businessId }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1;
    await tx.posOptionGroup.createMany({ data: newGroups.map((g) => ({ ...g, accountId, businessId, sortOrder: order++, updatedByName: a.name })) });
  }
  if (changedGroups.length) {
    await tx.$executeRaw`
      UPDATE pos_option_groups g SET name = v.name, prompt = v.prompt, kind = v.kind, min_select = v."minSelect", max_select = v."maxSelect", allow_repeat = v."allowRepeat",
        archived_at = v."archivedAt", updated_by_name = ${a.name}, updated_at = ${now}::timestamp
      FROM jsonb_to_recordset(${JSON.stringify(changedGroups)}::jsonb) AS v(id uuid, name text, prompt text, kind text, "minSelect" int, "maxSelect" int, "allowRepeat" boolean, "archivedAt" timestamp)
      WHERE g.id = v.id AND g.account_id = ${accountId}::uuid AND g.business_id = ${businessId}::uuid`;
  }
  if (newOptions.length) await tx.posOption.createMany({ data: newOptions.map((o) => ({ ...o, accountId })) });
  if (changedOptions.length) {
    await tx.$executeRaw`
      UPDATE pos_options o SET name = v.name, price_delta = v."priceDelta", is_default = v."isDefault", active = v.active, sort_order = v."sortOrder", archived_at = v."archivedAt", updated_at = ${now}::timestamp
      FROM jsonb_to_recordset(${JSON.stringify(changedOptions)}::jsonb) AS v(id uuid, name text, "priceDelta" int, "isDefault" boolean, active boolean, "sortOrder" int, "archivedAt" timestamp)
      WHERE o.id = v.id AND o.account_id = ${accountId}::uuid`;
  }
  if (toPortion.length) {
    // Boyda tek seçim vardır ve fiyatı ürününkine katılır: ürüne özgü sınır ve seçenek KDV'si kalmaz.
    await tx.posMenuItemOptionGroup.updateMany({ where: { groupId: { in: toPortion } }, data: { minSelect: null, maxSelect: null } });
    await tx.posOption.updateMany({ where: { groupId: { in: toPortion }, taxRateBp: { not: null } }, data: { taxRateBp: null } });
  }
  if (toOption.length) {
    await tx.posOption.updateMany({ where: { groupId: { in: toOption }, multiplierMilli: { not: null } }, data: { multiplierMilli: null } });
    // Kapatılmış şubenin eksi farkı ekranda görünmez ve kaldırılamaz; şube yeniden açılırsa merkez fiyatıyla başlar.
    await tx.posOptionPrice.deleteMany({ where: { priceDelta: { lt: 0 }, option: { groupId: { in: toOption } } } });
  }
  await saveCodes(tx, accountId, 'GROUP', linkedGroups);
  await saveCodes(tx, accountId, 'OPTION', linkedOptions);
  await auditMany(tx, a, audits);
  return report.result();

  function planOptions(r: ExternalGroup, existing: OptionRow[], byCode: Map<string, string>, groupId: string | undefined) {
    const out = { final: existing, fresh: [] as OptionRow[], changed: [] as { before: OptionRow; after: OptionRow }[], linked: [] as { externalId: string; target: string }[] };
    if (!r.options) return out;
    const coded = new Set(byCode.values());
    const used = new Set<string>();
    const seen = new Set<string>();
    const next = new Map(existing.map((o) => [o.id, o]));
    r.options.forEach((o, sortOrder) => {
      if (seen.has(o.externalId)) throw new RowFail('DUPLICATE', tmsg('"{kod}" dış kodlu seçenek grupta iki kez var.', { kod: o.externalId }), groupId);
      seen.add(o.externalId);
      // Ekrandan eklenmiş aynı adlı seçenek dış koda bağlanır; ikincisi açılmaz (grupta ad tekildir).
      const known = byCode.get(o.externalId);
      const cur = (known && next.get(known)) || existing.find((x) => !x.archivedAt && !coded.has(x.id) && !used.has(x.id) && o.name && normKey(x.name) === normKey(o.name));
      if (!cur && !o.name) throw new RowFail('GROUP_FIELDS', tmsg('Yeni seçenek için ad gerekli ("{kod}").', { kod: o.externalId }), groupId);
      if (cur?.archivedAt && lostBarcodes.has(cur.id)) throw new RowFail('BARCODE_TAKEN', tmsg('{barcode} barkodu {where} kullanılıyor; bir barkod tek ürünü gösterir.', { barcode: cur.barcode, where: lostBarcodes.get(cur.id) }), groupId);
      const row: OptionRow = {
        id: cur?.id ?? randomUUID(),
        name: o.name ?? cur!.name,
        priceDelta: o.price == null ? (cur?.priceDelta ?? 0) : toMinor(o.price),
        isDefault: o.isDefault ?? cur?.isDefault ?? false,
        active: o.active ?? cur?.active ?? true,
        sortOrder,
        archivedAt: null,
        barcode: cur?.barcode ?? null,
        sourceItemId: cur?.sourceItemId ?? null,
      };
      used.add(row.id);
      next.set(row.id, row);
      if (!cur) out.fresh.push(row);
      else if (cur.archivedAt || OPTION_FIELDS.some((k) => cur[k] !== row[k])) out.changed.push({ before: cur, after: row });
      if (known !== row.id) out.linked.push({ externalId: o.externalId, target: row.id });
    });
    for (const x of existing) {
      if (!coded.has(x.id) || used.has(x.id) || x.archivedAt) continue;
      const row = { ...x, archivedAt: now };
      next.set(x.id, row);
      out.changed.push({ before: x, after: row });
    }
    out.final = [...next.values()];
    return out;
  }
}
