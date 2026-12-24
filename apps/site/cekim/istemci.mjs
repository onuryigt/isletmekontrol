/** Programın kendi uçlarına istek atan küçük yardımcılar. */
import { randomUUID } from 'node:crypto';
import { API } from './ortam.mjs';

export const PAROLA = 'Demo-Kiyi-2026';
export async function istek(yontem, yol, govde, baslik = {}) {
  const form = govde instanceof FormData;
  const r = await fetch(API + yol, { method: yontem, headers: { ...(form ? {} : { 'content-type': 'application/json' }), ...baslik }, body: govde === undefined ? undefined : form ? govde : JSON.stringify(govde) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${yontem} ${yol} → ${r.status}: ${t.slice(0, 400)}`);
  try { return JSON.parse(t); } catch { return t; }
}
/** Panel oturumu. */
export async function oturum(eposta) {
  const { accessToken } = await istek('POST', '/auth/login', { email: eposta, password: PAROLA });
  const ben = await istek('GET', '/me', undefined, { authorization: `Bearer ${accessToken}` });
  const hesap = ben.accounts[0].id;
  const ac = (y, p, g) => istek(y, p, g, { authorization: `Bearer ${accessToken}`, 'x-account-id': hesap });
  return Object.assign(ac, { jeton: accessToken, hesap });
}
/** Eşlenmiş satış terminali: `t(oturum, yöntem, yol, gövde)`. */
export function terminal(anahtar) {
  const t = (oturum, y, p, g) => istek(y, p, g, { authorization: `Bearer ${anahtar}`, ...(oturum ? { 'x-pos-session': oturum } : {}) });
  t.anahtar = anahtar;
  return t;
}
export const yeniNo = () => randomUUID();
