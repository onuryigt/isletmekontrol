// Keep common credentials and contact details out of requests. The API enforces its own policy.
export const sensitive = /@|:\/\/|www\.|\b[\w-]+\.[a-z]{2,}\b|(?:\d[\s().+-]*){4}|\b(?:bearer|sk-|ipc_|ikpos_)|(?:pin|şifre|parola|token|anahtar|kod)\w*\s*[:=]|[\w-]{24,}|[\x00-\x08\x0b\x0c\x0e-\x1f<>]/iu;
