/**
 * Hugin Cloud Link cihaz uçları (docs/pos-yazarkasa.md). Oturum yoktur; cihaz
 * `X-ApiKey` başlığıyla gelir. Anahtar özeti dar bir SECURITY DEFINER
 * fonksiyonla hesap, şube ve cihaza çözülür, gerisi o hesabın RLS'i altında.
 *
 * Yanıt zarfı cls-demo örneğindeki gibidir: `status`, `data`, `error`, `metadata`.
 * Gövdeler doğrulama süzgecine sokulmaz; cihazın bilinmeyen alanları reddedilmez.
 */
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators';
import { PrismaService, Tx } from '../../db/prisma.service';
import { cloudLinkEnabled, Device, hashCloudKey, HuginCloud } from './hugin-cloud';

const stamp = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const failure = (res: Response, status: number, code: string, title: string, description: string, instance: string) =>
  res.status(status).json({ status: status === 404 ? 'NOT FOUND' : 'ERROR', error: { code, title, description }, metadata: { instance, timestamp: stamp() } });
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const NUMBER = /^[A-Za-z0-9_-]{1,80}$/;

@Public()
@Controller('hugin/v1')
export class HuginCloudController {
  constructor(private readonly db: PrismaService, private readonly cloud: HuginCloud) {}

  /** Anahtarı çözer, cihaz görüldü bilgisini yazar ve işi o hesabın bağlamında çalıştırır. Anahtar geçersizse null. */
  private async run<T>(key: string | undefined, fn: (tx: Tx, d: Device) => Promise<T>): Promise<{ value: T } | null> {
    if (!cloudLinkEnabled() || !key || key.length > 200) return null;
    const rows = await this.db.run({}, tx => tx.$queryRaw<{ key_id: string; account_id: string; branch_id: string; device_id: string }[]>(
      Prisma.sql`SELECT key_id, account_id, branch_id, device_id FROM pos_fiscal_cloud_key_resolve(${hashCloudKey(key)})`));
    const r = rows[0];
    if (!r) return null;
    const d: Device = { accountId: r.account_id, branchId: r.branch_id, deviceId: r.device_id, keyId: r.key_id };
    const attempt = () => this.db.run({ accountId: d.accountId }, async tx => {
      await this.cloud.touch(tx, d);
      return { value: await fn(tx, d) };
    });
    // Aynı satış eşzamanlı iki kez gelirse ikincisi tekil anahtara takılır; yeniden okuyunca ilk kaydı bulur.
    return attempt().catch(e => (e as { code?: string }).code === 'P2002' ? attempt() : Promise.reject(e));
  }

  private denied(res: Response, req: Request) {
    return failure(res, 401, 'PASSWORD_NOT_ACCEPTED', 'Şifre hatalı', 'Şifre hatalı', req.path);
  }

  @Get('orders')
  async list(@Headers('x-apikey') key: string | undefined, @Headers('x-settings-hash') hash: string | undefined, @Req() req: Request, @Res() res: Response) {
    const out = await this.run(key, (tx, d) => this.cloud.list(tx, d));
    if (!out) return this.denied(res, req);
    // Doğrulanmadı: 204 gövde taşıyamaz; cls-demo gövde yazar ama HTTP onu düşürür.
    if (!out.value.length) return res.status(204).end();
    return res.status(200).json({ status: 'SUCCESS', data: { orders: out.value },
      metadata: { timestamp: stamp(), ...(hash ? { settingsHashValue: String(hash).slice(0, 64) } : {}) } });
  }

  @Get('orders/:id')
  async detail(@Headers('x-apikey') key: string | undefined, @Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const out = await this.run(key, (tx, d) => NUMBER.test(id) ? this.cloud.detail(tx, d, id) : Promise.resolve(null));
    if (!out) return this.denied(res, req);
    if (!out.value) return failure(res, 404, 'ERR_NO_ORDER', 'Sipariş yok', 'Sipariş numarasına ait sipariş bulunamadı.', req.path);
    return res.status(200).json({ status: 'SUCCESS', data: out.value, metadata: { timestamp: stamp() } });
  }

  @Post('orders/:id/result')
  @HttpCode(200)
  async result(@Headers('x-apikey') key: string | undefined, @Param('id') id: string, @Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    const out = await this.run(key, (tx, d) => NUMBER.test(id) && object(body) ? this.cloud.result(tx, d, id, body) : Promise.resolve(null));
    if (!out) return this.denied(res, req);
    if (!out.value) return failure(res, 404, 'ERR_NO_ORDER', 'Sipariş yok', 'Sipariş numarasına ait sipariş bulunamadı.', req.path);
    return res.status(200).json({ status: 'SUCCESS', metadata: { instance: req.path, timestamp: stamp() } });
  }

  @Post('sales')
  @HttpCode(200)
  async sale(@Headers('x-apikey') key: string | undefined, @Body() body: unknown, @Req() req: Request, @Res() res: Response) {
    const out = await this.run(key, (tx, d) => object(body) ? this.cloud.sale(tx, d, body) : Promise.resolve(null));
    if (!out) return this.denied(res, req);
    if (!out.value) return failure(res, 400, 'ERR_INVALID_SALE', 'Satış okunamadı', 'documentTitle ya da orderId gerekli.', req.path);
    return res.status(200).json({ status: 'SUCCESS', data: out.value, metadata: { timestamp: stamp() } });
  }
}
