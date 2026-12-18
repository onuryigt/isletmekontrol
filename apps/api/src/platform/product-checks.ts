import { BadRequestException } from '@nestjs/common';
import { performance } from 'node:perf_hooks';

import type { Tariff } from '../billing/market-tariff';
import { BillingAmountError, quote } from '../billing/pricing';
import { MARKET_INTEGRATIONS, MARKET_VERSION, marketRequirements } from '../modules/market';
import { getModule } from '../modules/modules';

export type ProductFile = { name: string; content: string };
type CheckLine = {
  file: string;
  level: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  durationMs: number;
};
export type ProductCheckReport = { ok: boolean; durationMs: number; lines: CheckLine[] };

const manifest = 'product.json';
const acceptance = 'acceptance.json';
const fileName = /^(?:product\.json|acceptance\.json|[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}\.(?:test\.json|md|txt))$/;
const invalidText = /[\p{Cs}\p{Cf}\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u;

// Files are inert text. Reject common forms of accidentally pasted credentials
// before persistence, including escapes in invalid JSON drafts. Never echo input.
const credential = /(?:password|passwd|passphrase|parola|şifre|sifre|secret|token|api[ _-]?key|api[ _-]?anahtar[ıi]?|authorization|cookie|private[ _-]?key|database_url|access[ _-]?key|client[ _-]?id)["']?\s*[:=]|\bbearer\s+\S+|-----begin [^-\n]{0,50}private key|\b(?:sk[-_]|gh[pousr]_|github_pat_|AKIA|AIza|AQ\.|xox[baprs]-)[a-z\d_-]{8,}|\beyJ[\w-]+\.[\w-]+\.|\b[a-z]+:\/\/[^\s/]+@/i;

function checkText(text: string, file = false) {
  const decoded = text.replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\(["/])/g, '$1').normalize('NFKC').replace(/İ/g, 'i');
  if (invalidText.test(decoded)) throw new BadRequestException('Görünmez denetim karakterlerini kaldırın.');
  if (credential.test(decoded) || (!file && /[a-zA-Z0-9_+/=-]{40,}/.test(decoded))) throw new BadRequestException('Gizli bilgi olabilecek bir değer bulundu. Bağlantı bilgilerini ürün dosyalarında saklamayın.');
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function assertProductFiles(files: ProductFile[]): void {
  if (!Array.isArray(files) || !files.length || files.length > 16)
    throw new BadRequestException('Bir ürün için 1–16 dosya kaydedilebilir.');
  let total = 0;
  const names = new Set<string>();
  for (const file of files) {
    if (!record(file) || Object.keys(file).length !== 2 || typeof file.name !== 'string' || !fileName.test(file.name)
      || typeof file.content !== 'string' || names.has(file.name.toLowerCase()))
      throw new BadRequestException('Dosya adı, türü veya içeriği geçersiz ya da aynı ad birden fazla kez kullanılmış.');
    names.add(file.name.toLowerCase());
    const bytes = Buffer.byteLength(file.content);
    total += bytes;
    if (bytes > 16 * 1024 || total > 64 * 1024)
      throw new BadRequestException('Tek dosya 16 KiB, toplam içerik 64 KiB sınırını aşamaz.');
    checkText(file.name, true);
    checkText(file.content);
  }
}

function product(key: string) {
  const module = getModule(key);
  const integration = MARKET_INTEGRATIONS.find(entry => entry.key === key);
  const requirements = marketRequirements(key);
  const item = integration ?? module;
  if (!item || !requirements) throw new BadRequestException('Market ürünü bulunamadı.');
  return {
    item, integration, requirements,
    data: {
      key, version: integration?.version ?? MARKET_VERSION,
      requires: requirements.filter(k => k !== key),
      description: item.description,
    },
  };
}

export function defaultProductFiles(key: string): ProductFile[] {
  return [
    { name: manifest, content: JSON.stringify(product(key).data, null, 2) },
    { name: acceptance, content: JSON.stringify({ branches: 1, period: 'MONTHLY' }, null, 2) },
  ];
}

// Both supported schemas have a single object at their root. Count member
// tokens outside strings to catch duplicates even if a key uses JSON escapes.
function uniqueFlatKeys(text: string, obj: Record<string, unknown>) {
  return (text.replace(/"(?:[^"\\]|\\.)*"/g, '').match(/:/g) ?? []).length === Object.keys(obj).length;
}

const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const elapsed = (start: number) => Math.round((performance.now() - start) * 100) / 100;

/** Only the current server catalog and tariff can determine dependencies and
 * price. No side effects, live calls, shell commands or interpolation of file data. */
export function runProductChecks(key: string, files: ProductFile[], tariff: Tariff): ProductCheckReport {
  const start = performance.now();
  assertProductFiles(files);
  const { item, data, integration, requirements } = product(key);
  const lines: CheckLine[] = [];
  let last = start;
  function log(file: string, level: CheckLine['level'], code: string, message: string) {
    lines.push({ file, level, code, message, durationMs: elapsed(last) });
    last = performance.now();
  }
  log(manifest, 'info', 'CATALOG', item.label + ' · ' + data.version + ' · Tarife #' + tariff.revision + '. Canlı bağlantı ve tahsilat yapılmadı.');
  const closed = [...new Set([key, ...requirements])].filter(k => tariff.closed.includes(k));
  if (closed.length) log(manifest, 'warning', 'SALE_CLOSED', 'Yeni satışa kapalı ürün veya bağımlılık var. ' + closed.join(', '));
  if (integration) {
    if (integration.status === 'pilot') log(manifest, 'warning', 'PILOT', 'Pilot entegrasyon. Şubede ayrıca doğrulama gerekiyor.');
    if (integration.status === 'unverified') log(manifest, 'warning', 'UNVERIFIED', 'Sağlayıcı bağlantısı doğrulanmadı. Yetkili test mağazası gerekiyor.');
    log(manifest, 'info', 'SETUP', integration.actionPath + ' · ' + integration.actionPermission);
    for (const note of integration.prerequisites) log(manifest, 'info', 'PREREQUISITE', note);
  }
  for (const required of [manifest, acceptance]) {
    if (!files.some(f => f.name === required)) log(required, 'error', 'MISSING_FILE', 'Zorunlu dosyayı ekleyin.');
  }
  for (const { name, content } of files) {
    if (!name.endsWith('.json')) {
      log(name, content.trim() ? 'info' : 'warning', 'NOTE', content.trim() ? 'Metin dosyası kontrol edildi.' : 'Not boş.');
      continue;
    }
    let obj: unknown;
    try {
      obj = JSON.parse(content);
    } catch {
      log(name, 'error', 'INVALID_JSON', 'JSON okunamadı. Tırnak, virgül ve parantezleri kontrol edin.');
      continue;
    }
    if (!record(obj) || !uniqueFlatKeys(content, obj)) {
      log(name, 'error', 'INVALID_OBJECT', 'Tek düzeyli bir JSON nesnesi kullanın. Aynı alanı tekrar etmeyin.');
      continue;
    }
    if (name === manifest) {
      if (Object.keys(obj).some(k => !Object.hasOwn(data, k)))
        log(name, 'error', 'MANIFEST_FIELDS', 'Yalnız key, version, requires ve description alanları desteklenir.');
      if (obj.key !== key) log(name, 'error', 'KEY_MISMATCH', 'Ürün kodu katalogla eşleşmeli. Beklenen kod ' + key);
      if (obj.version !== data.version) log(name, 'error', 'VERSION_MISMATCH', 'Katalog sürümü değişti. Beklenen sürüm ' + data.version);
      if (typeof obj.description !== 'string' || !obj.description.trim() || obj.description.length > 1200)
        log(name, 'error', 'DESCRIPTION', 'Açıklama 1–1200 karakter olmalı.');
      const required = obj.requires;
      if (!Array.isArray(required) || required.length !== data.requires.length || !data.requires.every(k => required.includes(k)))
        log(name, 'error', 'DEPENDENCIES', 'Katalogda gereken modülleri tam olarak yazın. ' + JSON.stringify(data.requires));
      if (!lines.some(line => line.file === name && line.level === 'error'))
        log(name, 'info', 'MANIFEST_OK', 'Kimlik, açıklama, sürüm ve modül bağımlılıkları doğrulandı.');
      continue;
    }

    const { branches, period, expectedTotalKurus } = obj;
    if (Object.keys(obj).some(k => !['branches', 'period', 'expectedTotalKurus'].includes(k))
      || typeof branches !== 'number' || !Number.isSafeInteger(branches) || branches < 1 || branches > tariff.pricing.maxBranches
      || (period !== 'MONTHLY' && period !== 'YEARLY')
      || (expectedTotalKurus !== undefined && (typeof expectedTotalKurus !== 'number' || !Number.isSafeInteger(expectedTotalKurus)
        || expectedTotalKurus < 0 || expectedTotalKurus > 2147483647))) {
      log(name, 'error', 'SCENARIO_FIELDS', 'branches değeri 1–' + tariff.pricing.maxBranches +
        ' arasında tam sayı, period MONTHLY veya YEARLY olmalı. İsteğe bağlı expectedTotalKurus alanı kuruş cinsinden tam sayıdır.');
      continue;
    }
    try {
      const result = quote(tariff.pricing, branches, period, requirements);
      log(name, 'info', 'QUOTE', branches + ' şube · ' + (period === 'YEARLY' ? 'Yıllık' : 'Aylık') +
        ' · Temel paket ve ' + requirements.join(' + ') + ' · KDV dahil ' + money.format(result.totalKurus / 100) +
        ' (' + result.totalKurus + ' kuruş).');
      if (expectedTotalKurus !== undefined) {
        if (expectedTotalKurus !== result.totalKurus)
          log(name, 'error', 'TOTAL_MISMATCH', 'Beklenen toplam ile hesaplanan tutar farklı. Tarife ve şube sayısını inceleyin.');
        else log(name, 'info', 'TOTAL_MATCH', 'Beklenen tutar güncel tarifeyle eşleşti.');
      }
    } catch (e) {
      if (!(e instanceof BillingAmountError)) throw e;
      log(name, 'error', 'BILLING_LIMIT', 'Tutar fatura sınırını aşıyor. Şube sayısı ve ödeme dönemini kontrol edin.');
    }
  }
  return { ok: !lines.some(line => line.level === 'error'), durationMs: elapsed(start), lines };
}
