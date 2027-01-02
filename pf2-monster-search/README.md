# PF2 Monster Search

A split-pane React + Node/Express search screen for your `pf2.vwMonsterFull` SQL Server view.

## Install

```bash
npm run install:all
```

## Configure

Copy:

```bash
server/.env.example server/.env
```

Edit `server/.env` for your SQL Server instance/database.

Art visibility and admin edits use different secrets:

- `ENABLE_ART` / `ENABLE_ART_PWD` — easy shared password that only shows creature art. Failures are rate-limited lightly (30 failures, then 2 minutes per IP).
- `ADMIN_UNLOCK_SECRET` and `ADMIN_COOKIE_SECRET` — two different server-side secrets, each at least 16 characters. Admin unlock compares a SHA-256 digest in constant time and fails closed when either value is unset or too short. Five wrong attempts lock that IP out for 15 minutes. The admin cookie is signed with `ADMIN_COOKIE_SECRET` and is the only cookie that can create, edit, rename, delete, or upload custom creatures. The art cookie cannot grant admin.
- `TRUST_PROXY_HOPS` — set to `1` behind nginx so lockouts use the client IP.
- `DEBUG_SQL` — leave unset. Set to `true` only on a dev box to include SQL debug in API responses.

Default assumes:

- SQL Server on `localhost`
- Database `PathfinderUtil`
- Windows trusted connection
- View `pf2.vwMonsterFull`

## Run dev mode

```bash
npm run dev
```

Then open:

```text
http://localhost:5173
```

The React client proxies `/api` calls to the Express server on port `3333`.

## Run server only

```bash
npm --prefix server start
```

## Production

Build the client, then start the server. Express serves `client/dist` and the API on the same port (default `3333`):

```bash
npm run build
npm start
```

Open `http://localhost:3333` (or your server IP on that port). The UI, API (`/api/*`), schema files (`/schemas/*`), and API docs page (`/api-docs`) all run on this port. No dev server or `preview` needed.

If `client/dist` is missing, the server runs API-only until you build.

### Update the VPS (`pf2.unwhelm.online`)

Full notes (PM2 name **`pf2-api`**, `updates.json` drift, Node 24): [DEPLOY.md](DEPLOY.md).

Run on the box (`~/node-sites/pf2-search`). Discard generated `updates.json` if git refuses to pull, then install, build, and restart `pf2-api`:

```bash
cd ~/node-sites/pf2-search && git checkout -- pf2-monster-search/client/public/updates.json 2>/dev/null; git pull --ff-only && cd pf2-monster-search && source ~/.nvm/nvm.sh && nvm use 24 && npm run install:all && npm run build && pm2 restart pf2-api
```

## API

Health:

```text
GET /api/health
```

Lookup values:

```text
GET /api/lookups
```

Search:

```text
GET /api/monsters?name=dragon&levelMin=1&levelMax=10&rarity=common
```

Search routes accept `limit` (default 100, maximum 500) and `offset`. List rows omit `RawHtml`, `RawText`, `RawMD`, and `RawJson`. Load one full record from `GET /api/monsters/:monsterId`, `GET /api/spells/:spellId`, `GET /api/feats/:featId`, or `GET /api/equipment/:equipmentId`.

Custom-creature writes require the admin cookie (`POST /api/admin/unlock`). Without it those routes return `401`.

## Notes

This app expects your joined view to exist:

```sql
SELECT TOP 10 * FROM pf2.vwMonsterFull;
```

The grid can show a lot of columns, but the default layout emphasizes common encounter-building fields first.

## Art upload guardrails

Code: `server/src/art/` (hooked into `server.js` in a few places). Tests: `cd server && npm test`.

