/**
 * Demo verisi: ürün görselleri (bkz. `demo-ornek.ts`).
 *
 * Fotoğraf değildir: bu dosyadaki basit şekillerden kurulum sırasında çizilen
 * özgün resimlerdir, dışarıdan hiçbir dosya alınmaz. Çizim `sharp` ile WebP'ye
 * çevrilir ve ürünün kendi görsel yükleme ucundan geçer.
 */
import sharp from 'sharp';

import type { OrnekContext } from './demo-ornek';

const SIZE = 640;

const shadow = (cx: number, cy: number, rx: number) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${Math.round(rx * 0.14)}" fill="#000" opacity=".12"/>`;
const steam = (x: number, y: number) => `<g fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".75">${[-50, 0, 50].map((d) => `<path d="M${x + d} ${y}c-22-30 22-50 0-84"/>`).join('')}</g>`;
const plate = `${shadow(320, 440, 230)}<ellipse cx="320" cy="390" rx="240" ry="100" fill="#fff"/><ellipse cx="320" cy="382" rx="186" ry="72" fill="#eef1f0"/>`;

/** Kulplu fincan. */
const mug = (drink: string, top = '') => `${shadow(310, 505, 190)}<ellipse cx="310" cy="488" rx="200" ry="34" fill="#fff"/><path d="M430 300h42a62 62 0 0 1 0 124h-50" fill="none" stroke="#fff" stroke-width="30"/><path d="M180 260h260v110a110 110 0 0 1-110 110h-40a110 110 0 0 1-110-110z" fill="#fff"/><ellipse cx="310" cy="262" rx="130" ry="36" fill="#e4e8e7"/><ellipse cx="310" cy="264" rx="114" ry="28" fill="${drink}"/>${top}${steam(310, 200)}`;
/** İnce uzun bardak. */
const glass = (layers: [string, number][], extra = '') => {
  let y = 180;
  const body = layers.map(([color, h]) => {
    const r = `<rect x="210" y="${y}" width="220" height="${h}" fill="${color}"/>`;
    y += h;
    return r;
  }).join('');
  return `${shadow(320, 520, 130)}<clipPath id="g"><path d="M214 150h212l-24 366H238z"/></clipPath><g clip-path="url(#g)"><rect x="200" y="140" width="240" height="390" fill="#fff" opacity=".45"/>${body}</g><path d="M214 150h212l-24 366H238z" fill="none" stroke="#fff" stroke-width="10" opacity=".9"/>${extra}`;
};
const ice = '<g fill="#fff" opacity=".55"><rect x="244" y="200" width="62" height="62" rx="12" transform="rotate(12 275 231)"/><rect x="326" y="230" width="60" height="60" rx="12" transform="rotate(-14 356 260)"/></g>';
const straw = (color: string) => `<path d="M350 330L396 70" stroke="${color}" stroke-width="16" stroke-linecap="round"/>`;
const leaf = (x: number, y: number, r: number, s = 1) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})"><path d="M0 0C30-40 90-40 120 0 90 40 30 40 0 0z" fill="#4f9d4a"/><path d="M8 0h100" stroke="#3b7a38" stroke-width="5"/></g>`;
const tomato = (x: number, y: number, r = 30) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#d8432f"/><circle cx="${x}" cy="${y}" r="${r * 0.66}" fill="#ea6a50"/>`;
const slice = (side: string, top: string, base: string) => `${plate}<path d="M190 380l240-120 40 90-240 80z" fill="${side}"/><path d="M190 380l40 50 240-80v-44l-240 76z" fill="${base}"/><path d="M190 340l240-120 44 86-244 84z" fill="${top}"/>`;

