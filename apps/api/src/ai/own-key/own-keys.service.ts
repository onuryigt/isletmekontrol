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
import { openConnectionSecret, sealConnectionSecret, secretHint } from '../../pos-hub/secret';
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

/** Bu anahtarın kullandığı ayrı modeller: ana model önce. */
export function modelsOfRow(model: string, tasks: TaskModels): string[] {
  return [...new Set([model, ...OWN_KEY_TASKS.map((t) => tasks[t]).filter((m): m is string => !!m)])];
}

/** Ekranın gördüğü biçim: anahtarın kendisi hiçbir zaman dönmez. */
function view(provider: OwnKeyProvider, r: Row | undefined) {
  const info = PROVIDER_INFO[provider];
  const base = {
    provider,
    label: info.label,
    keyUrl: info.keyUrl,
    modelsUrl: info.modelsUrl,
    keyPlaceholder: info.keyPlaceholder,
    defaultModel: info.defaultModel,
    suggestions: info.suggestions,
    readsPdf: info.readsPdf,
  };
  if (!r) return { ...base, configured: false as const, hint: null, model: null, taskModels: {} as TaskModels, active: false, status: null, statusLabel: 'Yapılandırılmadı', checkedAt: null, lastUsedAt: null, requestCount: 0, errorCount: 0, inputUnits: 0, outputUnits: 0, lastError: null };
  const status = r.status as OwnKeyStatus;
  return {
    ...base,
    configured: true as const,
    hint: r.hint,
    model: r.model,
    taskModels: taskModelsOf(r.taskModels),
    active: r.active,
    status,
    statusLabel: STATUS_LABEL[status] ?? status,
    checkedAt: r.checkedAt,
    lastUsedAt: r.lastUsedAt,
    requestCount: r.requestCount,
    errorCount: r.errorCount,
    inputUnits: Number(r.inputUnits),
    outputUnits: Number(r.outputUnits),
    lastError: r.lastErrorCode ? { code: r.lastErrorCode, message: ERROR_TEXT[r.lastErrorCode as keyof typeof ERROR_TEXT] ?? r.lastErrorCode, at: r.lastErrorAt } : null,
  };
}

/** Asistanın kullanacağı etkin anahtar. */
export interface OwnKeyRoute {
  /** Anahtar satırı; kullanım bu satıra yazılır. */
  id: string;
  provider: OwnKeyProvider;
  label: string;
  model: string;
  client: OwnKeyClient;
}

@Injectable()
export class OwnKeysService {
  /** Testler sahte taşıyıcıyla değiştirir. */
  transport: HttpTransport = fetchTransport;
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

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
      const providers = OWN_KEY_PROVIDERS.map((p) => view(p, rows.find((r) => r.provider === p)));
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
    const apiKey = input.apiKey?.trim();
    if (apiKey !== undefined && apiKey !== '' && !info.keyPattern.test(apiKey)) {
      throw new BadRequestException(`Bu bir ${info.label} anahtarına benzemiyor. Anahtar "${info.keyPlaceholder}" ile başlamalı.`);
    }
    const changed = await this.db.run(access, async (tx) => {
      const prev = await tx.aiOwnKey.findUnique({ where: { accountId_provider: { accountId: access.accountId, provider } } });
      if (!prev && !apiKey) throw new BadRequestException('Anahtarı girin.');
      const keyChanged = !!apiKey;
      const prevTasks = taskModelsOf(prev?.taskModels);
      const tasksChanged = tasks !== undefined && JSON.stringify(tasks) !== JSON.stringify(prevTasks);
      const modelChanged = !prev || prev.model !== model || tasksChanged;
      const data = {
        model,
        ...(tasks !== undefined ? { taskModels: tasks } : {}),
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
        meta: { provider, model, keyChanged, modelChanged, ...(tasks !== undefined ? { taskModels: tasks } : {}) },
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
    return { ok: status === 'OK', status, statusLabel: STATUS_LABEL[status], message: status === 'OK' ? 'Anahtar ve model çalışıyor.' : `${ERROR_TEXT[status as keyof typeof ERROR_TEXT]}${failedModel && failedModel !== row.model ? ` (${failedModel})` : ''}`, failedModel };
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

  /** Etkin anahtarın özeti (anahtar açılmaz); genel bakış ve durum için. */
  async activeInfo(access: Access): Promise<{ provider: OwnKeyProvider; label: string; model: string; status: OwnKeyStatus; statusLabel: string } | null> {
    const row = await this.db.run(access, (tx) => tx.aiOwnKey.findFirst({ where: { accountId: access.accountId, active: true } }));
    if (!row) return null;
    const provider = row.provider as OwnKeyProvider;
    const status = row.status as OwnKeyStatus;
    return { provider, label: PROVIDER_INFO[provider].label, model: row.model, status, statusLabel: STATUS_LABEL[status] ?? status };
  }

  /** Hesabın etkin anahtarı; yoksa null (platform sağlayıcısı ve kredi). */
  async route(access: Access, task?: OwnKeyTask): Promise<OwnKeyRoute | null> {
    const row = await this.db.run(access, (tx) => tx.aiOwnKey.findFirst({ where: { accountId: access.accountId, active: true } }));
    if (!row) return null;
    const provider = row.provider as OwnKeyProvider;
    // Göreve ayrı model seçildiyse o, yoksa anahtarın ana modeli.
    const model = (task && taskModelsOf(row.taskModels)[task]) || row.model;
    return { id: row.id, provider, label: PROVIDER_INFO[provider].label, model, client: this.client(row, model) };
  }

  /** İsteği çalıştırır, kullanımı ya da hatayı anahtarın satırına yazar. */
  async run<T>(access: Access, route: OwnKeyRoute, work: () => Promise<T & { inputUnits?: number; outputUnits?: number }>): Promise<T> {
    try {
      const out = await work();
      await this.record(access, route, { input: out.inputUnits ?? 0, output: out.outputUnits ?? 0 });
      return out;
    } catch (e) {
      if (e instanceof OwnKeyError) {
        await this.record(access, route, null, e);
        throw new HttpException({ statusCode: HttpStatus.BAD_GATEWAY, code: `AI_OWN_KEY_${e.code}`, message: `Kendi anahtarınız (${route.label}): ${e.message}` }, HttpStatus.BAD_GATEWAY);
      }
      throw e;
    }
  }

  private async record(access: Access, route: OwnKeyRoute, ok: { input: number; output: number } | null, err?: OwnKeyError) {
    const now = this.now();
    await this.db.run(access, async (tx) => {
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
