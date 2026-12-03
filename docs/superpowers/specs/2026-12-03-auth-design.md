# Authentication and scoped API tokens

Status: draft, 2026-12-03.

## Intent

Anyone who can reach port 80 can reflash the board, change its network config, read the Thread network key or reboot
it. Splitting the VLANs narrows who can reach it, but it is not enough: an infected device or a guest on the same
segment, or any web page a LAN user opens (a cross-site `POST /device/reboot` or `/device/ota/url` is a simple request
that needs no CORS preflight), still gets full control.

The board gets optional authentication: off by default, as today, and enforced once the owner turns it on. Home
Assistant keeps working because its OTBR integration can already send credentials: the URL it stores is typed by the
user, and `aiohttp` turns `http://user:secret@host` into an `Authorization: Basic` header (`strip_auth_from_url` in
`aiohttp/client.py`). The board makes that the pairing step: it creates a token and shows the URL to paste.

## Goals

- Auth off by default; the owner turns it on with an admin password. Upgrading changes nothing until then.
- The web UI logs in with the admin password and holds a session cookie.
- Scripts and integrations use API tokens, sent as `Authorization: Bearer <token>` or as the Basic password.
- Every token has one fixed scope, so a token leaked from Home Assistant's logs cannot reflash the board.
- "Connect Home Assistant" on the board creates a `thread` token and shows the URL to paste into the OTBR integration;
  the Zigbee card does the same for ZHA with a `zigbee` token.
- With auth on, cross-site requests and DNS rebinding get nothing.
- A forgotten password can be cleared by someone with physical access.

## Non-goals

- HTTPS. Credentials travel in clear text on the LAN; documented.
- Several user accounts, custom permission lists, OAuth, LDAP.
- Raw TCP services: the RCP proxy (6638, ZHA `socket://`, Zigbee2MQTT) and USB/IP (3240) cannot carry credentials.
  An IP allowlist for them is a separate design.
- Per-interface auth rules. The existing `netcfg` interface policy stays as it is and runs first.
- Changes to Home Assistant or `python-otbr-api`.

## Anti-goals

- Home Assistant loses the board after an upgrade, or after auth is turned on with the paired URL in place.
- A wrong password or a stolen HA token locks the owner out with no way back short of reflashing.
- A browser caches Basic credentials and then sends them on cross-site requests.
- Request handling noticeably slows down: Home Assistant polls `/node/*`.

## Constraints

- One `esp_http_server` instance (`esp_br_web.c`, vendored: every change gets a `PATCHES.md` entry).
- Every HTTP entry point already calls `netcfg_request_allowed(req, svc)` with a service: `NETCFG_GATE` in the
  vendored server (`GUI`, `REST_READ`, `REST_WRITE`), `gated_handler` / `gated_ws_handshake` / the live-log handshake
  in `device_api`, and `zigbee/ws.c`. Auth hooks in at the same points, after the interface check.
- No TLS, so the `Secure` cookie flag cannot be set.
- Styleguide: `STYLEGUIDE.md` (component prefix, `esp_err_t`, host tests in `<component>/test_host/`).

## Approaches

1. **One password, full-access tokens.** Simplest. A token copied from HA's debug log (it prints the URL) could flash
   firmware.
2. **Tokens with a fixed scope (picked).** A few built-in scopes; HA gets `thread`. One table lookup more than 1, and it
   caps the damage from the token most likely to leak.
3. **Auth rules per interface (split mode).** More settings and test combinations; the owner said the VLAN split is not
   enough on its own, so it does not replace auth, and adding it on top buys little.

## Design

### Scopes

| Scope | Allows |
| --- | --- |
| `admin` | everything; the session cookie from the admin password is `admin` |
| `zigbee` | the Ziggurat WebSocket `/zigbee`, what ZHA connects to |
| `thread` | the Thread REST API: `/node`, `/node/*`, `/api/*`, all methods. What the HA OTBR integration calls |
| `read` | `GET /metrics` and the `GET` routes of `/device/*`, except `GET /device/sniffer.pcap`, `GET /device/radio/log`, the WebSockets and `GET /device/update?check=true`. No `/node/*`: the active dataset holds the network key |