/** Ürün adı → [zemin, çizim]. */
const ART: Record<string, [string, string]> = {
  'Türk Kahvesi': ['#c98d5a', mug('#3a2115', '<path d="M240 258q70 22 140 0" stroke="#7a4b2c" stroke-width="10" fill="none"/>')],
  Latte: ['#d9b48a', mug('#c08a57', '<path d="M310 246c-24-20-58 4 0 36 58-32 24-56 0-36z" fill="#fff4e3"/>')],
  Cappuccino: ['#b98563', mug('#f5e7d3', '<ellipse cx="310" cy="262" rx="70" ry="15" fill="#a3683c" opacity=".7"/>')],
  'Filtre Kahve': ['#8f6a4e', mug('#4a2a18')],
  Americano: ['#7d8f94', mug('#2f1c12', '<ellipse cx="300" cy="260" rx="78" ry="14" fill="#6a4025"/>')],
  Çay: ['#e0a35c', `${shadow(320, 520, 170)}<ellipse cx="320" cy="500" rx="180" ry="30" fill="#fff"/><path d="M240 170h160c0 90-40 90-40 160s46 80 30 160H250c-16-80 30-90 30-160s-40-70-40-160z" fill="#fff" opacity=".55"/><path d="M247 220h146c-6 60-33 64-33 110 0 70 44 86 32 150H248c-12-64 32-80 32-150 0-46-27-50-33-110z" fill="#b5381b"/>${steam(320, 150)}`],
  'Buzlu Latte': ['#a9c4cf', glass([['#5a3320', 90], ['#a9744a', 90], ['#f3e4d0', 170]], ice + straw('#2f8f83'))],
  'Ev Yapımı Limonata': ['#8cc7a6', glass([['#f7e27a', 350]], `${ice}${straw('#e4573d')}<circle cx="430" cy="170" r="56" fill="#f4c927"/><circle cx="430" cy="170" r="42" fill="#fbe98b"/>${leaf(200, 150, -30, 0.8)}`)],
  'Taze Portakal Suyu': ['#f2c27a', glass([['#f58a1f', 350]], `<circle cx="440" cy="430" r="84" fill="#ef7a12"/><circle cx="440" cy="430" r="66" fill="#fbb24d"/><g stroke="#fff1d6" stroke-width="7">${[0, 45, 90, 135].map((a) => `<path d="M374 430h132" transform="rotate(${a} 440 430)"/>`).join('')}</g>`)],
  'Serpme Kahvaltı (2 kişilik)': ['#7fb3b0', `<ellipse cx="320" cy="340" rx="280" ry="210" fill="#a87448"/>${[[190, 250], [330, 210], [460, 270], [210, 410], [350, 440], [470, 400]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="66" fill="#fff"/>`).join('')}<circle cx="190" cy="250" r="22" fill="#f5b82e"/>${tomato(312, 210, 26)}${tomato(352, 224, 22)}<rect x="430" y="246" width="60" height="44" rx="6" fill="#fff3c4"/><g fill="#33302b"><circle cx="195" cy="400" r="14"/><circle cx="228" cy="410" r="14"/><circle cx="205" cy="430" r="14"/></g><circle cx="350" cy="440" r="42" fill="#e7a62c"/><circle cx="470" cy="400" r="40" fill="none" stroke="#b9732f" stroke-width="22"/>`],
  Menemen: ['#6f9fb4', `${shadow(320, 470, 220)}<path d="M80 330h50M510 330h50" stroke="#3a3f42" stroke-width="30" stroke-linecap="round"/><ellipse cx="320" cy="350" rx="210" ry="130" fill="#3a3f42"/><ellipse cx="320" cy="338" rx="180" ry="104" fill="#e2592f"/><g fill="#f8cf56"><ellipse cx="250" cy="320" rx="56" ry="30"/><ellipse cx="370" cy="300" rx="62" ry="28"/><ellipse cx="340" cy="380" rx="70" ry="30"/></g>${leaf(270, 360, 20, 0.5)}${leaf(390, 350, -30, 0.45)}`],
  'Avokadolu Tost': ['#e3c9a0', `${plate}<rect x="180" y="270" width="280" height="130" rx="34" fill="#b9793f"/><rect x="194" y="258" width="252" height="118" rx="28" fill="#93b84c"/><g fill="#c9dc85"><ellipse cx="260" cy="310" rx="44" ry="26"/><ellipse cx="360" cy="316" rx="48" ry="26"/></g><g fill="#fff"><rect x="290" y="276" width="26" height="22" rx="4"/><rect x="400" y="286" width="26" height="22" rx="4"/><rect x="220" y="336" width="26" height="22" rx="4"/></g>`],
  'Tavuklu Sezar Salata': ['#c7d79a', `${plate}${[[180, 360, -20], [240, 320, 10], [320, 350, -10], [380, 310, 20], [260, 390, 5], [380, 380, -15]].map(([x, y, r]) => leaf(x, y, r, 1)).join('')}<g fill="#d9a45f"><rect x="230" y="326" width="90" height="26" rx="13" transform="rotate(-12 275 339)"/><rect x="330" y="340" width="90" height="26" rx="13" transform="rotate(10 375 353)"/><rect x="280" y="372" width="90" height="26" rx="13"/></g><g fill="#f6e3b2"><rect x="220" y="370" width="30" height="30" rx="5"/><rect x="420" y="332" width="30" height="30" rx="5"/></g>`],
  'Izgara Köfte': ['#b8644a', `${plate}<g fill="#6b3a22">${[[230, 350], [320, 340], [410, 350], [276, 396], [366, 396]].map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="50" ry="26"/>`).join('')}</g><g stroke="#3f2012" stroke-width="7">${[[230, 350], [320, 340], [410, 350], [276, 396], [366, 396]].map(([x, y]) => `<path d="M${x - 22} ${y - 12}l14 24M${x + 6} ${y - 14}l14 24"/>`).join('')}</g>${tomato(170, 390)}${leaf(420, 400, -10, 0.7)}`],
  'Fettuccine Alfredo': ['#8fa9a0', `${plate}<g fill="none" stroke="#f1cf7c" stroke-width="18" stroke-linecap="round"><path d="M190 380c60-90 200-90 260 0"/><path d="M200 350c80 80 170 80 240 0"/><path d="M230 330c60-40 130-40 190 10"/><path d="M220 400c70 30 140 30 200 0"/><path d="M250 370c40-50 100-50 140 0"/></g><g fill="#fffbe9"><circle cx="280" cy="350" r="10"/><circle cx="350" cy="340" r="10"/><circle cx="320" cy="390" r="10"/></g>${leaf(290, 330, -10, 0.55)}`],
  Cheesecake: ['#e6b8b7', slice('#fbeecb', '#d5475a', '#b98147')],
  'San Sebastian': ['#cfc3a5', slice('#fbe9b8', '#6d3f1f', '#f3d99a')],
  Brownie: ['#a6b8a0', `${plate}<path d="M200 320l130-50 120 46v70l-126 50-124-52z" fill="#3b2016"/><path d="M200 320l130-50 120 46-126 50z" fill="#5a3222"/><path d="M230 318l90-34M280 334l100-38" stroke="#7d4a34" stroke-width="9"/><circle cx="330" cy="290" r="38" fill="#fff8ec"/>`],
  Kruvasan: ['#e9c46a', `${shadow(320, 440, 220)}<path d="M110 400c10-150 110-220 210-220s200 70 210 220c-50 20-80-10-96-60-30 40-70 40-114 40s-84 0-114-40c-16 50-46 80-96 60z" fill="#c67a2c"/><g fill="#e3a04e"><path d="M250 196q70-24 140 0l-26 170h-88z"/><path d="M186 236l44-30 32 150-46 6z" opacity=".8"/><path d="M454 236l-44-30-32 150 46 6z" opacity=".8"/></g>`],
  'Paket Kahve 250 g': ['#7a9e9f', `${shadow(320, 520, 150)}<path d="M210 170h220l20 340H190z" fill="#2e2a28"/><path d="M206 130h228v50H206z" fill="#463f3b"/><rect x="236" y="270" width="168" height="150" rx="12" fill="#f3e6d0"/><g transform="translate(320 345) rotate(-28)"><ellipse rx="34" ry="50" fill="#7a4a2b"/><path d="M0-48q-18 48 0 96" stroke="#f3e6d0" stroke-width="8" fill="none"/></g>`],
  'Öğle Menüsü': ['#6c8fb3', `${plate}<g fill="#6b3a22"><ellipse cx="270" cy="370" rx="54" ry="28"/><ellipse cx="360" cy="390" rx="54" ry="28"/></g>${leaf(320, 340, -10, 0.9)}${tomato(200, 380)}<path d="M462 150h90l-12 170h-66z" fill="#f7e27a"/><path d="M462 150h90l-12 170h-66z" fill="none" stroke="#fff" stroke-width="8"/><rect x="90" y="170" width="120" height="70" rx="10" fill="#5a3222"/><rect x="90" y="160" width="120" height="22" rx="8" fill="#fff8ec"/>`],
};

