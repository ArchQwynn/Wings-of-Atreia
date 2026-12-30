# Wings of Atreia VTT — Cloudflare WebSocket multiplayer

The VTT's existing renderer, GM authority, local Player Screen, token permissions, movement requests, scene transfer, tactical overlays, camera/ping and measurement hooks remain intact. Remote multiplayer now uses a **separate Cloudflare Worker / Durable Object relay** rather than PeerJS and direct WebRTC connections. No public peer broker or TURN configuration is needed.

- GM starts a room and shares an invitation. The private GM credential stays in memory; guests identify themselves with a character name and require GM approval.
- The GM sends each player only their visibility-filtered snapshot; the relay enforces targeted delivery and blocks guest game traffic before GM approval.
- Approved players' movement requests (including altitude and assets) enter the GM's queue. Approval changes the authoritative scene; rejection restores the previous position.
- Players' own cameras remain local unless the GM explicitly synchronizes the camera. Public overlays and player measurements are relayed; GM-private information stays private.
- Inactive local VTT use creates no relay connection. Same-device Player Screen previews still use their original BroadcastChannel.
- On disconnect, players can retry the same invitation, enter the approval queue again, and receive the current scene. The GM relay retries transient disconnects using the same room; a GM browser/page reload requires a new invitation.
- Up to 25 players plus one GM; scene transfers retain the existing 2.6 MB limit.

## Files and tests

- relay-peer.js: browser WebSocket transport boundary, no PeerJS CDN.
- vtt-adapter.js: GM approval, snapshot revision/transfer and player UI.
- protocol.js / authority.js / lifecycle.js: message and authority foundation.
- ../cloudflare/worker.js and room.mjs: isolated Worker and Durable Object relay.
- tests/: existing unit and regression tests, additional relay security/room tests, three-browser integration scenario.

`node --test vtt-prototype/multiplayer/tests/*.test.js`

The Cloudflare deployment configuration and live verification requirements are documented in ../cloudflare/README.md. Do not enable paid services without the project owner's approval.
