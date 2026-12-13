/**
 * Ortak dışa aktarma menüsü: Excel, CSV, PDF (tarayıcının "PDF olarak
 * kaydet" seçeneğiyle) ve yazdır. Tablo ekranda nasıl süzüldüyse öyle
 * çıkar; dosya tarayıcıda oluşur.
 */
import FileDownloadIcon from '@mui/icons-material/FileDownloadOutlined';
import { Button, ListItemText, Menu, MenuItem } from '@mui/material';
import { useState } from 'react';

import { saveBlob } from '../../lib/download';
import { buildCsv, buildXlsx, type ExportTable, fileNameOf, printHtml } from './exportTable';

export type ExportFormat = 'xlsx' | 'csv' | 'pdf' | 'print';

const ITEMS: { format: ExportFormat; label: string; hint: string }[] = [
  { format: 'xlsx', label: 'Excel', hint: '.xlsx dosyası' },
  { format: 'csv', label: 'CSV', hint: 'Noktalı virgülle ayrılmış' },
  { format: 'pdf', label: 'PDF', hint: 'Yazdırma penceresinde "PDF olarak kaydet"' },
  { format: 'print', label: 'Yazdır', hint: 'Sade tablo sayfası' },
];

/** Yazdırma sayfasını gizli bir çerçevede açar; açılır pencere engelinden etkilenmez. */
export function openPrint(html: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc || !frame.contentWindow) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  const win = frame.contentWindow;
  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  win.addEventListener?.('afterprint', cleanup);
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } catch {
      // Test ortamı gibi yazdırmanın olmadığı yerlerde sessizce geçer.
    }
    cleanup();
  }, 50);
}

export function exportTable(t: ExportTable, format: ExportFormat) {
  if (format === 'xlsx') saveBlob(new Blob([buildXlsx(t)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileNameOf(t.title, 'xlsx'));
  else if (format === 'csv') saveBlob(new Blob([buildCsv(t)], { type: 'text/csv;charset=utf-8' }), fileNameOf(t.title, 'csv'));
  else openPrint(printHtml(t));
}

export function ExportMenu({
  table,
  formats = ['xlsx', 'csv', 'pdf', 'print'],
  disabled,
  label = 'Dışa aktar',
}: {
  /** Menü açılınca çağrılır; ekrandaki süzülmüş satırları verir. */
  table: () => ExportTable;
  formats?: ExportFormat[];
  disabled?: boolean;
  label?: string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <Button
        variant="outlined"
        color="inherit"
        size="small"
        startIcon={<FileDownloadIcon />}
        disabled={disabled}
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="menu"
        sx={{ borderColor: 'divider' }}
      >
        {label}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {ITEMS.filter((i) => formats.includes(i.format)).map((i) => (
          <MenuItem
            key={i.format}
            onClick={() => {
              setAnchor(null);
              exportTable(table(), i.format);
            }}
          >
            <ListItemText primary={i.label} secondary={i.hint} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
