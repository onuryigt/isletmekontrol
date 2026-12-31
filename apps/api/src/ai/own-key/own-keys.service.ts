/**
 * Müşterinin kendi yapay zekâ anahtarı (Kardo üstünlük turu, ai ekibi).
 *
 * Akış: yönetici sağlayıcı seçer, anahtarı ve modeli girer; anahtar mühürlenip
 * kaydedilir ve hemen ücretsiz sınanır (modelin bilgisi istenir, jeton
 * harcanmaz). Sınamadan geçen anahtar "kullan" denince etkinleşir; etkin
 * anahtar asistanın serbest sorularını, belge okumayı, vardiya açıklamasını ve
 * fatura okumayı taşır. Bu işler yapay zekâ kredisi düşmez; ücreti sağlayıcı
 * alır. Hazır sorular zaten sağlayıcısız ve ücretsizdir.
 *
 * Etkin anahtar sağlayıcıda reddedilirse sessizce platform kredisine
 * düşülmez: istek açık bir hatayla durur, durum ekranda görünür.
 */
import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { memberAccesses } from '../../notifications/recipients';
import { NotificationsService } from '../../notifications/notifications.service';
import { creditPeriod } from '../credits';
import { openConnectionSecret, sealConnectionSecret, secretHint } from '../../pos-hub/secret';
import { type Effort, EFFORTS } from './effort';
import { modelClosing, modelPrice, PRICE_URL, PRICES_READ_ON, requestPrice, topPrice } from './model-facts';
import {
  ERROR_TEXT,
  fetchTransport,
  HttpTransport,
  MODEL_ID,
  OWN_KEY_PROVIDERS,
  OwnKeyClient,
  OwnKeyError,
  OwnKeyProvider,
  OwnKeyStatus,
  PROVIDER_INFO,
  statusForError,
} from './providers';
import { tmsg } from '../../i18n/msg';
import { labelText } from '../../i18n/label-text';

type Row = NonNullable<Awaited<ReturnType<Tx['aiOwnKey']['findFirst']>>>;

const context = (accountId: string, provider: OwnKeyProvider) => `ai-own-key:v1:${accountId}:${provider}`;

export const STATUS_LABEL: Record<OwnKeyStatus, string> = {
  UNTESTED: 'Sınanmadı',
  OK: 'Çalışıyor',
  INVALID_KEY: 'Anahtar reddedildi',
  MODEL_NOT_FOUND: 'Model kullanılamıyor',
  RATE_LIMITED: 'Kota doldu',
  PROVIDER_ERROR: 'Sağlayıcı hatası',
  UNREACHABLE: 'Bağlanılamadı',
};

export interface SaveOwnKeyInput {
  apiKey?: string;
  model: string;
  activate?: boolean;
  /** Görev başına model; verilirse tümüyle yerine geçer, boş değer görevi ana modele bırakır. */
  taskModels?: Partial<Record<OwnKeyTask, string | null>>;
  /** Görev başına düşünme derinliği; verilirse tümüyle yerine geçer, boş değer varsayılanı bırakır. */
  taskEfforts?: Partial<Record<OwnKeyTask, string | null>>;
}

/** Kendi anahtarda ayrı model seçilebilen görevler. */
export const OWN_KEY_TASKS = ['ASSISTANT', 'INVOICE_READ', 'SHIFT_EXPLAIN'] as const;
export type OwnKeyTask = (typeof OWN_KEY_TASKS)[number];
export type TaskModels = Partial<Record<OwnKeyTask, string>>;

/** Kayıttaki görev modelleri; bilinmeyen ya da bozuk değerler atlanır. */
export function taskModelsOf(raw: unknown): TaskModels {
  const out: TaskModels = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const t of OWN_KEY_TASKS) {
    const v = (raw as Record<string, unknown>)[t];
    if (typeof v === 'string' && MODEL_ID.test(v)) out[t] = v;
  }
  return out;
}

export type TaskEfforts = Partial<Record<OwnKeyTask, Effort>>;
const isEffort = (v: unknown): v is Effort => (EFFORTS as readonly unknown[]).includes(v);

/** Kayıttaki görev derinlikleri; bilinmeyen ya da bozuk değerler atlanır. */
export function taskEffortsOf(raw: unknown): TaskEfforts {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(OWN_KEY_TASKS.flatMap((t) => (isEffort(v[t]) ? [[t, v[t]]] : [])));
}

/** Bu anahtarın kullandığı ayrı modeller: ana model önce. */
export function modelsOfRow(model: string, tasks: TaskModels): string[] {
  return [...new Set([model, ...OWN_KEY_TASKS.map((t) => tasks[t]).filter((m): m is string => !!m)])];
}

/** Sohbette ana modelden başka seçilebilen modeller; bozuk değer atlanır. */
export function chatModelsOf(raw: unknown): string[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((m): m is string => typeof m === 'string' && MODEL_ID.test(m)))].slice(0, MAX_CHAT_MODELS) : [];
}
export const MAX_CHAT_MODELS = 8;
/** Soru işi model adını bu uzunlukta saklar. */
const CHAT_MODEL_LENGTH = 60;

