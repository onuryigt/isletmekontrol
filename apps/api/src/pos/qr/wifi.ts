/**
 * u-sadakat-qr 53: QR menüde Wi-Fi'ye tek dokunuşla bağlanma. Şube bilgisinde
 * kayıtlı ağlar (`pos_branch_info.wifi`, fiş ve müşteri ekranıyla aynı kaynak)
 * standart Wi-Fi karekodu (`WIFI:T:WPA;S:<ad>;P:<şifre>;;`) olarak verilir.
 * Telefon kamerası bu kodu okuyunca ağa katılmayı önerir; menüyü açan telefon
 * için ayrıca "şifreyi kopyala" düğmesi vardır. Sahip QR menü ayarında açmadıkça
 * gönderilmez.
 */
import QRCode from 'qrcode';

import { parseWifi } from '../printing/receipts.service';

/** Wi-Fi karekod alanında `\ ; , : "` kaçışla yazılır. */
export function wifiEscape(v: string) {
  return v.replace(/([\\;,:"])/g, '\\$1');
}

export function wifiPayload(ssid: string, password: string | null) {
  return password ? `WIFI:T:WPA;S:${wifiEscape(ssid)};P:${wifiEscape(password)};;` : `WIFI:T:nopass;S:${wifiEscape(ssid)};;`;
}

export interface GuestWifi { ssid: string; label: string | null; password: string | null; qr: string }

/** Misafir menüsüne giden ağlar; karekod küçük bir SVG veri adresidir (ek istek yok). */
export async function guestWifi(raw: unknown): Promise<GuestWifi[]> {
  const out: GuestWifi[] = [];
  for (const w of parseWifi(raw)) {
    const svg = await QRCode.toString(wifiPayload(w.ssid, w.password), { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
    out.push({ ssid: w.ssid, label: w.label, password: w.password, qr: 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64') });
  }
  return out;
}
