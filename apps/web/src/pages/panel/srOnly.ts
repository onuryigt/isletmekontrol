/**
 * Ekran okuyucuya özel (görünmeyen) metin stili. MUI `sx`'te `width: 1`
 * %100 demektir; bu yüzden ölçüler piksel olarak yazılır (`'1px'`).
 * Panel ekranları bu tek sabiti kullanır.
 */
export const srOnly = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
} as const;
