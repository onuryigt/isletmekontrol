/**
 * Destek talebi e-postaları ve e-postayla yanıt adresi (54. aşama).
 *
 * E-postayla yanıt varsayılan kapalıdır (`SUPPORT_INBOUND_DRIVER=none`).
 * Açıkken (`webhook`, testlerde `fake`) destek yanıtı e-postası talebe özel
 * bir yanıt adresiyle gider: `SUPPORT_REPLY_ADDRESS` içindeki adrese
 * `+<talep><gizli>` eklenir. Gelen posta sağlayıcıdan bağımsız bir uçtan
 * (`POST /support/inbound-email`) paylaşılan gizli anahtarla alınır.
 */
import { appName } from '../mail/mail';
import { button, layout, para, type RenderedMail } from '../mail/templates';

export type InboundDriver = 'none' | 'webhook' | 'fake';

export function inboundDriver(): InboundDriver {
  const d = (process.env.SUPPORT_INBOUND_DRIVER ?? 'none').trim().toLowerCase();
  return d === 'webhook' || d === 'fake' ? d : 'none';
}

/** Talebe özel yanıt adresi; e-postayla yanıt kapalıysa ya da adres yoksa null. */
export function replyAddress(ticketId: string, secret: string, config?: { driver: InboundDriver; replyAddress: string }): string | null {
  if ((config?.driver ?? inboundDriver()) === 'none') return null;
  const base = config?.replyAddress ?? process.env.SUPPORT_REPLY_ADDRESS?.trim();
  const m = base ? /^([^@+\s]+)@([^@\s]+)$/.exec(base) : null;
  if (!m) return null;
  return `${m[1]}+${ticketId.replace(/-/g, '').toLowerCase()}${secret}@${m[2]}`;
}

/** Yanıt adresinden talep kimliği ve gizli parça. */
export function parseReplyAddress(to: string): { ticketId: string; secret: string } | null {
  const m = /\+([0-9a-f]{32})([0-9a-f]{20})@/i.exec(to);
  if (!m) return null;
  const h = m[1].toLowerCase();
  return { ticketId: `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`, secret: m[2].toLowerCase() };
}

/** "Ad <adres>" biçiminden yalnız adres. */
export function bareAddress(from: string): string {
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase();
}

/**
 * E-posta yanıtından alıntıyı ayıklar: ">" ile başlayan satırlar ve
 * "... yazdı:" / "... wrote:" satırından sonrası atılır.
 */
export function stripQuoted(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*>/.test(line)) continue;
    if (/(yazdı|wrote):\s*$/i.test(line.trim()) || /^-{2,}\s*(Original Message|Özgün ileti|Orijinal mesaj)/i.test(line.trim())) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

export function supportReplyMail(p: { name: string; number: number; subject: string; reply: string; link: string; canReplyByEmail: boolean }): RenderedMail {
  const subject = `Destek talebiniz yanıtlandı (#${p.number})`;
  const how = p.canReplyByEmail ? 'Bu e-postayı yanıtlayarak ya da talep sayfasından yazışmaya devam edebilirsiniz.' : 'Yazışmaya talep sayfasından devam edebilirsiniz.';
  const text = `Merhaba ${p.name},\n\n"${p.subject}" konulu destek talebiniz yanıtlandı:\n\n${p.reply}\n\n${how}\n${p.link}`;
  const html = layout({
    heading: subject,
    preheader: `"${p.subject}" konulu talebinize yanıt var.`,
    body: para(`Merhaba ${p.name},`) + para(`"${p.subject}" konulu destek talebiniz yanıtlandı:`) + para(p.reply) + button(p.link, 'Talebi aç') + para(how),
    footer: `${appName()} destek ekibi`,
  });
  return { subject, text, html };
}

export function supportTeamNoticeMail(p: { accountName: string; number: number; category: string; subject: string; body: string; createdBy: string }): RenderedMail {
  const subject = `Yeni destek talebi: ${p.accountName} #${p.number} (${p.category})`;
  const text = `${p.createdBy} yeni bir destek talebi açtı.\n\nKonu: ${p.subject}\n\n${p.body}\n\nYanıtlamak için platform panelindeki destek kutusunu açın.`;
  const html = layout({
    heading: subject,
    preheader: p.subject,
    body: para(`${p.createdBy} yeni bir destek talebi açtı.`) + para(`Konu: ${p.subject}`) + para(p.body) + para('Yanıtlamak için platform panelindeki destek kutusunu açın.'),
    footer: `${appName()} platform bildirimi`,
  });
  return { subject, text, html };
}