/** Sohbetin model listesi: asistanın modeli önce, sonra yöneticinin eklediği modeller. */
export const chatChoices = (r: { model: string; taskModels: unknown; chatModels: unknown }): string[] => [...new Set([taskModelsOf(r.taskModels).ASSISTANT ?? r.model, ...chatModelsOf(r.chatModels)])];

/** Karşılaştırmada süre bu kadar günün yanıtlarından ölçülür. */
export const TIMING_DAYS = 90;

/** Tavan ayarı: dolar (ondalık) ve milyon birim fiyatı; null tavanı kaldırır. */
export interface OwnKeyCapInput {
  monthlyCapUsd: number | null;
  inputPricePerMillionUsd?: number | null;
  outputPricePerMillionUsd?: number | null;
  warnPercent?: number;
}

/** Bir isteğin tahmini maliyeti (mikro dolar): birim × sent fiyatı / 100. */
export function spendMicros(input: number, output: number, inputPriceCents: number, outputPriceCents: number): number {
  return Math.round((Math.max(0, input) * inputPriceCents + Math.max(0, output) * outputPriceCents) / 100);
}

/**
 * Yanıtlayan modelin bu istekteki fiyatı (sent). Yöneticinin yazdığı fiyat ana modelindir; öteki
 * modeller sağlayıcının liste fiyatıyla sayılır. Listede de yoksa (tavandan önce eklenmiş model)
 * bilinen en yüksek fiyat alınır: tavan eksik değil fazla sayar.
 */
export function priceOf(r: { provider: string; model: string; inputPriceCents: number; outputPriceCents: number }, model: string, input: number): { input: number; output: number } {
  const provider = r.provider as OwnKeyProvider;
  const list = modelPrice(provider, model);
  const now = list && requestPrice(list, input);
  if (model === r.model) {
    // Uzun istekte liste fiyatı ne kadar artıyorsa yazılan fiyat da o kadar artar.
    const step = (long: number, short: number) => (short > 0 ? long / short : 1);
    return { input: r.inputPriceCents * (now ? step(now.inputUsd, list.inputUsd) : 1), output: r.outputPriceCents * (now ? step(now.outputUsd, list.outputUsd) : 1) };
  }
  if (now) return { input: now.inputUsd * 100, output: now.outputUsd * 100 };
  const top = topPrice(provider);
  return { input: Math.max(r.inputPriceCents, top.inputUsd * 100), output: Math.max(r.outputPriceCents, top.outputUsd * 100) };
}

/** Tavan açıkken fiyatı bilinmeyen modelin harcaması sayılamaz. */
function assertPriced(provider: OwnKeyProvider, models: string[]) {
  const unknown = models.find((m) => !modelPrice(provider, m));
  if (unknown) throw new BadRequestException(tmsg('{model} modelinin liste fiyatı bilinmiyor, bu yüzden harcaması tavana sayılamaz. Fiyatı bilinen bir model seçin ya da aylık tavanı kaldırın.', { model: unknown }));
}

/** Bu ayın harcaması (ay değiştiyse 0). */
export function spendThisMonth(r: { spendPeriod: string | null; spendMicros: bigint | number }, now: Date): number {
  return r.spendPeriod === creditPeriod(now) ? Number(r.spendMicros) : 0;
}

/** Ekranın gördüğü tavan özeti. */
function capView(r: Row | undefined, now: Date) {
  if (!r) return null;
  const spent = spendThisMonth(r, now);
  const cap = r.monthlyCapCents;
  return {
    monthlyCapUsd: cap === null ? null : cap / 100,
    inputPricePerMillionUsd: r.inputPriceCents === null ? null : r.inputPriceCents / 100,
    outputPricePerMillionUsd: r.outputPriceCents === null ? null : r.outputPriceCents / 100,
    warnPercent: r.capWarnPercent,
    period: creditPeriod(now),
    spentUsd: Math.round(spent / 10_000) / 100,
    percent: cap ? Math.min(999, Math.floor((spent / (cap * 10_000)) * 100)) : null,
    reached: cap !== null && spent >= cap * 10_000,
  };
}

/** Önerilen modeller, isteğin diliyle. */
const suggested = (provider: OwnKeyProvider) => PROVIDER_INFO[provider].suggestions.map((s) => ({ ...s, label: labelText(s.label) ?? s.label, note: labelText(s.note) ?? s.note }));

