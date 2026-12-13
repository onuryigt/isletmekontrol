// Ajanın kalıcı durumu: kimliği, son okuma ve gönderim, son hata.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

import { writeAtomic } from './queue.js';

export class State {
  constructor(file) {
    this.file = file;
    this.data = {};
    if (existsSync(file)) {
      try {
        this.data = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        this.data = {};
      }
    }
    this.data.instanceId ??= `ajan-${randomBytes(8).toString('hex')}`;
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeAtomic(this.file, JSON.stringify(this.data, null, 2));
  }
}
