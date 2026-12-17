// No input database, backup file, credentials, network listener or existing cluster.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import pg from 'pg';

if (process.argv.length !== 2 || process.platform !== 'linux' || process.getuid() === 0)
  throw Error('Parametresiz, yönetici olmayan Linux kullanıcısı ile çalıştırın.');
process.umask(0o077);
const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const local = '/workspace/pg/node_modules/@embedded-postgres/linux-x64/native/bin';
const system = '/usr/lib/postgresql/16/bin';
const bin = existsSync(system + '/initdb') ? system : local;
const logical = ['pg_dump','pg_restore'].every(x => existsSync(system + '/' + x));
const work = mkdtempSync('/tmp/ik-dr-');
const env = { HOME:work, TMPDIR:work, PATH:system + ':/usr/bin:/bin', LANG:'C', TZ:'UTC',
  PGPASSFILE:'/dev/null', CHECKPOINT_DISABLE:'1', PRISMA_HIDE_UPDATE_MESSAGE:'1' };
// pg also consults PG* defaults in the parent process.
process.env = {...env};
const socket = work + '/sock';
const url = 'postgresql://postgres@localhost:5432/postgres?host=' + encodeURIComponent(socket);
const app = 'restore_app';
const tool = (name, args, extra={}) => execFileSync(name, args, {cwd:work, env:{...env,...extra},encoding:'utf8'});
const data = work + '/source';
const restored = work + '/restored';
const roleSQL = 'CREATE ROLE ' + app + ' LOGIN NOSUPERUSER NOBYPASSRLS';
let active;
function start(path, fresh) {
  if (fresh) tool(bin+'/initdb',['-D',path,'-U','postgres','--auth-local=trust','--auth-host=reject','-E','UTF8','--locale=C','--data-checksums']);
  active = path;
  tool(bin+'/pg_ctl',['-D',path,'-l',work+'/pg.log','-o',"-h '' -k "+socket+" -p 5432 -c unix_socket_permissions=0700",'-w','start']);
}
function stop() {
  if (active && existsSync(active+'/postmaster.pid'))
    tool(bin+'/pg_ctl',['-D',active,'-m','fast','-w','stop']);
  active = undefined;
}
async function connect(user, fn) {
  const db = new pg.Client({user, host:socket, port:5432, database:'postgres', ssl:false, connectionTimeoutMillis:5000});
  await db.connect();
  try {
    const run = async(sql, values) => (await db.query(sql,values)).rows;
    assert.equal((await run('SHOW listen_addresses'))[0].listen_addresses,'');
    if (user === 'postgres') assert.equal((await run('SHOW data_directory'))[0].data_directory, active);
    return await fn(run);
  } finally { await db.end(); }
}
const accounts = [randomUUID(),randomUUID()];
async function seed(q) {
  await q(roleSQL);
  for (const a of accounts) {
    const b=randomUUID(), s=randomUUID(), t=randomUUID(), d=randomUUID(), m=randomUUID();
    await q("INSERT INTO accounts(id,name,updated_at) VALUES($1,'Demo',now())",[a]);
    await q("INSERT INTO businesses(id,account_id,name,updated_at) VALUES($1,$2,'Demo',now())",[b,a]);
    await q("INSERT INTO branches(id,account_id,business_id,name,updated_at) VALUES($1,$2,$3,'Demo',now())",[s,a,b]);
    await q("INSERT INTO pos_tickets(id,account_id,business_id,branch_id,number,opened_by_name,updated_at) VALUES($1,$2,$3,$4,1,'Demo',now())",[t,a,b,s]);
    await q(`INSERT INTO pos_deliveries(id,account_id,branch_id,ticket_id,client_op_id,channel,courier,status,payment_channel,items,note,timeline,commission_bp,kitchen_due)
      VALUES($1,$2,$3,$4,$5,'PHONE','SELF','ACCEPTED','CASH','[]','','[]',0,now()-interval '1 hour')`,[d,a,s,t,randomUUID()]);
    await q("INSERT INTO pos_cash_movements(id,account_id,branch_id,member_id,actor,kind,amount) VALUES($1,$2,$3,$4,'Demo','IN',12345)",[randomUUID(),a,s,m]);
    await q(`INSERT INTO ai_setup_holds(account_id,request_id,membership_id,branch_id,model,feature,credits,period,expires_at)
      VALUES($1,$2,$3,$4,'demo','guide',3,'2026-12',now()-interval '1 hour')`,[a,randomUUID(),m,s]);
  }
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function snapshot(q) {
  const migrations = await q('SELECT migration_name, checksum, finished_at IS NOT NULL AND rolled_back_at IS NULL AS ok FROM _prisma_migrations ORDER BY migration_name');
  const names = readdirSync(work+'/prisma/migrations').filter(x=>/^\d/.test(x)).sort();
  assert.ok(names.length);
  assert.deepEqual(migrations,names.map(name=>({migration_name:name, checksum:sha(readFileSync(work+'/prisma/migrations/'+name+'/migration.sql')),ok:true})));
  const schema = [];
  for (const sql of [
    "SELECT table_name,column_name,ordinal_position,udt_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY 1,3",
    "SELECT indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY indexdef",
    "SELECT tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' ORDER BY 1,2",
    "SELECT c.relname,conname,pg_get_constraintdef(k.oid) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE c.relnamespace='public'::regnamespace ORDER BY 1,2",
    "SELECT pg_get_functiondef(oid) FROM pg_proc WHERE pronamespace='public'::regnamespace AND prokind='f' ORDER BY 1"
  ]) schema.push(await q(sql));
  const tables = await q("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname");
  const rows = {};
  for (const {relname} of tables) {
    assert.match(relname,/^[a-zA-Z0-9_]+$/);
    const list = await q('SELECT to_jsonb(t)::text AS value FROM "' + relname + '" t ORDER BY to_jsonb(t)::text COLLATE "C"');
    rows[relname] = [list.length,sha(JSON.stringify(list))];
  }
  return {migrations:migrations.length, tables:tables.length, rls:tables.filter(t=>t.relrowsecurity).length, schema:sha(JSON.stringify([schema,tables])),rows};
}
async function isolate(q) {
  const tables = ['pos_deliveries','pos_cash_movements','ai_setup_holds'];
  for (const t of tables) assert.equal((await q('SELECT 1 FROM '+t)).length,0);
  for (const a of accounts) {
    await q("SELECT set_config('app.account_id',$1,false)",[a]);
    for (const t of tables) assert.deepEqual(await q('SELECT account_id FROM '+t),[{account_id:a}]);
    const [v] = await q(`SELECT
      (SELECT count(*)::int FROM pos_deliveries WHERE kitchen_at IS NULL AND kitchen_due<=now() AND status='ACCEPTED') AS due,
      (SELECT sum(amount)::int FROM pos_cash_movements) AS cash,
      (SELECT sum(credits)::int FROM ai_setup_holds WHERE state='reserved' AND expires_at<now()) AS held`);
    assert.deepEqual(v,{due:1,cash:12345,held:3});
    await assert.rejects(q('UPDATE pos_cash_movements SET account_id=$1',[accounts.find(x=>x!==a)]),{code:'42501'});
  }
}
function cleanup() {
  stop();
  rmSync(work,{recursive:true,force:true});
}
for (const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal, () => {
  cleanup();
  process.exit(1);
});
function grants() {
  tool(process.execPath,[work+'/apply-app-role.js'],{DATABASE_URL:url,APP_DB_ROLE:app,NODE_PATH:repo+'/node_modules'});
}
try {
  assert.match(tool(bin+'/pg_ctl',['--version']),/ 16\./);
  mkdirSync(socket);
  cpSync(repo+'/apps/api/prisma/migrations',work+'/prisma/migrations',{recursive:true});
  cpSync(repo+'/apps/api/prisma/schema.prisma',work+'/prisma/schema.prisma');
  cpSync(repo+'/apps/api/scripts/apply-app-role.js',work+'/apply-app-role.js');
  start(data,true);
  tool(process.execPath,[repo+'/node_modules/prisma/build/index.js','migrate','deploy'],{DATABASE_URL:url,APP_DATABASE_URL:url});
  await connect('postgres',seed);
  grants();
  await connect(app,isolate);
  const before = await connect('postgres',snapshot);
  let archive;
  if (logical) {
    tool('/bin/bash',[repo+'/scripts/backup.sh'],{BACKUP_DATABASE_URL:url,BACKUP_DIR:work});
    archive = work+'/'+readdirSync(work).find(f=>f.endsWith('.dump'));
    assert.equal(readFileSync(archive+'.sha256','utf8').split(' ')[0],sha(readFileSync(archive)));
    stop();
    start(restored,true);
    await connect('postgres',q=>q(roleSQL));
    tool(system+'/pg_restore',['--no-owner','--no-privileges','--exit-on-error','--dbname='+url,archive]);
  } else {
    stop();
    archive = work+'/cold.tar.gz';
    tool('tar',['-czf',archive,'-C',data,'.']);
    const checksum = sha(readFileSync(archive));
    mkdirSync(restored);
    cpSync(archive,work+'/copy.tar.gz');
    assert.equal(sha(readFileSync(work+'/copy.tar.gz')),checksum);
    tool('tar',['-xzf',work+'/copy.tar.gz','-C',restored]);
    start(restored,false);
  }
  grants();
  const after = await connect('postgres',snapshot);
  assert.deepEqual(after,before);
  await connect(app,isolate);
  // Negative control: preserve counts while changing one cash amount.
  await connect('postgres',async q => {
    await q('BEGIN');
    await q('UPDATE pos_cash_movements SET amount=amount+1 WHERE account_id=$1',[accounts[0]]);
    const changed = await snapshot(q);
    assert.equal(changed.rows.pos_cash_movements[0],before.rows.pos_cash_movements[0]);
    assert.notEqual(changed.rows.pos_cash_movements[1],before.rows.pos_cash_movements[1]);
    await q('ROLLBACK');
  });
  console.log('Olumsuz kontrol geçti. Tek kuruşluk değişim satır sayısı aynı kaldığında da saptandı.');
  console.log(logical?'PostgreSQL 16 pg_dump / pg_restore':'PostgreSQL 16 kapalı küme kopyası · pg_dump ve pg_restore sınanmadı');
  console.log('SHA-256 ve satır içerikleri eşleşti.',after.migrations,'migration,',after.tables,'tablo,',after.rls,'RLS.');
  console.log('İki hesap yalıtıldı. Her birinde 1 bekleyen mutfak gönderimi, 12345 kuruş kasa hareketi ve süresi dolan 3 kredi korundu.');
} finally {
  cleanup();
}
