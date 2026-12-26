---
description: Give the one-liner to update PF2 Search production on the VPS
---

# Update production

When the user asks to update prod, give them this command to run **on the VPS** at `administrator@vps-jxnm` (do not SSH from the agent unless keys work).

Repo path: `~/node-sites/pf2-search`
App path: `~/node-sites/pf2-search/pf2-monster-search`
PM2 process: `pf2-api`
Live site: `https://pf2.unwhelm.online`

`updates.json` is generated on build and is often dirty on the VPS. Discard it before `git pull`. If pull refuses because of other local edits to tracked files, `git checkout --` those paths (or stash) — do not commit VPS-only drift.

**Node 24** is required for `npm run build` (Vite 8). PM2 already runs `pf2-api` with nvm Node 24; load nvm for install/build too. System `/usr/bin/node` (18.x) will fail the client build.

One line:

```bash
cd ~/node-sites/pf2-search && git checkout -- pf2-monster-search/client/public/updates.json 2>/dev/null; git pull --ff-only && cd pf2-monster-search && source ~/.nvm/nvm.sh && nvm use 24 && npm run install:all && npm run build && pm2 restart pf2-api
```

After restart, they can confirm with:

```bash
pm2 logs pf2-api --lines 25 --nostream
curl -sS http://127.0.0.1:3333/api/health
```

Do not change `server/.env` unless they asked. Keep `ENABLE_ART` as already set on prod.

Before the first restart of the admin-unlock change, `server/.env` on the VPS must set `ADMIN_UNLOCK_SECRET` and `ADMIN_COOKIE_SECRET` (two different values, each at least 16 characters). If either is missing, `/api/admin/unlock` returns 503 and custom-creature edits stay locked. Do not put those values in git. `ENABLE_ART_PWD` stays the easy art password. Leave `DEBUG_SQL` unset. `TRUST_PROXY_HOPS=1` matches the nginx hop.
