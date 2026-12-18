import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { MARKET_INTEGRATIONS } from '../modules/market';
import { MODULE_KEYS } from '../modules/modules';
import { assertProductFiles, defaultProductFiles, type ProductCheckReport, type ProductFile } from './product-checks';

const skus = new Set<string>([...MODULE_KEYS, ...MARKET_INTEGRATIONS.map(i => i.key)]);
type Snapshot = { revision: number; files: ProductFile[] };
type Action = 'save' | 'publish' | 'restore';
type Entry = {
  revision: number; action: Action | 'test'; reason: string; createdAt: Date;
  actor: string; sourceRevision: number | null; ok: boolean | null;
};
type CheckStamp = {
  revision: number; digest: string; tariffRevision: number; appRelease: string;
};
type StoredRun = CheckStamp & { report: ProductCheckReport; createdAt: Date; actor: string };
const release = () => process.env.APP_RELEASE ?? '';

function hashFiles(files: ProductFile[]) {
  // PostgreSQL JSONB normalizes object property order. Hash a stable tuple
  // sequence so save/read round trips never change the test fingerprint.
  return createHash('sha256').update(JSON.stringify(files.map(f => [f.name, f.content]))).digest('hex');
}

function stale(run: CheckStamp, stamp: CheckStamp) {
  return run.revision !== stamp.revision || run.digest !== stamp.digest ||
    run.appRelease !== stamp.appRelease || run.tariffRevision !== stamp.tariffRevision;
}

// Hold the same shared lock as a purchase. Tariff publications must not
// interleave a test and its commit. Serialize writers even before first save.
// A read can become a run in the same transaction; avoid a lock upgrade.
async function current(tx: Tx, key: string, expected?: number) {
  if (!skus.has(key)) throw new NotFoundException('Market ürünü bulunamadı.');
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(110723, 1)::text`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(110724, hashtext(${key}))::text`;
  const [row] = await tx.$queryRaw<{ revision: number; tariffRevision: number; publishedRevision: number | null }[]>`
    SELECT COALESCE((SELECT max(revision) FROM platform_product_snapshots WHERE product_key=${key}),0) AS revision,
      (SELECT max(revision) FROM platform_product_snapshots WHERE product_key=${key} AND action='publish') AS "publishedRevision",
      revision AS "tariffRevision" FROM platform_market_tariff WHERE singleton`;
  if (!row || (expected !== undefined && expected !== row.revision))
    throw new ConflictException('Dosyalar başka bir oturumda değişti. Güncel sürümü yükleyin.');
  return row;
}

async function filesAt(tx: Tx, key: string, revision: number, defaults: ProductFile[]) {
  const [snapshot] = await tx.$queryRaw<Snapshot[]>`
    SELECT revision, files FROM platform_product_snapshots
    WHERE product_key=${key} AND revision=${revision} ORDER BY action LIMIT 1`;
  // Once published, even revision zero stays pinned to its original content.
  if (snapshot) return snapshot.files;
  if (revision === 0) return defaults;
  throw new NotFoundException('Bu ürünün istenen sürümü bulunamadı.');
}

async function runs(tx: Tx, key: string, count: number) {
  return tx.$queryRaw<StoredRun[]>`
    SELECT revision, digest, tariff_revision AS "tariffRevision", app_release AS "appRelease",
           actor_id AS actor, created_at AS "createdAt", report
    FROM platform_product_runs WHERE product_key=${key} ORDER BY run_id DESC LIMIT ${count}`;
}

export async function getProductWorkspace(tx: Tx, key: string, defaults: ProductFile[]) {
  const { revision, publishedRevision, tariffRevision } = await current(tx, key);
  const files = await filesAt(tx, key, revision, defaults);
  const publishedFiles = publishedRevision === null ? null
    : publishedRevision === revision ? files : await filesAt(tx, key, publishedRevision, defaults);
  const stamp = { revision, digest: hashFiles(files), tariffRevision, appRelease: release() };
  const log = (await runs(tx, key, 20)).map(row => ({
    ...row.report, revision: row.revision, actor: row.actor, createdAt: row.createdAt.toISOString(), stale: stale(row, stamp),
  }));
  const events = await tx.$queryRaw<Entry[]>`
    (SELECT revision, action, reason, actor_id AS actor, created_at AS "createdAt",
            source_revision AS "sourceRevision", NULL::boolean AS ok
     FROM platform_product_snapshots WHERE product_key=${key} ORDER BY revision DESC, created_at DESC LIMIT 100)
    UNION ALL
    (SELECT revision, 'test', '', actor_id, created_at, NULL, (report->>'ok')::boolean
     FROM platform_product_runs WHERE product_key=${key} ORDER BY run_id DESC LIMIT 100)
    ORDER BY "createdAt" DESC LIMIT 100`;
  const history = events.map(({ createdAt, sourceRevision, ok, ...event }) => ({
    ...event, createdAt: createdAt.toISOString(),
    ...(sourceRevision === null ? {} : { sourceRevision }), ...(ok === null ? {} : { ok }),
  }));
  return { key, revision, files, publishedRevision, publishedFiles, lastRun: log[0] ?? null, history, runs: log };
}

