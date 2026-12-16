import {randomBytes, scrypt} from 'node:crypto';
import {promisify} from 'node:util';
import {writeFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

export const derive = (password, salt) =>
  promisify(scrypt)(password, salt, 32, {N:65536, r:8, p:1, maxmem:128*1024*1024});

if (import.meta.main || process.argv[1]?.endsWith('/owner.mjs')) {
  const [username,password,repeat] = await Array.fromAsync(createInterface({input:process.stdin}));
  if (!username?.trim() || username.length > 80 || !password || password.length < 14 ||
      password.length > 150 || password !== repeat) throw Error('Kullanıcı adı veya parola geçersiz.');
  const salt = randomBytes(24).toString('hex');
  const hash = (await derive(password,salt)).toString('hex');
  writeFileSync('.kasa/access.json',JSON.stringify({username:username.trim(),salt,hash}),{mode:0o600,flag:'wx'});
}
