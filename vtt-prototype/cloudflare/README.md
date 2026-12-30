# Wings of Atreia VTT — Cloudflare realtime relay

Separate service from Abyss Warfront and the VTT R2 Asset Library. Keep each Worker, Durable Object namespace, and credentials separate. The GM browser remains the tabletop authority. The server only relays individually addressed packets, never stores or broadcasts private scene data, and never accepts an unauthenticated GM.

## Deployment (Cloudflare Workers Builds)

Use the existing **wings-of-atreia-realtime** Worker or create that exact name if it does not exist. Set Workers Builds Git connection:

- Repository: ArchQwynn/Wings-of-Atreia
- Production branch: vtt-cloudflare-relay during the preview; switch to main after approval/merge
- Root directory: vtt-prototype/cloudflare
- Build command: leave empty
- Deploy command: npx wrangler deploy
- Workers Builds deployment token: use a dedicated token created by Cloudflare for this Worker; do not put it in source, a URL, or chat.
- Existing wrangler.toml declares GAME_ROOMS / GameRoom as a SQLite Durable Object (migration v1). Do not create a second namespace or delete existing data.

Expected endpoint (verify against dashboard's actual URL):
https://wings-of-atreia-realtime.zafraclark.workers.dev/api/health
Expected stage: vtt-relay-v1, binding:true.

If the actual Worker URL differs, update PROD in multiplayer/relay-peer.js to the exact HTTPS Worker hostname before merging. The existing GitHub Pages frontend can call the relay cross-origin. No paid plan or paid quota increase is authorized.

## Behavior

- POST /api/vtt/rooms creates a random 128-bit room ID and private GM credential. The invitation contains only the room ID.
- /api/vtt/rooms/{ROOM}/ws authenticates the GM with the first WebSocket frame; guests may only send a join request until approved. Separate, per-recipient delivery preserves existing VTT permissions.
- Browser-local GM state is authoritative; players may request movement or share distance measurements and the GM validates/approves movement. Only approved guests receive filtered scene state and private action results.
- Supports 25 players plus GM. Uses hibernating Durable Object sockets, heartbeat responses, size limits and guest ingress rate limits. Room metadata expires after 24 hours without an active GM at cleanup; explicit session end deletes metadata.
- Transient GM socket loss attempts reconnect with the same room for up to 20 seconds. Players retry the same invitation and must be reapproved. GM page reload or browser closure does not restore a session credential; create a new session.
- Scene transfer ceiling remains 2.6 MB per filtered snapshot. Optimize image sizes as needed. The existing R2 Asset Library and local saved scenes remain untouched.

## Testing

Run `node --test vtt-prototype/multiplayer/tests/*.test.js` from the repo root. GitHub Actions starts Wrangler locally and runs the full three-browser VTT movement approval lifecycle against a real local Durable Object relay.

For production verification check /api/health and run the live relay smoke test after deployment, using the VTT live relay smoke test run for the preview branch (re-run the job after the Worker is deployed) or run `node vtt-prototype/multiplayer/tests/live-relay-smoke.mjs` with VTT_RELAY_URL set to the confirmed Worker origin, then open the VTT with a GM and players on independent networks. Local test results alone do not prove an external deployment or cross-network access.
