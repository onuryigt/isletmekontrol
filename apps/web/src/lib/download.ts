/** Tarayıcıda bir dosyayı indirir (blob → geçici bağlantı). */
export function saveBlob(blob: Blob, filename: string) {
  if (typeof URL.createObjectURL !== 'function') return;
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  // Gecikmeli temizlik, bağlantıyı oluşturan ortama ait olmalı.
  const release = URL.revokeObjectURL.bind(URL, url);
  try {
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    setTimeout(release, 1000);
  }
}
