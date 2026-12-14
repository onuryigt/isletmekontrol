import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';
import { sha256 } from './pos-auth.service';

export const deviceDigest = (proof: string) => sha256('device:' + proof);
export const invalidPairing = () => new BadRequestException('Cihaz kodu geçersiz, kullanılmış veya süresi dolmuş.');

/** Henüz hesaba bağlanmamış cihazlar. Paneldeki altı hane tek başına oturum açamaz. */
export class DevicePairing {
  private readonly requests = new Map<string, { digest: string; expiresAt: Date }>();

  start(now = Date.now()) {
    for (const [code, row] of this.requests) if (row.expiresAt.getTime() <= now) this.requests.delete(code);
    if (this.requests.size >= 1000) throw new ServiceUnavailableException('Daha sonra tekrar deneyin.');
    let code: string;
    do { code = String(randomInt(100000, 1000000)); } while (this.requests.has(code));
    const proof = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now + 5 * 60_000);
    this.requests.set(code, { digest: deviceDigest(proof), expiresAt });
    return { code, proof, expiresAt };
  }

  take(code: string, now = Date.now()) {
    const row = this.requests.get(code);
    this.requests.delete(code);
    if (!row || row.expiresAt.getTime() <= now) throw invalidPairing();
    return row;
  }
}
