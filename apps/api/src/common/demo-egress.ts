/**
 * Deneme kurulumu (`APP_ENVIRONMENT=demo`): API süreci dışarıya bağlanamaz.
 *
 * Dış hizmetlerin bir kısmı ortam değişkeni olmadan, panelden girilen anahtarla
 * da açılır (kendi yapay zekâ anahtarı, kasa bağlantısı, tarayıcı bildirimi,
 * SMTP/SMS kanalı, menü bağlantısı...). Her birini ayrı kapatmak yerine bütün
 * TCP bağlantılarının geçtiği tek yerde durulur: yalnız bu makine (loopback,
 * unix soketi) ve uygulamanın kendi veritabanı serbesttir. Sonradan eklenen bir
 * bağlantı da kendiliğinden kapalı olur.
 *
 * Tek istisna, `DEMO_EGRESS_AI=on` iken yapay zekâ sağlayıcılarının sabit
 * adresleridir (`AI_EGRESS_HOSTS`, yalnız 443). Değer verilmemişse o da kapalıdır.
 *
 * Başka her APP_ENVIRONMENT değerinde (boş dahil) hiçbir şey değişmez.
 * İkinci kat ağdadır: deploy/roofpos/deneme/compose.yml.
 */
import { Logger } from '@nestjs/common';
import dns from 'node:dns';
import net from 'node:net';

export const isDemoEnvironment = (env: NodeJS.ProcessEnv = process.env) =>
  (env.APP_ENVIRONMENT ?? '').trim().toLowerCase() === 'demo';

/** Ağdaki çıkış kapısı da (deploy/roofpos/deneme/compose.yml, `cikis`) aynı listeyi kullanır. */
export const AI_EGRESS_HOSTS: readonly string[] = ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'api.x.ai'];

export const aiEgressOpen = (env: NodeJS.ProcessEnv = process.env) => (env.DEMO_EGRESS_AI ?? '').trim().toLowerCase() === 'on';

/** Bu kurulumdan adrese hiç çıkılamıyor mu? Çağıran, istek göndermeden gerçek nedeni söyler. */
export function egressClosed(host: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return isDemoEnvironment(env) && !(aiEgressOpen(env) && AI_EGRESS_HOSTS.includes(host.toLowerCase()));
}

export class DemoEgressError extends Error {
  // Çağıranlar bunu olağan "bağlanılamadı" hatası gibi ele alır.
  readonly code = 'ECONNREFUSED';
  constructor(readonly host: string) {
    super('Deneme kurulumunda dış bağlantı kapalı.');
  }
}

const loopback = new net.BlockList();
loopback.addSubnet('127.0.0.0', 8, 'ipv4');
loopback.addAddress('::1', 'ipv6');

const clean = (host: string) => host.replace(/^\[|\]$/g, '').toLowerCase();

function databaseHosts(env: NodeJS.ProcessEnv): Set<string> {
  const hosts = new Set<string>();
  for (const url of [env.APP_DATABASE_URL, env.POS_EVENTS_DATABASE_URL, env.DATABASE_URL]) {
    if (url && URL.canParse(url)) hosts.add(clean(new URL(url).hostname));
  }
  return hosts;
}

/** `Socket.connect` bağımsız değişkenlerinden hedef ad; unix soketinde null (net ile aynı kural). */
function targetHost(args: unknown[]): string | null {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof first === 'object' && first !== null) {
    const { path, host } = first as { path?: string; host?: string };
    return path ? null : clean(host || 'localhost');
  }
  if (typeof first === 'string' && !/^\d+$/.test(first.trim())) return null;
  return clean(typeof args[1] === 'string' && args[1] ? args[1] : 'localhost');
}

function targetPort(args: unknown[]): number {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  return Number(typeof first === 'object' && first !== null ? (first as { port?: unknown }).port : first);
}

let restore: (() => void) | null = null;

/** Kapıyı kurar; deneme ortamı değilse hiçbir şey yapmaz. İkinci çağrı etkisizdir. */
export function installDemoEgressGuard(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!isDemoEnvironment(env)) return false;
  if (restore) return true;
  const allowed = databaseHosts(env).add('localhost');
  const permitted = (host: string) => {
    const family = net.isIP(host);
    return allowed.has(host) || (family !== 0 && loopback.check(host, family === 6 ? 'ipv6' : 'ipv4'));
  };
  const ai = new Set(aiEgressOpen(env) ? AI_EGRESS_HOSTS : []);
  const logger = new Logger('Deneme');
  const refuse = (host: string) => {
    logger.warn(`Dış bağlantı engellendi: ${host}`);
    return new DemoEgressError(host);
  };

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const host = targetHost(args);
    if (host === null || permitted(host) || (ai.has(host) && targetPort(args) === 443)) return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
    const error = refuse(host);
    process.nextTick(() => this.destroy(error));
    return this;
  } as typeof connect;

  // Bağlantıdan önce adı kendisi çözen yerler (public-address, menü bağlantısı):
  // alan adı DNS sunucusuna da gitmesin.
  const resolver = dns.promises as { lookup: typeof dns.promises.lookup; resolve4: typeof dns.promises.resolve4 };
  const { lookup, resolve4 } = resolver;
  const named = <T extends (...a: never[]) => unknown>(original: T) =>
    ((...args: unknown[]) => {
      const host = clean(String(args[0]));
      return permitted(host) ? (original as unknown as (...a: unknown[]) => unknown)(...args) : Promise.reject(refuse(host));
    }) as unknown as T;
  resolver.lookup = named(lookup);
  resolver.resolve4 = named(resolve4);

  restore = () => {
    net.Socket.prototype.connect = connect;
    resolver.lookup = lookup;
    resolver.resolve4 = resolve4;
    restore = null;
  };
  logger.log(ai.size ? 'Deneme kurulumu: API yalnız yapay zekâ sağlayıcılarına bağlanabilir.' : 'Deneme kurulumu: API dışarıya bağlanamaz.');
  return true;
}

/** Yalnız testler için: kapıyı kaldırır. */
export function removeDemoEgressGuard() {
  restore?.();
}