/** Ekranın gördüğü biçim: anahtarın kendisi hiçbir zaman dönmez. */
function view(provider: OwnKeyProvider, r: Row | undefined, now: Date = new Date()) {
  const info = PROVIDER_INFO[provider];
  const base = {
    provider,
    label: info.label,
    keyUrl: info.keyUrl,
    modelsUrl: info.modelsUrl,
    keyPlaceholder: info.keyPlaceholder,
    defaultModel: info.defaultModel,
    suggestions: suggested(provider),
    maxChatModels: MAX_CHAT_MODELS,
    readsPdf: info.readsPdf,
  };
  if (!r) return { ...base, configured: false as const, hint: null, model: null, taskModels: {} as TaskModels, taskEfforts: {} as TaskEfforts, chatModels: [] as string[], closing: [], active: false, status: null, statusLabel: 'Yapılandırılmadı', checkedAt: null, lastUsedAt: null, requestCount: 0, errorCount: 0, inputUnits: 0, outputUnits: 0, lastError: null, cap: null };
  const status = r.status as OwnKeyStatus;
  return {
    ...base,
    configured: true as const,
    hint: r.hint,
    model: r.model,
    taskModels: taskModelsOf(r.taskModels),
    taskEfforts: taskEffortsOf(r.taskEfforts),
    chatModels: chatModelsOf(r.chatModels),
    /** Kullanılan modellerden sağlayıcının kapattığı ya da kapatacağını duyurduğu. */
    closing: [...new Set([...modelsOfRow(r.model, taskModelsOf(r.taskModels)), ...chatModelsOf(r.chatModels)])].flatMap((m) => modelClosing(provider, m, now) ?? []),
    active: r.active,
    status,
    statusLabel: labelText(STATUS_LABEL[status]) ?? status,
    checkedAt: r.checkedAt,
    lastUsedAt: r.lastUsedAt,
    requestCount: r.requestCount,
    errorCount: r.errorCount,
    inputUnits: Number(r.inputUnits),
    outputUnits: Number(r.outputUnits),
    lastError: r.lastErrorCode ? { code: r.lastErrorCode, message: ERROR_TEXT[r.lastErrorCode as keyof typeof ERROR_TEXT] ?? r.lastErrorCode, at: r.lastErrorAt } : null,
    cap: capView(r, now),
  };
}

/** Bu durumdaki öteki anahtarın modeli sohbette gösterilmez; geçici hata (kota, bağlantı) gizlemez. */
const UNUSABLE: OwnKeyStatus[] = ['INVALID_KEY', 'UNTESTED'];

export interface OwnKeyInfo {
  provider: OwnKeyProvider;
  label: string;
  model: string;
  status: OwnKeyStatus;
  statusLabel: string;
  assistantModel: string;
  chatModels: string[];
  effort: Effort | null;
  /** Etkin anahtarın yanında sohbette modeli seçilebilen sağlayıcılar. */
  others: { provider: OwnKeyProvider; label: string; chatModels: string[]; effort: Effort | null }[];
}

/** Asistanın kullanacağı etkin anahtar. */
export interface OwnKeyRoute {
  /** Anahtar satırı; kullanım bu satıra yazılır. */
  id: string;
  provider: OwnKeyProvider;
  label: string;
  model: string;
  client: OwnKeyClient;
  /** Görevin modeli hata verirse denenecek ana model; ikisi aynıysa yok. */
  spare?: OwnKeyRoute;
  /** Görev için seçilen düşünme derinliği. */
  effort?: Effort;
}

@Injectable()
export class OwnKeysService {
  /** Testler sahte taşıyıcıyla değiştirir. */
  transport: HttpTransport = fetchTransport;
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private parse(provider: string): OwnKeyProvider {
    if (!(OWN_KEY_PROVIDERS as readonly string[]).includes(provider)) throw new NotFoundException('Sağlayıcı bulunamadı.');
    return provider as OwnKeyProvider;
  }

  private client(r: Row, model = r.model): OwnKeyClient {
    const provider = r.provider as OwnKeyProvider;
    let key: string;
    try {
      key = openConnectionSecret<string>(context(r.accountId, provider), r.sealed);
    } catch {
      throw new ConflictException('Kayıtlı anahtar açılamadı. Anahtarı yeniden girin.');
    }
    return new OwnKeyClient(provider, key, model, this.transport);
  }

