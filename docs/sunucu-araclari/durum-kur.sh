# kullanım: durum-kur.sh <web port> <api port> <web pid> <api pid>
S=/tmp/claude-0/s/973493848732/scratchpad
export E2E_ADMIN_URL=postgresql://postgres:postgres@localhost:5434/postgres E2E_WORK_DIR=$S/e2e-is E2E_WEB_PORT=$1 E2E_API_PORT=$2
cd $S/t393/apps/web/e2e; WP=$3 AP=$4 node --input-type=module -e '
import {writeFileSync} from "node:fs"; const c=await import(process.cwd()+"/lib/config.mjs"); const {seed}=await import(process.cwd()+"/lib/seed.mjs");
writeFileSync(c.STATE_FILE, JSON.stringify({pids:{api:+process.env.AP,web:+process.env.WP},urls:{api:c.API_URL,web:c.WEB_URL},workDir:c.WORK_DIR,ref:null,startedAt:new Date().toISOString(),seed:await seed()})); console.log("tamam"); process.exit(0)'
