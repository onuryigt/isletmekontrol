/** e2e veritabanına doğrudan SQL (sahip rolüyle; satır güvenliğine takılmaz). Sunucu durumunu doğrulamak için. */
import { apiRequire, OWNER_URL } from './config.mjs';

const { Client } = apiRequire('pg');

export async function sql(text, params = []) {
  const c = new Client({ connectionString: OWNER_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows;
  } finally {
    await c.end();
  }
}

/** Terminalin adisyonları (en yeni sonda). */
export async function ticketsOfTerminal(terminalId) {
  return sql(
    `SELECT id, number, status, version, table_id AS "tableId", opened_by_name AS "openedBy", lock_name AS "lockName"
       FROM pos_tickets WHERE terminal_id = $1 ORDER BY opened_at, number`,
    [terminalId],
  );
}

/** Bir masadaki adisyonlar (masa adıyla, şubede tekil). */
export async function ticketsOfTable(branchId, tableName) {
  return sql(
    `SELECT t.id, t.number, t.status, t.version, t.terminal_id AS "terminalId"
       FROM pos_tickets t JOIN pos_tables tb ON tb.id = t.table_id
      WHERE tb.branch_id = $1 AND tb.name = $2 ORDER BY t.opened_at, t.number`,
    [branchId, tableName],
  );
}

export async function ticket(id) {
  const rows = await sql(`SELECT id, number, status, version, table_id AS "tableId" FROM pos_tickets WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Adisyonun silinmemiş üst kalemleri, ada göre toplam adet:
 * { Çay: 2, Simit: 1 }. "Sunucuda tam bir kez" denetimi bununla yapılır.
 */
export async function itemTotals(ticketId) {
  const rows = await sql(
    `SELECT name, SUM(quantity)::float AS qty, COUNT(*)::int AS lines
       FROM pos_ticket_lines WHERE ticket_id = $1 AND parent_line_id IS NULL AND removed_at IS NULL
      GROUP BY name ORDER BY name`,
    [ticketId],
  );
  return Object.fromEntries(rows.map((r) => [r.name, r.qty]));
}

/** Kalem satırları (kopya satır var mı bakmak için). */
export async function lines(ticketId) {
  return sql(
    `SELECT id, name, quantity::float AS qty, removed_at AS "removedAt"
       FROM pos_ticket_lines WHERE ticket_id = $1 AND parent_line_id IS NULL ORDER BY created_at`,
    [ticketId],
  );
}

/** Adisyon olayları (tür, çevrimdışı işareti, istemci işlem kimliği). */
export async function events(ticketId) {
  return sql(`SELECT * FROM pos_ticket_events WHERE ticket_id = $1 ORDER BY created_at`, [ticketId]);
}

/** Aynı clientOpId iki kez yazılmış mı (benzersiz dizin olsa da açıkça bakılır). */
export async function duplicateOpIds(ticketId) {
  return sql(
    `SELECT client_op_id, COUNT(*)::int AS n FROM pos_ticket_events
      WHERE ticket_id = $1 AND client_op_id IS NOT NULL GROUP BY client_op_id HAVING COUNT(*) > 1`,
    [ticketId],
  );
}

/** Düzenleme kirasını hemen düşürür (A cihazının kirası kesinti sırasında doldu). */
export async function expireLock(ticketId) {
  await sql(`UPDATE pos_tickets SET lock_expires_at = now() - interval '1 second' WHERE id = $1`, [ticketId]);
}

/** Eşitleme raporu tablosu (POS-10a) varsa son kayıtlar; yoksa null. */
export async function syncReports(terminalId) {
  const t = await sql(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'pos%sync%' ORDER BY table_name`);
  if (!t.length) return null;
  const name = t[0].table_name;
  const cols = await sql(`SELECT column_name FROM information_schema.columns WHERE table_name = $1`, [name]);
  const where = cols.some((c) => c.column_name === 'terminal_id') ? 'WHERE terminal_id = $1' : '';
  return sql(`SELECT * FROM "${name}" ${where} ORDER BY 1`, where ? [terminalId] : []);
}

export async function terminalRow(terminalId) {
  return (await sql(`SELECT * FROM pos_terminals WHERE id = $1`, [terminalId]))[0] ?? null;
}

/** POS-10b: adisyonun ödeme satırları (çevrimdışı işareti, istemci işlem kimliği). */
export async function payments(ticketId) {
  return sql(
    `SELECT id, kind, status, amount, tendered, change, offline, client_op_id AS "clientOpId", client_at AS "clientAt", match_status AS "matchStatus"
       FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at`,
    [ticketId],
  );
}

/** POS-10b: kesin adisyon satırı (kapanış zamanı ve çevrimdışı işaret). */
export async function ticketFull(id) {
  return (await sql(`SELECT id, number, status, closed_at AS "closedAt", paid_total AS "paidTotal", change_given AS "changeGiven", offline FROM pos_tickets WHERE id = $1`, [id]))[0] ?? null;
}
