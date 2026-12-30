/** Bir soruyla sağlayıcıya giden dosyalar. */
export interface DocumentFile { mimeType: string; bytes: Buffer }

/** Bütün dosyalar, kişinin seçtiği sırayla. */
export const questionFiles = (input: DocumentFile & { more?: DocumentFile[] }): DocumentFile[] => [input, ...(input.more ?? [])];