Any scope can be given to a token, `admin` included: scripts need it for OTA, `sniffer.pcap` and the console
WebSocket, and should not send the admin password. The web UI pages and their static files need a session; tokens are
refused there (tokens are for machines). Routes the table does not name: the legacy GUI JSON endpoints
(`/get_properties`, form posts) are `admin`, `/.well-known/thread/br-rest` is `thread`, `OPTIONS` stays public.

### Credentials

- **Admin password:** set when turning auth on; 8–64 characters. Only a hash is stored, in NVS namespace `auth`, as
  one blob: format version, PBKDF2-HMAC-SHA256 (mbedTLS) iteration count, a 16-byte random salt per password, and the
  32-byte derived key. The iteration count is stored so a later build can raise it. The plain password is never
  stored, logged, returned by the API or kept in RAM after the check. Changing the password writes a new salt and hash;
  `auth reset` erases the blob.
- **Tokens:** up to 8, each with an id, a name (1–32 chars), a scope, a creation time and a last-used time (RAM only,
  not written on every use). The secret is 32 random bytes (`esp_fill_random`), shown once as `otbr_<base64url>`;
  only its SHA-256 is stored. Tokens can be created and deleted while auth is off, so HA can be paired first and auth
  turned on afterwards with no gap.
- **Accepted forms:** `Authorization: Bearer <token>`; `Authorization: Basic` with any user name and a token or the
  admin password as the password (the password gives `admin`); the session cookie.

### Sessions

- `POST /auth/login` with `{"password": ...}` sets `otbr_session=<128-bit random id>; HttpOnly; SameSite=Strict;
  Path=/`. `POST /auth/logout` drops it.
- Sessions live in RAM: at most 8 (the oldest is dropped), 12 h idle timeout, 7 days maximum. A reboot logs everyone
  out.
- Changing the password or turning auth off ends all sessions.

### Browser protections (with auth on)

- **No Basic challenge.** A 401 never carries `WWW-Authenticate: Basic`, so a browser never prompts and never caches
  Basic credentials. HA's `aiohttp` sends Basic up front without a challenge.
- **Cross-site requests:** the `SameSite=Strict` cookie is not sent by other sites. In addition, a cookie-authenticated
  request with a method other than `GET`/`HEAD`, and every WebSocket handshake, must carry an `Origin` that matches
  `Host` when an `Origin` header is present; otherwise 403 `bad_origin`.
- **DNS rebinding:** a rebound page has no board cookie and no token, so it gets 401. No `Host` allowlist needed (this
  corrects the earlier idea of a `Host` check).
