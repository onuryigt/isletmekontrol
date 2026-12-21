import { t } from '../../../../i18n';
interface Device {
  name: string; kind: string; connection: string; port: number; host: string; usbName: string; copies: number;
}

const within = (value: number, max: number) => Number.isInteger(value) && value >= 1 && value <= max;

function validHost(host: string) {
  const parts = host.split('.');
  if (/^[\d.]+$/.test(host)) {
    return parts.length === 4 && parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
  }
  return host.length <= 253 && parts.every(part => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

export function deviceProblem(d: Device) {
  if (d.name.trim().length > 60) return t('Cihaz adı en fazla 60 karakter olabilir.');
  if (d.kind === 'KDS') return;
  if (!within(d.copies, 5)) return t('Kopya sayısı 1 ile 5 arasında bir tam sayı olmalı.');
  if (d.connection === 'NETWORK') {
    if (!validHost(d.host.trim())) return t('IP adresi veya cihaz adı girin. Örnek 192.168.1.25');
    if (!within(d.port, 65535)) return t('Port 1 ile 65535 arasında bir tam sayı olmalı.');
  }
  if (d.connection === 'USB' && (!d.usbName.trim() || d.usbName.trim().length > 120)) {
    return t('Köprüde görünen USB yazıcı adını girin. En fazla 120 karakter kullanın.');
  }
}

export function stationProblem(d: { name: string; targetMinutes: number; warnMinutes: number }) {
  if (d.name.trim().length > 40) return t('İstasyon adı en fazla 40 karakter olabilir.');
  if (!within(d.targetMinutes, 240) || !within(d.warnMinutes, 240)) return t('Hedef ve uyarı süresi 1 ile 240 dakika arasında tam sayı olmalı.');
  if (d.warnMinutes > d.targetMinutes) return t('Uyarı süresi hedef süreden uzun olamaz.');
}

export function routeProblem(route: { stationIds: string[]; printerIds: string[] }) {
  if (route.stationIds.length > 10 || route.printerIds.length > 10) return t('Her yönlendirmeye en fazla 10 istasyon ve 10 cihaz ekleyebilirsiniz.');
}