- **Creature and custom item art:** the art password can upload and replace art on canon creatures, user-generated creatures, and custom items (`PUT /api/user-equipment/:userEquipmentId/image`). Removing art still needs admin (`DELETE /api/admin/art/:type/:id`, `type` = `monster`, `user-monster`, or `user-equipment`).
- **Versioned password:** `ART_PASSWORDS` (see `server/.env.example`). The art cookie carries the version; removing a version from the env invalidates its cookies on restart.
- **File checks:** PNG/JPEG/WebP only, detected by magic bytes (declared MIME and extension ignored). Max `ART_MAX_BYTES` (5 MB) and `ART_MAX_DIMENSION` (4096 px). Every upload is re-encoded with `sharp`, which strips EXIF and anything else embedded. SVG/GIF are rejected. Large opaque uploads (≥512 px or ≥256 KB source) are stored as WebP; transparent cutouts stay PNG or WebP. Art responses send `X-Content-Type-Options: nosniff` and a sandbox CSP, and unknown stored types go out as `application/octet-stream`.
- **Rate limits:** per password version (`ART_UPLOAD_RATE_PER_VERSION`/hour) and per IP (`ART_UPLOAD_RATE_PER_IP`/hour). In-memory, so they reset on restart. Admin is exempt.
- **Audit + review queue:** every upload, removal, and revert is logged in `pf2.ArtUpload` with the target, SHA-256/size of the new art, the previous art bytes, role, password version/label, IP, user agent, and status (`pending`, `approved`, `auto_approved`, `rejected`, `rolled_back`). Pending art is hidden from viewers who aren't art or admin unlocked, until approved or `ART_AUTO_APPROVE_HOURS` passes.

Admin API (admin cookie required):

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/art/uploads?status=pending&version=3&label=&ip=&from=&to=&suspect=true&limit=100` | List uploads. `suspect=true` = uploaded with a retired password version |
| GET | `/api/admin/art/versions` | Active versions (labels only) + upload counts per version |
| POST | `/api/admin/art/uploads/:id/approve` | |
| POST | `/api/admin/art/uploads/:id/reject` | Restores the previous art (`409` if newer art exists) |
| POST | `/api/admin/art/rollback` | Body `{ version?, label?, ip?, from?, to?, suspect?, ids?, dryRun? }`. At least one filter required. Restores previous art for every matching live upload, newest first, and skips creatures that have newer art |

The client has a minimal **Settings > Review uploaded art** panel when admin is unlocked.

**Migration:** `pf2.ArtUpload` is created automatically on first use (`IF OBJECT_ID ... IS NULL`). No changes to existing tables. Run `npm install` in `server/` to get `sharp`. Before deploying, set `ART_PASSWORDS` (or keep `ENABLE_ART_PWD`, which becomes v1) and a strong `ART_COOKIE_SECRET` (admin uses `ADMIN_UNLOCK_SECRET`/`ADMIN_COOKIE_SECRET`; client IP uses `TRUST_PROXY_HOPS`). Existing art cookies (old format) stop working after deploy, so partners need to re-enter the art password once.


### Atomic custom creature artwork updates

Use `PUT /api/user-monsters/:userMonsterId/image` with exactly one `imageDataUrl` (or `imageBase64`) string. The positive user-monster ID identifies an existing record; no creature is created. Existing art/admin authorization, rate limits, sanitizer and review queue remain in force. Do not send creature fields or a full stat-block snapshot. Artwork is written to `pf2.UserMonsterImage` (1:1 with `UserMonsterId`) together with a 96px `UserMonsterThumbnail`, in the same transaction as the audit record; a locked read verifies the target exists before writing. `GET /api/user-monsters/:id/image/thumb` serves that stored thumbnail. Concurrent stat-only edits therefore do not get overwritten by an artwork request. A missing target returns 404 with no audit entry. Mixed fields return 400.

The response includes `targetId`, `sha256`, `byteLength`, `contentType`, `width` and `height` for the committed sanitized artwork, in addition to the existing `ok`, `status` and `imageUrl`. The sanitized image can differ from the input bytes. For acceptance, fetch `GET /api/user-monsters/:userMonsterId/image` (full image, not thumbnail) with the same authorized session and compare its SHA-256 to the returned digest. An intervening artwork replacement may produce a different digest; inspect before retrying. Deploy the PF2 endpoint before the AMBA caller that requires this receipt.

Run `npm --prefix server test` from the PF2 project for the handler tests. With the API running locally (`npm run dev` or `npm --prefix server start`), `node server/scripts/smoke-custom-art-local.mjs` exercises custom creature/item `imageDataUrl` intake, WebP storage, GIF rejection, and art-gated canon thumbnails. The SQL transaction-double tests assert the actual image-only statement, audit rollback, missing-target behavior, and preservation of an intervening stat edit. A real SQL Server acceptance test must additionally run a concurrent stat-only PATCH and image PUT against a disposable custom creature, verify both persisted, check the audit and compare full-image digest. No production creature is needed for this test.