- With auth off, nothing changes (today's behaviour; documented as the risk of leaving it off).

### Answers when refused

- `/device/*`, `/auth/*`, `/metrics`: 401 `{"error":"unauthorized"}`; 403 `{"error":"forbidden","detail":"scope
  <have> cannot <what>"}` for a valid credential with the wrong scope.
- `/node/*`, `/api/*`: 401 / 403 with the same JSON body (the HA client only looks at the status).
- Pages (`/` and `*.html`): 302 to `/login.html?next=<path>`.
- Public with auth on: `/login.html`, `/static/*` (the open-source frontend code, nothing secret), `/favicon.ico`,
  `GET /auth/state`, `POST /auth/login`, `POST /auth/logout`, `OPTIONS`.

### Revoking open connections

The gate runs when a request or a WebSocket handshake arrives. Long-lived connections (the WebSockets and a
`sniffer.pcap` stream) remember which credential opened them (a token id, a session id, or the password). Deleting a
token, ending a session (logout, timeout, eviction), changing the password, turning auth on or off and `auth reset`
close the long-lived connections whose credential is gone (`httpd_sess_trigger_close`). Ordinary requests are short and
are not tracked.

### Brute force

- Failed password or token checks are counted per source IP in a small table (16 entries, oldest replaced). After 5
  failures in a row, that IP is answered 429 `too_many_attempts` for 1 s, doubling per further failure up to 60 s. A
  success clears its entry. Comparisons are constant-time.
- Source IPs are cheap on IPv6, so password checks (PBKDF2, the slow ones) also have a global budget: after any failure,
  at most 10 per minute across all sources; beyond that 429 without checking. Token checks are cheap and have no global
  budget, so HA's polling never waits behind an attack. The cost: during an attack the owner's login may be refused for
  up to a minute; `auth reset` on the serial console stays available. This favours "no slowdown" over "the owner can
  always log in at once".

### Performance

A token check is one SHA-256 of the presented secret and a compare against at most 8 hashes. A password check
(PBKDF2) is slow on purpose; a successful one is remembered for 60 s by the SHA-256 of the presented header, so a script
using Basic with the password does not pay it on every request.

### API

| Method and path | Purpose |
| --- | --- |
| `GET /auth/state` | public: `{"enabled": bool, "authenticated": bool, "scope": <scope>\|null}` |
| `POST /auth/login` / `POST /auth/logout` | sessions, above |
| `GET /device/auth` | `admin`: `enabled`, `tokens` (id, name, scope, created, last_used; never secrets), `sessions` count |
| `PUT /device/auth` | `admin` (open while auth is off): `{"enabled": true, "password": ...}` turns on and sets the password; `{"enabled": false}` turns off; `{"password": ..., "current_password": ...}` changes it |
| `POST /device/auth/tokens` | `admin`: `{"name", "scope"}` → `{"id", "token", ...}`; the token is returned only here |
| `DELETE /device/auth/tokens/{id}` | `admin`: 204 |

Turning auth on from a request also logs that browser in (the reply sets the session cookie), so the UI does not lock
itself out.

### Home Assistant pairing

Both pairings work because the HA clients use `aiohttp`, which sends `user:password@` from the URL as Basic auth: the
OTBR integration through `python-otbr-api`, and ZHA through `zigpy-ziggurat` (`session.ws_connect(url)` in
`zigbee/transport.py`, which goes through the same `_request` path).

A **Connect Home Assistant** button (Security page) creates a `thread` token named `Home Assistant` and shows
`http://ha:<token>@<address>` with a copy button and the steps: Settings → Devices & services → Add integration →
OpenThread Border Router → paste; for an existing entry, **Reconfigure**. `<address>` is the board's address on the
interface the browser used (`thread_bb` hint in split mode, as `home-assistant.md` already advises). The mDNS discovery
of the Thread integration (`_meshcop._udp`) does not use the REST API and is not affected.

The Dashboard's Zigbee **Connect Home Assistant** card gets the same button: a `zigbee` token named `ZHA` and the path
`ws://zha:<token>@<address>/zigbee` for ZHA's serial device path.

### Recovery

- Serial console command `auth reset`: turns auth off, clears the password and all sessions; keeps tokens (so HA keeps
  working once auth is turned back on). `auth show` prints the state and token names. Physical access to the USB port
  is the proof of ownership.

### Where it lives

- New component `auth` (prefix `auth_`): credential store (NVS), sessions, brute-force table, and one gate function
  called with the request and the `netcfg` service (plus the route's scope for `device_api` routes). Host-tested.
- `auth`: one URI classifier decides the scope every route needs (no scope columns in route tables).
- `device_api`: `gated_handler` and the WebSocket handshakes call the gate after the
  interface check; new `/device/auth*` routes.
- `esp_br_web.c` (vendored, new patch): `NETCFG_GATE` also calls the gate; registers `/auth/*` and `/login`.
- `zigbee/ws.c`: the gate with `zigbee`.
- Web UI: a login page, a Security page (on/off, password, tokens, Connect Home Assistant), and a redirect to `/login` on
  any 401 from `fetch`. Built in the UI that is on master when this is implemented; the Preact redesign picks it up.
- Docs: new `docs/security.md`; `api.md` (drop "no authentication", add auth and errors), `home-assistant.md`
  (pairing URL), `zigbee.md` (pairing URL, drop "needs no password"), `usbip.md` / `radios.md` (raw TCP not covered).

## Left to the builder

- PBKDF2 iteration count: measured on the P4 so one check takes about 100 ms.
- The login page's look; it follows the current UI.
- Exact NVS key layout.