// Fetch one small row per SKU, without transmitting all file contents or
// scanning the full test history when the catalog is opened.
export async function listProductStates(tx: Tx) {
  type Row = { key: string; revision: number; publishedRevision: number | null; digest: string | null;
    tariffRevision: number; run: CheckStamp & { createdAt: string; ok: boolean } | null };
  const rows = await tx.$queryRaw<Row[]>`
    SELECT k.key, COALESCE(s.revision,0) AS revision, s.digest, p.revision AS "publishedRevision",
      tariff.revision AS "tariffRevision",
      CASE WHEN r.revision IS NOT NULL THEN jsonb_build_object(
        'revision',r.revision,'digest',r.digest,'tariffRevision',r.tariff_revision,'appRelease',r.app_release,
        'createdAt',r.created_at,'ok',r.report->'ok') END AS run
    FROM unnest(${Array.from(skus)}::text[]) AS k(key)
    CROSS JOIN platform_market_tariff tariff
    LEFT JOIN LATERAL (SELECT revision,digest FROM platform_product_snapshots WHERE product_key=k.key
      ORDER BY revision DESC LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT revision FROM platform_product_snapshots WHERE product_key=k.key AND action='publish'
      ORDER BY revision DESC LIMIT 1) p ON true
    LEFT JOIN LATERAL (SELECT revision,digest,tariff_revision,app_release,created_at,report
      FROM platform_product_runs WHERE product_key=k.key ORDER BY run_id DESC LIMIT 1) r ON true
    WHERE tariff.singleton AND (s.revision IS NOT NULL OR r.revision IS NOT NULL) ORDER BY k.key`;
  return rows.map(({ key, revision, publishedRevision, run, tariffRevision, digest }) => ({
    key, revision, publishedRevision, lastRun: run ? {
      revision: run.revision, ok: run.ok, createdAt: new Date(run.createdAt).toISOString(),
      stale: stale(run, { revision, digest: digest ?? hashFiles(defaultProductFiles(key)), tariffRevision, appRelease: release() }),
    } : null,
  }));
}

async function append(tx: Tx, key: string, revision: number, files: ProductFile[], action: Action, reason: string, source: number | null = null) {
  assertProductFiles(files);
  if (!reason.trim() || reason.length > 500) throw new BadRequestException('İşlem gerekçesini kontrol edin.');
  const changed = await tx.$executeRaw`
    INSERT INTO platform_product_snapshots(product_key,revision,files,digest,action,reason,source_revision)
    VALUES (${key},${revision},${JSON.stringify(files)}::jsonb,${hashFiles(files)},${action},${reason.trim()},${source})
    ON CONFLICT DO NOTHING`;
  if (!changed) throw new ConflictException('Sürüm değişti. Güncel dosyaları yükleyin.');
}

export async function saveProductDraft(tx: Tx, key: string, revision: number, files: ProductFile[], reason: string) {
  await current(tx, key, revision);
  await append(tx, key, revision + 1, files, 'save', reason);
}

export async function recordProductRun(tx: Tx, key: string, revision: number, defaults: ProductFile[],
  run: ProductCheckReport, tariffRevision: number) {
  const state = await current(tx, key, revision);
  if (state.tariffRevision !== tariffRevision) throw new ConflictException('Tarife değişti. Testi yeniden başlatın.');
  const files = await filesAt(tx, key, revision, defaults);
  await tx.$executeRaw`
    INSERT INTO platform_product_runs(product_key,revision,digest,tariff_revision,app_release,report)
    VALUES (${key},${revision},${hashFiles(files)},${tariffRevision},${release()},${JSON.stringify(run)}::jsonb)`;
}

export async function publishProductDraft(tx: Tx, key: string, revision: number, defaults: ProductFile[], reason: string) {
  const { tariffRevision, publishedRevision } = await current(tx, key, revision);
  if (revision === publishedRevision) throw new ConflictException('Bu sürüm zaten yayımlandı.');
  const files = await filesAt(tx, key, revision, defaults);
  const [latest] = await runs(tx, key, 1);
  if (!latest?.report.ok || stale(latest, { revision, digest: hashFiles(files), tariffRevision, appRelease: release() }))
    throw new ConflictException('Yayımlamak için bu sürümün güncel testlerini başarıyla tamamlayın.');
  await append(tx, key, revision, files, 'publish', reason);
}

export async function restoreProductDraft(tx: Tx, key: string, revision: number, sourceRevision: number, reason: string) {
  await current(tx, key, revision);
  if (sourceRevision < 0 || sourceRevision > revision) throw new NotFoundException('Geri alınacak sürüm bulunamadı.');
  const files = await filesAt(tx, key, sourceRevision, defaultProductFiles(key));
  await append(tx, key, revision + 1, files, 'restore', reason, sourceRevision);
}
