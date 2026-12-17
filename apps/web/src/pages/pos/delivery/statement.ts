export const MAX_STATEMENT_BYTES = 256 * 1024;
type StatementRow = { externalId: string; total: number; cancelled: boolean };

type SettlementRow = {
  externalId: string; gross: number; refund: number; commission: number; deductions: number; net: number;
};

function parseKurus(value: string, line: number, signed = false) {
  const negative = signed && value.startsWith('-');
  // Convert the two components separately. Never round a floating-point TL value.
  const parts = /^(0|[1-9][0-9]{0,7})(?:,([0-9]{1,2}))?$/.exec(negative ? value.slice(1) : value);
  if (!parts) throw new Error(`${line}. satırda tutarı binlik ayırıcı olmadan yazın. Kuruş için virgül kullanın (120,50).`);
  const total = Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'));
  if (total > 2147483647) throw new Error(`${line}. satırdaki tutar 21474836,47 TL sınırını aşıyor.`);
  return negative && total !== 0 ? -total : total;
}

/** No inferred columns, quoted CSV or partial imports. */
function readRows(text: string, columns: string[]) {
  if (typeof text !== 'string' || !text.length) throw new Error('Karşılaştırmak için sipariş listesini girin.');
  if (text.length > MAX_STATEMENT_BYTES || new TextEncoder().encode(text).byteLength > MAX_STATEMENT_BYTES) {
    throw new Error('Sipariş listesi 256 KB sınırını aşıyor. Listeyi daha küçük parçalara ayırın.');
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const header = lines.shift();
  const separator = [';', '\t'].find(delimiter => header === columns.join(delimiter));
  if (!separator) {
    throw new Error(`İlk satırda yalnızca ${columns.slice(0, -1).join(', ')} ve ${columns.at(-1)} sütunlarını bu sırayla kullanın. Sütunları noktalı virgül veya sekmeyle ayırın.`);
  }
  if (!lines.length || lines.length > 500) throw new Error('Başlık dışında 1 ile 500 arasında sipariş satırı olmalı.');

  const seen = new Set<string>();
  return lines.map((row, index) => {
    const line = index + 2;
    const fields = row.split(separator);
    if (fields.length !== columns.length) throw new Error(`${line}. satırda yalnızca ${columns.length} sütun olmalı. Başlıktaki ayırıcıyı kullanın.`);
    const [externalId] = fields;
    // Never trim or normalize a platform ID into a different order number.
    if (!externalId || externalId !== externalId.trim() || [...externalId].length > 100 ||
        /[;"\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\uFFFD]/u.test(externalId)) {
      throw new Error(`${line}. satırda sipariş numarası geçersiz. En fazla 100 karakter kullanın. Başında veya sonunda boşluk bırakmayın.`);
    }
    if (seen.has(externalId)) throw new Error(`${line}. satırda sipariş numarası tekrarlanıyor. Her siparişi bir kez ekleyin.`);
    seen.add(externalId);
    return { fields, line };
  });
}

export function parseStatement(text: string): StatementRow[] {
  return readRows(text, ['Sipariş No', 'Tutar', 'Durum']).map(({ fields, line }) => {
    const [externalId, amount, status] = fields;
    const total = parseKurus(amount, line);
    if (status !== 'Aktif' && status !== 'İptal') throw new Error(`${line}. satırdaki durum Aktif veya İptal olmalı.`);
    return { externalId, total, cancelled: status === 'İptal' };
  });
}

export function parseSettlement(text: string): SettlementRow[] {
  const columns = ['Sipariş No', 'Brüt', 'İade', 'Komisyon', 'Kesinti', 'Hakediş'];
  return readRows(text, columns).map(({ fields, line }) => {
    const [externalId, grossText, refundText, commissionText, deductionsText, netText] = fields;
    const gross = parseKurus(grossText, line);
    const refund = parseKurus(refundText, line);
    if (refund > gross) throw new Error(`${line}. satırda iade tutarı brüt tutarı aşamaz.`);
    // Preserve the reported net, including discrepancies for reconciliation.
    return {
      externalId, gross, refund,
      commission: parseKurus(commissionText, line),
      deductions: parseKurus(deductionsText, line),
      net: parseKurus(netText, line, true),
    };
  });
}
