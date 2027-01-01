# Production deploy (vps-jxnm)

Live site: https://pf2.unwhelm.online

Host: `administrator@vps-jxnm`  
Clone: `~/node-sites/pf2-search` (this GitHub repo)  
App: `~/node-sites/pf2-search/pf2-monster-search`  
PM2 process name: **`pf2-api`** (not `pf2-monster-search`)  
Listen: `127.0.0.1:3333` (nginx terminates TLS)

Do not SSH or restart from a cloud agent unless the operator asked. This file is documentation only.

## Why `git pull` fails

`client/public/updates.json` is **generated on `npm run build`** (`scripts/generate-updates.mjs`) and is also tracked. Production often has a dirty working tree after a previous build, so `git pull --ff-only` refuses.

Other tracked files (`server.js`, lockfiles, a local `ecosystem.config.cjs`) may also drift. **Do not commit VPS-only edits** back to `main`. Reset or stash those paths, pull, then re-apply only what production still needs.

`updates.json` stays in git so a fresh clone has an updates page before the first build. It is not gitignored.

## One-line update

Node **24** is required for Vite 8. Load nvm; system Node 18 will fail the client build.

```bash
cd ~/node-sites/pf2-search && git checkout -- pf2-monster-search/client/public/updates.json 2>/dev/null; git pull --ff-only && cd pf2-monster-search && source ~/.nvm/nvm.sh && nvm use 24 && npm run install:all && npm run build && pm2 restart pf2-api
```

If pull still refuses, inspect `git status` and `git checkout --` (or stash) the extra dirty paths, then retry. Do not `git reset --hard` unless you have copied any intended local ecosystem backups.

Confirm:

```bash
pm2 list
pm2 logs pf2-api --lines 25 --nostream
curl -sS http://127.0.0.1:3333/api/health
```

`pm2 restart pf2-monster-search` is the wrong name and will fail.

## Ecosystem

The live PM2 app is named `pf2-api` (see the server’s `ecosystem.config.cjs`). Keep that name so nginx and existing process lists stay valid.

Do not change `server/.env` unless asked. Art and admin secrets stay on the box, not in git.
