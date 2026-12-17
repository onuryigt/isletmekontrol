// Yerel Mac ve Windows deneme paketleri. Başka veritabanlarını veya servisleri kullanmaz.
import { spawn, execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

if (process.env.POS_DEMO !== 'local' || process.env.POS_MAC_DEMO !== '1' || process.env.NODE_ENV === 'production') {
  throw Error('Kasa.command ile başlatın.');
}
process.umask(0o077);
const windows = process.platform === 'win32';
const firma = process.argv.includes('--firma');
if (windows && (!process.stdout.isTTY || process.arch !== 'x64' || process.env.PRIVATE_RC6 || process.argv.length !== (firma ? 3 : 2) ||
    !process.env.LOCALAPPDATA || !process.cwd().toLowerCase().startsWith(resolve(process.env.LOCALAPPDATA,'IKDeneme').toLowerCase() + '\\'))) {
  throw Error('Yalnız Windows x64 kullanıcı klasöründe yerel deneme desteklenir.');
}
if (firma && (process.argv.length !== 3 || process.env.PRIVATE_RC6 === '1')) {
  throw Error('Firma.command yalnızca yerel ve ayrı bir kurulumla açılır.');
}
const base = resolve(firma ? '.kasa/firma' : '.kasa');
mkdirSync(base, {recursive:true});
const bin = resolve(process.env.PRIVATE_RC6 === '1' ? 'deploy/private-rc6' : '.kasa', 'node_modules/@embedded-postgres', windows ? 'windows-x64' : process.platform + '-' + process.arch, 'native/bin');
const pgTool = name => resolve(bin, windows ? name + '.exe' : name);
const data = resolve(base,'data');
const path = name => resolve(base,name);
const host = '127.0.0.1';
const dbPort = firma ? 35192 : 34192;
const apiPort = firma ? 35191 : 34191;
const hosted = process.argv.includes('--private-preview') && !!process.env.CODEX_PREVIEW_HOST && process.platform === 'linux';
const webPort = firma ? 35190 : hosted ? 3000 : 34190;
const site = 'http://127.0.0.1:' + webPort;
const key = name => {
  const file = path(name);
  if (!existsSync(file)) writeFileSync(file,randomBytes(32).toString('hex'),{flag:'wx'});
  const value = readFileSync(file,'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(value)) throw Error('Yerel anahtar okunamadı.');
  return value;
};
// A per-install seed keeps synthetic login details out of the preview and database.
function demoStaff() {
  const seed = key('team');
  return [1, 2].map(index => {
    const part = field => createHmac('sha256', seed).update('staff:' + index + ':' + field).digest('hex');
    return {
      email: 'firma-' + part('email').slice(0, 16) + '@example.invalid',
      password: 'Demo-' + part('password').slice(0, 36),
      name: 'Deneme Ekip ' + index,
    };
  });
}
const owner = key('owner');
const app = key('app');
const database = '@127.0.0.1:' + dbPort + '/postgres';
const pathForEngine = name => resolve('.kasa',name);
const env = {
  ...(firma ? {
    HOME:process.env.HOME, PATH:process.env.PATH, TMPDIR:process.env.TMPDIR, LANG:process.env.LANG,
    POS_MAC_DEMO:'1', POS_DEMO:'local', PLATFORM_2FA_KEY:key('totp'), PLATFORM_2FA_ISSUER:'Firma yerel deneme',
  } : process.env),
  ...(windows ? {
    SystemRoot:process.env.SystemRoot, USERPROFILE:process.env.USERPROFILE, TEMP:process.env.TEMP, TMP:process.env.TMP,
    APPDATA:process.env.APPDATA, LOCALAPPDATA:process.env.LOCALAPPDATA, ComSpec:process.env.ComSpec,
    PROCESSOR_ARCHITECTURE:process.env.PROCESSOR_ARCHITECTURE, PATHEXT:process.env.PATHEXT,
    PRISMA_SCHEMA_ENGINE_BINARY:pathForEngine('schema-engine.exe'), PRISMA_QUERY_ENGINE_LIBRARY:pathForEngine('query_engine.dll.node'),
    CHECKPOINT_DISABLE:'1', PRISMA_HIDE_UPDATE_MESSAGE:'1',
  } : {}),
  POS_FIRMA_DEMO:firma ? '1' : '0', DELIVERY_PLATFORM_DRIVER:'fake', DELIVERY_BRIDGE_ORIGIN:'', POS_ONBOARDING_AI_BRANCHES:'', POS_ONBOARDING_OPENAI_KEY:'', NODE_ENV:'development', PORT:String(apiPort), APP_URL:site,
  DATABASE_URL:'postgresql://postgres:'+owner+database,
  APP_DATABASE_URL:'postgresql://pos_demo_user:'+app+database, APP_DB_ROLE:'pos_demo_user',
  JWT_SECRET:key('jwt'), MAIL_DRIVER:'log', LOG_FORMAT:'text', PHONE_VERIFY_DRIVER:'none',
  PAYMENT_DRIVER:'fake', CARD_TERMINAL_DRIVER:'fake', FISCAL_DRIVER:'fake', SENTRY_DSN:'',
};
const logPath = firma ? '.kasa/firma/kasa.log' : '.kasa/kasa.log';
const log = openSync(path('kasa.log'),'a');
const children = [];
const stdio = ['ignore',log,log];
let started = false;
let closing = false;
let apiChild;
const running = child => child && child.exitCode === null && child.signalCode === null;
function finish() {
  closing = true;
  for (const child of children) if (running(child)) child.kill('SIGKILL');
  if (started) {
    started = false;
    try { execFileSync(pgTool('pg_ctl'),['-D',data,'-m','fast','-w','stop'],{stdio}); }
    catch { console.error('Veritabanı kapanışı için '+logPath+' dosyasına bakın.'); }
  }
}
async function stop(signal, code) {
  if (closing) return;
  closing = true;
  const api = apiChild;
  for (const child of children) if (child !== api && running(child)) child.kill('SIGTERM');
  if (running(api)) {
    console.log('Kasa işlemleri tamamlanıyor. Lütfen bekleyin…');
    const exited = new Promise(done => api.once('exit', done));
    // Ctrl+C reaches every attached console process. Windows child.kill()
    // force-terminates even with SIGTERM, so let Nest process the console signal.
    if (signal !== 'SIGINT' && !windows) api.kill('SIGTERM');
    if (signal === 'SIGINT' && !windows) {
      // Some supervisors signal only the launcher. Give group SIGINT time
      // to reach the child first, avoiding a second signal during its hooks.
      setTimeout(() => { if (running(api)) api.kill('SIGINT'); }, 250).unref();
    }
    await Promise.race([exited, delay(10_000)]);
  }
  finish();
  process.exit(code);
}
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.on(signal,()=>{void stop(signal,0);});
process.once('exit',finish);
async function free(port) {
  await new Promise((ok,fail)=>{
    const server = createServer();
    server.once('error',()=>fail(Error(port+' numaralı bağlantı noktası dolu. Çalışan bir kasa varsa onu kullanın.')));
    server.listen(port,host,()=>server.close(ok));
  });
}
async function start(args,url,cwd=process.cwd()) {
  const childEnv = { ...env };
  if (!hosted && process.env.PRIVATE_RC6 !== '1') {
    // Runtime uses the restricted database user. The preview requires no server secrets.
    childEnv.DATABASE_URL = childEnv.APP_DATABASE_URL;
    if (args[0] === 'scripts/pos-preview.mjs') {
      for (const secret of ['DATABASE_URL','APP_DATABASE_URL','PLATFORM_2FA_KEY','JWT_SECRET']) delete childEnv[secret];
    }
  }
  const child = spawn(process.execPath,args,{cwd,env:childEnv,stdio});
  children.push(child);
  if (args[0] === 'dist/main.js') apiChild = child;
  child.on('exit',()=>{ if(!closing){
    setTimeout(() => {
      if (closing) return;
      console.error('Yerel servis kapandı. '+logPath+' dosyasını kontrol edin.');
      void stop('exit',1);
    },100);
  } });
  for(let i=0;i<120;i++){
    try {
      const r=await fetch(url,{signal:AbortSignal.timeout(1500)});
      if(r.ok && !closing) return;
    } catch {}
    await delay(500);
  }
  throw Error('Servis başlamadı. '+logPath+' dosyasını kontrol edin.');
}
async function main() {
  for(const port of [webPort,apiPort,dbPort]) await free(port);
  const file = path('deneme.json');
  const fresh = !existsSync(resolve(data,'PG_VERSION'));
  if (firma && (fresh ? existsSync(file) : !existsSync(file))) throw Error('Firma kurulumu eksik. ZIP dosyasını yeni ve boş bir klasöre açın.');
  console.log('Özel deneme veritabanı açılıyor…');
  if (fresh) {
    execFileSync(pgTool('initdb'),['-D',data,'-U','postgres','--pwfile='+path('owner'),'--auth=scram-sha-256','--encoding=UTF8','--locale=C'],{stdio});
  }
  execFileSync(pgTool('pg_ctl'),['-D',data,'-l',path('postgres.log'),'-o',"-p "+dbPort+" -h 127.0.0.1"+(windows ? "" : " -k ''"),'-w','start'],{stdio});
  started = true;
  const db = new pg.Client({connectionString:env.DATABASE_URL});
  await db.connect();
  try {
    const found = await db.query("SELECT 1 FROM pg_roles WHERE rolname='pos_demo_user'");
    if (!found.rowCount) await db.query("CREATE ROLE pos_demo_user LOGIN PASSWORD '"+app+"' NOSUPERUSER NOBYPASSRLS");
  } finally { await db.end(); }
  console.log('Tablolar ve kasa hazırlanıyor…');
  const options = {cwd:resolve('apps/api'),env,stdio};
  execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'migrate','deploy'],options);
  execFileSync(process.execPath,['scripts/apply-app-role.js'],options);
  if (firma && fresh) {
    const ownerDb = new pg.Client({ connectionString:env.DATABASE_URL });
    await ownerDb.connect();
    try {
      const users = await ownerDb.query('SELECT 1 FROM users LIMIT 1');
      if (users.rowCount) throw Error('Firma deneme veritabanı boş değil.');
    } finally { await ownerDb.end(); }
  }
  await start(['dist/main.js'],'http://127.0.0.1:'+apiPort+'/health',options.cwd);
  if (!existsSync(file) || process.argv.includes('--new')) {
    const result = execFileSync(process.execPath,['scripts/pos-demo.mjs'],{env,stdio:['ignore','pipe',log],encoding:'utf8'});
    const created = JSON.parse(result);
    if (firma) {
      // Startup never grants a stored account. Only the freshly signed-up synthetic user
      // is eligible, and only on the same launch that created this empty cluster.
      if (!fresh || !/^pos-demo-[0-9a-f]{10}@example[.]invalid$/.test(created.email)) {
        throw Error('Firma için yeni ve yerel bir deneme kullanıcısı gerekli.');
      }
      const ownerDb = new pg.Client({ connectionString:env.DATABASE_URL });
      await ownerDb.connect();
      try {
        const { hashPassword } = await import('../apps/api/dist/auth/password.js');
        await ownerDb.query('BEGIN');
        for (const member of demoStaff()) {
          // No memberships or platform permissions. The owner assigns each role after TOTP.
          await ownerDb.query(`
            INSERT INTO users (id, email, full_name, password_hash, email_verified_at, created_at, updated_at)
            VALUES (gen_random_uuid(), $1, $2, $3, now(), now(), now())
          `, [member.email, member.name, await hashPassword(member.password)]);
        }
        const granted = await ownerDb.query(`
          WITH created AS (
            INSERT INTO platform_admins (id, user_id, role, created_at, updated_at)
            SELECT gen_random_uuid(), u.id, 'ADMIN', now(), now()
            FROM users u JOIN memberships m ON m.user_id = u.id
            WHERE u.id = $1 AND u.email = $2 AND m.account_id = $3
              AND NOT EXISTS (SELECT 1 FROM platform_admins)
            RETURNING user_id
          )
          INSERT INTO platform_audit_logs (id, actor_user_id, action, target_type, target_id, meta, created_at)
          SELECT gen_random_uuid(), NULL, 'cli.admin_added', 'platform_admin', user_id,
            '{"localDemo":true,"role":"ADMIN"}'::jsonb, now() FROM created
        `, [created.userId, created.email, created.accountId]);
        if (granted.rowCount !== 1) throw Error('Yerel firma hesabı doğrulanamadı.');
        await ownerDb.query('COMMIT');
      } catch (error) {
        await ownerDb.query('ROLLBACK');
        throw error;
      } finally { await ownerDb.end(); }
    }
    writeFileSync(file,result,firma ? { flag:'wx', mode:0o600 } : undefined);
  }
  const account = JSON.parse(readFileSync(file,'utf8'));
  if (process.env.PRIVATE_RC6 === '1') {
    const { serve } = await import('../deploy/private-rc6/server.mjs');
    serve(account);
    return;
  }
  await start(['scripts/pos-preview.mjs',file,...(hosted ? ['--private-preview'] : [])],site+'/api/health');
  if (hosted) return;
  if (firma) {
    console.log('\nFirma denemesi   ' + site + '/yonetim');
    if (process.stdout.isTTY) {
      console.log('Yerel kullanıcı   ' + account.email + '\nYerel parola   ' + account.password);
      console.log('Örnek kasa   ' + site + '/deneme  ·  Kasa sorumlusu PIN   ' + account.pin);
      if (existsSync(path('team'))) {
        console.log('\nEkip denemesi   ' + site + '/yonetim/ekip');
        console.log('Bu hesaplar başlangıçta yetkisizdir. Görevleri yönetici olarak siz seçin.');
        for (const member of demoStaff()) console.log(member.name + '   ' + member.email + '   ' + member.password);
        console.log('Üyeyi ayrı bir gizli pencerede deneyin. Her üye kendi doğrulayıcısını kurar.\n');
      }
    }
    console.log('Girişten sonra yönetim bağlantısını açın. İlk girişte doğrulayıcı uygulamanızı kurun.');
    console.log('Yalnızca örnek veriler kullanın. Terminali ve klasörü paylaşmayın. Çıkış için Control + C.');
    if(process.platform==='darwin') execFileSync('/usr/bin/open',[site+'/yonetim']);
    return;
  }
  console.log('\nDeneme Kasa Sorumlusu    PIN  '+account.pin+'\n'+site+'/\n\nKasa açıkken bu pencereyi açık tutun. Bitince Control + C ile kapatın.');
  if(account.waiterPin) console.log('Deneme Garsonu    PIN  '+account.waiterPin);
  if((windows || process.platform==='darwin') && process.stdout.isTTY && account.email?.endsWith('@example.invalid')) {
    console.log('\nYerel deneme paneli   '+site+'/giris\nÖrnek kullanıcı   '+account.email+'\nÖrnek parola   '+account.password);
    console.log('Menü asistanı   '+site+'/panel/satis-ekrani/katalog?kurulum=1\nBu pencereyi ve deneme parolasını paylaşmayın.');
  }
  if(process.platform==='darwin') execFileSync('/usr/bin/open',[site+'/']);
}
main().catch(error=>{
  console.error(error.message.split('\n')[0]);
  console.error('Başlatma durdu. Ayrıntılar '+logPath+' dosyasında.');
  void stop('error',1);
});