/** Ürünün resmi (WebP); bu ürün için çizim yoksa `null`. */
export async function drawProduct(name: string): Promise<Buffer | null> {
  const art = ART[name];
  if (!art) return null;
  const [ground, shape] = art;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 640 640"><rect width="640" height="640" fill="${ground}"/><circle cx="320" cy="330" r="290" fill="#fff" opacity=".16"/>${shape}</svg>`;
  return sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer();
}

export async function seedOrnekGorsel(ctx: OrnekContext) {
  const { call, owner, businessId, baseUrl, bump, log } = ctx;
  const menu = await call<{ items: { id: string; name: string }[] }>(owner, 'GET', `/pos/menu?businessId=${businessId}`);
  for (const item of menu.items) {
    const image = await drawProduct(item.name);
    if (!image) {
      log(`  görsel yok: ${item.name}`);
      continue;
    }
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(image)], { type: 'image/webp' }), 'urun.webp');
    const res = await fetch(`${baseUrl}/pos/menu/items/${item.id}/image`, { method: 'POST', headers: { authorization: `Bearer ${owner.token}`, 'x-account-id': owner.accountId }, body: form });
    if (!res.ok) {
      // Görsel süstür: yükleme klasörü yazılamıyorsa kurulum görselsiz sürer, sebebi ekrana yazılır.
      log(`  Ürün görselleri yüklenemedi (${item.name}) → ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return;
    }
    bump('ürün görseli');
  }
}
