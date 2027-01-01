# Wings of Atreia VTT — Cloudflare WebSocket multiplayer

The VTT's existing renderer, GM authority, local Player Screen, token permissions, movement requests, scene transfer, tactical overlays, camera/ping and measurement hooks remain intact. Remote multiplayer now uses a **separate Cloudflare Worker / Durable Object relay** rather than PeerJS and direct WebRTC connections. No public peer broker or TURN configuration is needed.

- GM starts a room and shares an invitation. The private GM credential is retained in the GM tab session storage for refresh recovery; the invitation contains only the room ID. Guests identify themselves with a character name and require GM approval by default.
- The GM sends each player only their visibility-filtered snapshot; the relay enforces targeted delivery and blocks guest game traffic before GM approval.
- Approved players' movement requests (including altitude and assets) enter the GM's queue. Approval changes the authoritative scene; rejection restores the previous position.
- Players' own cameras remain local unless the GM explicitly synchronizes the camera. Public overlays and player measurements are relayed; GM-private information stays private.
- Inactive local VTT use creates no relay connection. Same-device Player Screen previews still use their original BroadcastChannel.
- Approved players retry transient interruptions automatically (up to six attempts); the GM relay retries for up to 90 seconds. After refreshing the same GM tab, choose **Resume Previous Session** to reconnect to the original room and recover the current locally saved scene. Room expiration, clearing browser data, closing the original tab or explicitly ending the session can require a new invitation.
- The GM may opt into auto-approval of previously approved players with a cryptographically random room-specific returning credential stored in their browser tab. Names and roster IDs are not authentication. Disconnect requires manual approval again; revoke blocks that credential. New identities may request approval only when the GM allows new requests. No account-based identity or cross-device bans are implied.
- The player and GM can request fresh visibility-filtered scenes; incomplete transfers trigger bounded recovery. Scene acknowledgements show last successful sync and application-level timing, not measured internet bandwidth. Stale scene epochs and recently processed move IDs are rejected. Unchanged GM scene fingerprints skip unnecessary personalized snapshot rebuilding.
- Up to 25 players plus one GM; scene transfers retain the existing 2.6 MB limit.

## Files and tests

- relay-peer.js: browser WebSocket transport boundary, no PeerJS CDN.
- vtt-adapter.js: GM approval, snapshot revision/transfer and player UI.
- protocol.js / authority.js / lifecycle.js: message and authority foundation.
- ../cloudflare/worker.js and room.mjs: isolated Worker and Durable Object relay.
- tests/: existing unit and regression tests, additional relay security/room tests, three-browser integration scenario.

`node --test vtt-prototype/multiplayer/tests/*.test.js`

The Cloudflare deployment configuration and live verification requirements are documented in ../cloudflare/README.md. Do not enable paid services without the project owner's approval.