  async list(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.aiOwnKey.findMany({ where: { accountId: access.accountId } });
      const now = this.now();
      const providers = OWN_KEY_PROVIDERS.map((p) => view(p, rows.find((r) => r.provider === p), now));
      const active = providers.find((p) => p.active) ?? null;
      return { providers, active: active ? { provider: active.provider, label: active.label, model: active.model, status: active.status } : null };
    });
  }

  /** Kaydet: yeni anahtar mühürlenir; anahtar ya da model değiştiyse hemen sınanır. */
  async save(access: Access, providerRaw: string, input: SaveOwnKeyInput) {
    const provider = this.parse(providerRaw);
    const info = PROVIDER_INFO[provider];
    const model = input.model.trim();
    if (!MODEL_ID.test(model)) throw new BadRequestException('Model adı yalnız harf, rakam, nokta, iki nokta, tire ve alt çizgi içerebilir.');
    let tasks: TaskModels | undefined;
    if (input.taskModels) {
      tasks = {};
      for (const [k, v] of Object.entries(input.taskModels)) {
        if (!(OWN_KEY_TASKS as readonly string[]).includes(k)) throw new BadRequestException('Bilinmeyen görev.');
        const m = (v ?? '').trim();
        if (!m || m === model) continue;
        if (!MODEL_ID.test(m)) throw new BadRequestException('Model adı yalnız harf, rakam, nokta, iki nokta, tire ve alt çizgi içerebilir.');
        tasks[k as OwnKeyTask] = m;
      }
    }
    let efforts: TaskEfforts | undefined;
    if (input.taskEfforts) {
      for (const [k, v] of Object.entries(input.taskEfforts)) {
        if (!(OWN_KEY_TASKS as readonly string[]).includes(k)) throw new BadRequestException('Bilinmeyen görev.');
        if (v && !isEffort(v)) throw new BadRequestException('Bu derinlik seçilen modelde yok.');
      }
      efforts = taskEffortsOf(input.taskEfforts);
    }
    const apiKey = input.apiKey?.trim();
    if (apiKey !== undefined && apiKey !== '' && !info.keyPattern.test(apiKey)) {
      throw new BadRequestException(tmsg('Bu bir {saglayici} anahtarına benzemiyor. Anahtar "{onek}" ile başlamalı.', { saglayici: info.label, onek: info.keyPlaceholder }));
    }
    const changed = await this.db.run(access, async (tx) => {
      const prev = await tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } });
      if (!prev && !apiKey) throw new BadRequestException('Anahtarı girin.');
      const keyChanged = !!apiKey;
      const prevTasks = taskModelsOf(prev?.taskModels);
      const tasksChanged = tasks !== undefined && JSON.stringify(tasks) !== JSON.stringify(prevTasks);
      const modelChanged = !prev || prev.model !== model || tasksChanged;
      const capped = !!prev && prev.monthlyCapCents !== null;
      // Yazılan fiyat eski ana modelindi; tavan yeni modelin fiyatıyla sürer.
      const repriced = capped && prev.model !== model;
      if (capped && (repriced || tasksChanged)) {
        const next = tasks ?? prevTasks;
        assertPriced(provider, [...(repriced ? [model] : []), ...OWN_KEY_TASKS.flatMap((t) => (next[t] && next[t] !== model && next[t] !== prevTasks[t] ? [next[t]] : []))]);
      }
      const price = repriced ? modelPrice(provider, model)! : null;
      const data = {
        model,
        ...(price ? { inputPriceCents: Math.round(price.inputUsd * 100), outputPriceCents: Math.round(price.outputUsd * 100) } : {}),
        ...(tasks !== undefined ? { taskModels: tasks } : {}),
        ...(efforts !== undefined ? { taskEfforts: efforts } : {}),
        ...(keyChanged ? { sealed: sealConnectionSecret(context(access.accountId, provider), apiKey), hint: secretHint(apiKey)! } : {}),
        ...(keyChanged || modelChanged ? { status: 'UNTESTED', checkedAt: null, lastErrorCode: null, lastErrorAt: null } : {}),
      };
      const row = prev
        ? await tx.aiOwnKey.update({ where: { id: prev.id }, data })
        : await tx.aiOwnKey.create({ data: { ...data, sealed: data.sealed!, hint: data.hint!, accountId: access.accountId, provider, createdById: access.membershipId } });
      await audit(tx, access, {
        action: 'ai.own_key_saved',
        entityType: 'AI_OWN_KEY',
        entityId: row.id,
        meta: { provider, model, keyChanged, modelChanged, ...(tasks !== undefined ? { taskModels: tasks } : {}), ...(efforts !== undefined ? { taskEfforts: efforts } : {}) },
      });
      return keyChanged || modelChanged;
    });
    if (changed) await this.test(access, provider, false);
    if (input.activate) {
      // Sınamadan geçmediyse kayıt yine de tutulur; durum ekranda görünür, etkinleşmez.
      try {
        await this.activate(access, provider);
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
      }
    }
    return this.list(access);
  }

  /**
   * u-ai: aylık harcama tavanı. Maliyet, sağlayıcının saydığı birimler ve
   * yöneticinin girdiği milyon birim fiyatıyla tahmin edilir; tavan dolunca
   * istek sağlayıcıya gitmeden durur (sessizce platform kredisine düşülmez).
   */
  async setCap(access: Access, providerRaw: string, input: OwnKeyCapInput) {
    const provider = this.parse(providerRaw);
    const cents = (v: number | null | undefined, max: number) => {
      if (v === null || v === undefined) return null;
      if (!Number.isFinite(v) || v < 0 || v > max) throw new BadRequestException('Tutar geçersiz.');
      return Math.round(v * 100);
    };
    const cap = cents(input.monthlyCapUsd, 1_000_000);
    if (cap === 0) throw new BadRequestException('Tavan sıfırdan büyük olmalı; tavanı kaldırmak için boş bırakın.');
    const inPrice = cents(input.inputPricePerMillionUsd, 10_000);
    const outPrice = cents(input.outputPricePerMillionUsd, 10_000);
    if (cap !== null && (inPrice === null || outPrice === null)) {
      throw new BadRequestException('Tavan için sağlayıcının milyon girdi ve çıktı birimi fiyatını girin (sağlayıcının fiyat sayfasında yazar).');
    }
    const warn = input.warnPercent ?? 80;
    if (!Number.isInteger(warn) || warn < 1 || warn > 99) throw new BadRequestException('Uyarı yüzdesi 1 ile 99 arasında olmalı.');
    await this.db.run(access, async (tx) => {
      const row = await tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } });
      if (!row) throw new NotFoundException('Bu sağlayıcı için kayıtlı anahtar yok.');
      if (cap !== null) assertPriced(provider, [...modelsOfRow(row.model, taskModelsOf(row.taskModels)), ...chatModelsOf(row.chatModels)].filter((m) => m !== row.model));
      await tx.aiOwnKey.update({
        where: { id: row.id },
        // Tavan değişince bu ayın uyarısı yeniden gönderilebilir.
        data: { monthlyCapCents: cap, inputPriceCents: inPrice, outputPriceCents: outPrice, capWarnPercent: warn, capWarned: null },
      });
      await audit(tx, access, {
        action: 'ai.own_key_cap_set',
        entityType: 'AI_OWN_KEY',
        entityId: row.id,
        meta: { provider, before: { cap: row.monthlyCapCents, input: row.inputPriceCents, output: row.outputPriceCents, warn: row.capWarnPercent }, after: { cap, input: inPrice, output: outPrice, warn } },
      });
    });
    return this.list(access);
  }

  /** Ücretsiz sınama: anahtar geçerli ve model erişilebilir mi. */
  async test(access: Access, providerRaw: string, withAudit = true) {
    const provider = this.parse(providerRaw);
    const row = await this.db.run(access, (tx) => tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } }));
    if (!row) throw new NotFoundException('Bu sağlayıcı için kayıtlı anahtar yok.');
    let status: OwnKeyStatus = 'OK';
    let failedModel: string | null = null;
    // Görevlere ayrı model seçildiyse her biri sınanır; ilk hata durumu belirler.
    for (const m of modelsOfRow(row.model, taskModelsOf(row.taskModels))) {
      try {
        await this.client(row, m).check();
      } catch (e) {
        if (!(e instanceof OwnKeyError)) throw e;
        status = statusForError(e.code) ?? 'PROVIDER_ERROR';
        failedModel = m;
        break;
      }
    }
    const now = this.now();
    await this.db.run(access, async (tx) => {
      // Sınama sürerken anahtar değiştiyse eski sonucu yazma.
      const current = await tx.aiOwnKey.findUnique({ where: { id: row.id } });
      if (!current || current.sealed !== row.sealed || current.model !== row.model || JSON.stringify(current.taskModels) !== JSON.stringify(row.taskModels)) return;
      await tx.aiOwnKey.update({
        where: { id: row.id },
        data: { status, checkedAt: now, ...(status === 'OK' ? {} : { lastErrorCode: status, lastErrorAt: now }) },
      });
      if (withAudit) await audit(tx, access, { action: 'ai.own_key_tested', entityType: 'AI_OWN_KEY', entityId: row.id, meta: { provider, model: row.model, status, ...(failedModel && failedModel !== row.model ? { failedModel } : {}) } });
    });
    return { ok: status === 'OK', status, statusLabel: labelText(STATUS_LABEL[status]), message: status === 'OK' ? 'Anahtar ve model çalışıyor.' : `${ERROR_TEXT[status as keyof typeof ERROR_TEXT]}${failedModel && failedModel !== row.model ? ` (${failedModel})` : ''}`, failedModel };
  }

  /** Anahtarın erişebildiği güncel sohbet modelleri (sağlayıcıdan). */
  async models(access: Access, providerRaw: string) {
    const provider = this.parse(providerRaw);
    const row = await this.db.run(access, (tx) => tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } }));
    if (!row) throw new NotFoundException('Önce bu sağlayıcı için anahtar kaydedin.');
    try {
      return { models: await this.client(row).listModels() };
    } catch (e) {
      if (e instanceof OwnKeyError) throw new HttpException({ statusCode: HttpStatus.BAD_GATEWAY, code: `AI_OWN_KEY_${e.code}`, message: e.message }, HttpStatus.BAD_GATEWAY);
      throw e;
    }
  }

  /**
   * Sohbette seçilebilen modeller. Listeye yeni giren her model kaydedilmeden
   * sınanır: anahtarın açamadığı model listeye girmez, çalışan anahtar bozulmaz.
   * Yalnız fark gönderilir: aynı anda çalışan iki yönetici birbirinin seçimini geri almaz.
   */
  async setChatModels(access: Access, providerRaw: string, input: { add?: string[]; remove?: string[] }) {
    const provider = this.parse(providerRaw);
    const clean = (list: string[] = []) => [...new Set(list.map((m) => m.trim()).filter(Boolean))];
    const remove = clean(input.remove);
    const add = clean(input.add).filter((m) => !remove.includes(m));
    if (add.some((m) => !MODEL_ID.test(m) || m.length > CHAT_MODEL_LENGTH)) throw new BadRequestException('Model adı yalnız harf, rakam, nokta, iki nokta, tire ve alt çizgi içerebilir.');
    const next = (current: string[]) => {
      const list = [...new Set([...current.filter((m) => !remove.includes(m)), ...add])];
      if (list.length > MAX_CHAT_MODELS) throw new BadRequestException(tmsg('Sohbete en çok {n} model eklenebilir.', { n: MAX_CHAT_MODELS }));
      return list;
    };
    const row = await this.db.run(access, (tx) => tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } }));
    if (!row) throw new NotFoundException('Bu sağlayıcı için kayıtlı anahtar yok.');
    const known = chatModelsOf(row.chatModels);
    next(known);
    const fresh = add.filter((m) => !known.includes(m));
    if (row.monthlyCapCents !== null) assertPriced(provider, fresh.filter((m) => m !== row.model));
    for (const model of fresh) {
      try {
        await this.client(row, model).check();
      } catch (e) {
        if (!(e instanceof OwnKeyError)) throw e;
        throw new BadRequestException(tmsg('{model} eklenemedi: {hata}', { model, hata: e.message }));
      }
    }
    await this.db.run(access, async (tx) => {
      await tx.$queryRaw`SELECT id FROM ai_own_keys WHERE id = ${row.id}::uuid FOR UPDATE`;
      const current = await tx.aiOwnKey.findUnique({ where: { id: row.id } });
      // Sınama sürerken anahtar değiştiyse liste eski anahtara göre yazılmaz.
      if (!current || current.sealed !== row.sealed) throw new ConflictException('Anahtar bu sırada değişti. Yeniden deneyin.');
      if (current.monthlyCapCents !== null) assertPriced(provider, fresh.filter((m) => m !== current.model));
      const before = chatModelsOf(current.chatModels);
      const after = next(before);
      await tx.aiOwnKey.update({ where: { id: row.id }, data: { chatModels: after } });
      await audit(tx, access, { action: 'ai.own_key_chat_models_set', entityType: 'AI_OWN_KEY', entityId: row.id, meta: { provider, before, after } });
    });
    return this.list(access);
  }

  /**
   * Model karşılaştırması: önerilen, kullanılan ve bu işletmede ölçülmüş modeller.
   * Süre ortancadır: tek uzun yanıt sonucu değiştirmez.
   */
  async comparison(access: Access) {
    const now = this.now();
    const since = new Date(now.getTime() - TIMING_DAYS * 86_400_000);
    return this.db.run(access, async (tx) => {
      const rows = await tx.aiOwnKey.findMany({ where: { accountId: access.accountId } });
      const chat = await tx.$queryRaw<{ provider: string; model: string; ms: number; n: number }[]>`
        SELECT provider, model, percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms)::float8 AS ms, count(*)::int AS n
        FROM ai_messages
        WHERE account_id = ${access.accountId}::uuid AND role = 'ASSISTANT' AND created_at >= ${since}
          AND provider IS NOT NULL AND model IS NOT NULL AND duration_ms > 0
        GROUP BY provider, model`;
      const invoice = await tx.$queryRaw<{ provider: string; model: string; ms: number; n: number }[]>`
        SELECT draft->>'readerProvider' AS provider, draft->>'readerModel' AS model,
          percentile_cont(0.5) WITHIN GROUP (ORDER BY (draft->>'readerMs')::float8)::float8 AS ms, count(*)::int AS n
        FROM invoice_read_items
        WHERE account_id = ${access.accountId}::uuid AND read_at >= ${since}
          AND jsonb_typeof(draft->'readerMs') = 'number' AND draft->>'readerProvider' IS NOT NULL AND draft->>'readerModel' IS NOT NULL
        GROUP BY 1, 2`;
      const timing = (list: typeof chat, provider: string, model: string) => {
        const t = list.find((r) => r.provider === provider && r.model === model);
        return t ? { medianMs: Math.round(t.ms), count: t.n } : null;
      };
      return {
        days: TIMING_DAYS,
        pricesReadOn: PRICES_READ_ON,
        providers: OWN_KEY_PROVIDERS.map((provider) => {
          const info = PROVIDER_INFO[provider];
          const suggestions = suggested(provider);
          const row = rows.find((r) => r.provider === provider);
          const used = row ? [...modelsOfRow(row.model, taskModelsOf(row.taskModels)), ...chatModelsOf(row.chatModels)] : [];
          const measured = [...chat, ...invoice].filter((t) => t.provider === provider).map((t) => t.model);
          return {
            provider,
            label: info.label,
            priceUrl: PRICE_URL[provider],
            defaultModel: info.defaultModel,
            models: [...new Set([...suggestions.map((s) => s.id), ...used, ...measured])].map((id) => {
              const s = suggestions.find((x) => x.id === id);
              return { id, label: s?.label ?? id, cost: s?.cost ?? null, note: s?.note ?? null, price: modelPrice(provider, id), chat: timing(chat, provider, id), invoice: timing(invoice, provider, id), closing: modelClosing(provider, id, now) };
            }),
          };
        }),
      };
    });
  }

  /** Bu anahtarı kullan: yalnız sınamadan geçmiş anahtar etkinleşir; öteki anahtar bırakılır. */
  async activate(access: Access, providerRaw: string) {
    const provider = this.parse(providerRaw);
    await this.db.run(access, async (tx) => {
      const row = await tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } });
      if (!row) throw new NotFoundException('Bu sağlayıcı için kayıtlı anahtar yok.');
      if (row.status !== 'OK') throw new ConflictException('Anahtar sınamadan geçmedi. Önce "Sına" ile anahtarı ve modeli doğrulayın.');
      if (row.active) return;
      await tx.aiOwnKey.updateMany({ where: { accountId: access.accountId, active: true }, data: { active: false } });
      await tx.aiOwnKey.update({ where: { id: row.id }, data: { active: true } });
      await audit(tx, access, { action: 'ai.own_key_activated', entityType: 'AI_OWN_KEY', entityId: row.id, meta: { provider, model: row.model } });
    });
    return this.list(access);
  }

  /** Kendi anahtarı bırak: işler yeniden platform kredisiyle çalışır. Anahtar silinmez. */
  async deactivate(access: Access) {
    await this.db.run(access, async (tx) => {
      const rows = await tx.aiOwnKey.findMany({ where: { accountId: access.accountId, active: true } });
      if (!rows.length) return;
      await tx.aiOwnKey.updateMany({ where: { accountId: access.accountId, active: true }, data: { active: false } });
      await audit(tx, access, { action: 'ai.own_key_deactivated', entityType: 'AI_OWN_KEY', entityId: rows[0]!.id, meta: { provider: rows[0]!.provider } });
    });
    return this.list(access);
  }

  /** Kaldır: mühürlü anahtar veritabanından silinir; geri alınamaz. */
  async remove(access: Access, providerRaw: string) {
    const provider = this.parse(providerRaw);
    await this.db.run(access, async (tx) => {
      const row = await tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } });
      if (!row) throw new NotFoundException('Bu sağlayıcı için kayıtlı anahtar yok.');
      await tx.aiOwnKey.delete({ where: { id: row.id } });
      await audit(tx, access, { action: 'ai.own_key_removed', entityType: 'AI_OWN_KEY', entityId: row.id, meta: { provider, wasActive: row.active } });
    });
    return this.list(access);
  }

  // -------------------------------------------------------------------------
  // Asistanın kullandığı yol
  // -------------------------------------------------------------------------

  /** Hesabın anahtarları: etkin olan ve sohbete model eklenmiş öteki sağlayıcılar. Etkin anahtar yoksa null. */
  private async rows(access: Access): Promise<{ active: Row; others: Row[] } | null> {
    const rows = await this.db.run(access, (tx) => tx.aiOwnKey.findMany({ where: { accountId: access.accountId } }));
    const active = rows.find((r) => r.active);
    if (!active) return null;
    const others = OWN_KEY_PROVIDERS.flatMap((p) => rows.filter((r) => r.provider === p && !r.active && !UNUSABLE.includes(r.status as OwnKeyStatus) && chatModelsOf(r.chatModels).length > 0));
    return { active, others };
  }

  /** Etkin anahtarın özeti (anahtar açılmaz); genel bakış ve durum için. `others`: sohbette modeli seçilebilen öteki sağlayıcılar. */
  async activeInfo(access: Access): Promise<OwnKeyInfo | null> {
    const found = await this.rows(access);
    if (!found) return null;
    const row = found.active;
    const provider = row.provider as OwnKeyProvider;
    const status = row.status as OwnKeyStatus;
    const effortOf = (r: Row) => taskEffortsOf(r.taskEfforts).ASSISTANT ?? null;
    return {
      provider, label: PROVIDER_INFO[provider].label, model: row.model, status, statusLabel: labelText(STATUS_LABEL[status]) ?? status,
      assistantModel: taskModelsOf(row.taskModels).ASSISTANT ?? row.model, chatModels: chatChoices(row), effort: effortOf(row),
      others: found.others.map((r) => ({ provider: r.provider as OwnKeyProvider, label: PROVIDER_INFO[r.provider as OwnKeyProvider].label, chatModels: chatModelsOf(r.chatModels), effort: effortOf(r) })),
    };
  }

  /**
   * Hesabın etkin anahtarı; yoksa null (platform sağlayıcısı ve kredi). `wanted` kişinin
   * sohbette seçtiği model: yönetici sohbete açmadıysa sayılmaz, asistanın modeli yanıtlar.
   * Seçilen model öteki sağlayıcınınsa onun anahtarıyla gider, yanıt alınamazsa etkin anahtar dener.
   */
  async route(access: Access, task?: OwnKeyTask, wanted?: string | null): Promise<OwnKeyRoute | null> {
    const found = await this.rows(access);
    if (!found) return null;
    const row = found.active;
    const at = (r: Row, m: string): OwnKeyRoute => {
      const provider = r.provider as OwnKeyProvider;
      const effort = task && taskEffortsOf(r.taskEfforts)[task];
      return { ...(effort ? { effort } : {}), id: r.id, provider, label: PROVIDER_INFO[provider].label, model: m, client: this.client(r, m) };
    };
    // Göreve ayrı model seçildiyse o, yoksa anahtarın ana modeli.
    const usual = (task && taskModelsOf(row.taskModels)[task]) || row.model;
    const listed = !!wanted && chatChoices(row).includes(wanted);
    const other = wanted && !listed ? found.others.find((r) => chatModelsOf(r.chatModels).includes(wanted)) : undefined;
    if (other) return { ...at(other, wanted!), spare: at(row, usual) };
    const model = listed ? wanted : usual;
    return { ...at(row, model), ...(model !== usual ? { spare: at(row, usual) } : model !== row.model ? { spare: at(row, row.model) } : {}) };
  }

  /** İsteği çalıştırır, kullanımı ya da hatayı anahtarın satırına yazar. `started`: başlamış sorunun sonraki isteği, tavan dolsa da tamamlanır. */
  async run<T>(access: Access, route: OwnKeyRoute, work: () => Promise<T & { inputUnits?: number; outputUnits?: number }>, started = false): Promise<T> {
    if (!started) await this.assertUnderCap(access, route);
    try {
      const out = await work();
      await this.record(access, route, { input: out.inputUnits ?? 0, output: out.outputUnits ?? 0 });
      return out;
    } catch (e) {
      if (e instanceof OwnKeyError) {
        await this.record(access, route, null, e);
        throw new HttpException({ statusCode: HttpStatus.BAD_GATEWAY, code: `AI_OWN_KEY_${e.code}`, message: tmsg('Kendi anahtarınız ({saglayici}): {hata}', { saglayici: route.label, hata: e.message }) }, HttpStatus.BAD_GATEWAY);
      }
      throw e;
    }
  }

  /** Tavan dolduysa istek sağlayıcıya gitmez (429). */
  private async assertUnderCap(access: Access, route: OwnKeyRoute) {
    const row = await this.db.run(access, (tx) => tx.aiOwnKey.findUnique({ where: { id: route.id } }));
    if (!row || row.monthlyCapCents === null) return;
    if (spendThisMonth(row, this.now()) >= row.monthlyCapCents * 10_000) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: 'AI_OWN_KEY_CAP',
          message: tmsg('Kendi anahtarınızın ({saglayici}) bu ayki harcama tavanı ({tavan} $) doldu. Tavanı Yapay zekâ > Ayarlar sayfasından yükseltebilirsiniz; hazır sorular çalışmaya devam eder.', { saglayici: route.label, tavan: (row.monthlyCapCents / 100).toFixed(2) }),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Harcamayı yazar; eşik ya da tavan ilk kez aşıldıysa yöneticilere bildirir. */
  private async addSpend(tx: Tx, access: Access, route: OwnKeyRoute, input: number, output: number, now: Date) {
    const row = await tx.aiOwnKey.findUnique({ where: { id: route.id } });
    if (!row || row.inputPriceCents === null || row.outputPriceCents === null) return;
    const period = creditPeriod(now);
    const price = priceOf({ ...row, inputPriceCents: row.inputPriceCents, outputPriceCents: row.outputPriceCents }, route.model, input);
    const add = spendMicros(input, output, price.input, price.output);
    const total = spendThisMonth(row, now) + add;
    await tx.$executeRaw`UPDATE ai_own_keys SET
      spend_micros = CASE WHEN spend_period = ${period} THEN spend_micros + ${add} ELSE ${add} END,
      spend_period = ${period}
      WHERE id = ${route.id}::uuid AND account_id = ${access.accountId}::uuid`;
    if (row.monthlyCapCents === null) return;
    const percent = (total / (row.monthlyCapCents * 10_000)) * 100;
    const level = percent >= 100 ? 100 : percent >= row.capWarnPercent ? row.capWarnPercent : null;
    if (level === null) return;
    const marker = `${period}:${level}`;
    // Aynı ayda aynı düzey bir kez; tavan uyarısı eşik uyarısından sonra da gider.
    const prev = row.capWarned?.startsWith(`${period}:`) ? Number(row.capWarned.slice(period.length + 1)) : 0;
    if (prev >= level) return;
    const claimed = await tx.aiOwnKey.updateMany({ where: { id: row.id, capWarned: row.capWarned }, data: { capWarned: marker } });
    if (!claimed.count) return;
    const managers = (await memberAccesses(tx, access.accountId, true)).filter((a) => a.has('AI_MANAGE')).map((a) => a.membershipId);
    const cap = (row.monthlyCapCents / 100).toFixed(2);
    const spent = (total / 1_000_000).toFixed(2);
    await this.notifications.notify(tx, access.accountId, {
      kind: level === 100 ? 'AI_OWN_KEY_CAP_REACHED' : 'AI_OWN_KEY_CAP_NEAR',
      title: level === 100 ? 'Yapay zekâ anahtarının aylık tavanı doldu' : 'Yapay zekâ anahtarı tavana yaklaştı',
      body:
        level === 100
          ? !row.active ? `${route.label} anahtarıyla bu ay yaklaşık ${spent} $ harcandı; tavan ${cap} $. Ay sonuna kadar bu sağlayıcının modelleri yanıt vermez; ana anahtarınızın modelleri çalışmaya devam eder.`
          : `${route.label} anahtarıyla bu ay yaklaşık ${spent} $ harcandı; tavan ${cap} $. Ay sonuna kadar serbest soru ve belge okuma durdu; hazır sorular çalışır.`
          : `${route.label} anahtarıyla bu ay yaklaşık ${spent} $ harcandı; tavanın %${Math.floor(percent)}'i (tavan ${cap} $).`,
      entityType: 'ACCOUNT',
      entityId: access.accountId,
      link: '/panel/yapay-zeka?sekme=ayarlar',
      recipients: managers,
    });
  }

  private async record(access: Access, route: OwnKeyRoute, ok: { input: number; output: number } | null, err?: OwnKeyError) {
    const now = this.now();
    await this.db.run(access, async (tx) => {
      if (ok) await this.addSpend(tx, access, route, ok.input, ok.output, now);
      const status = err ? statusForError(err.code) : 'OK';
      await tx.aiOwnKey.updateMany({
        where: { id: route.id, accountId: access.accountId },
        data: ok
          ? { requestCount: { increment: 1 }, lastUsedAt: now, inputUnits: { increment: Math.round(ok.input) }, outputUnits: { increment: Math.round(ok.output) }, status: 'OK' }
          : { errorCount: { increment: 1 }, lastErrorCode: err!.code, lastErrorAt: now, ...(status ? { status } : {}) },
      });
    });
  }
}
