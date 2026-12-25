# Authentication and scoped API tokens

Status: approach approved 2026-12-03; revised 2026-12-23 for the new web UI, VLAN roles and IDF v6.1's crypto API
("Changes on 2026-12-23"), and 2026-12-24 after a security review of the implementation ("Changes on 2026-12-24").

## Intent

Anyone who can reach port 80 can reflash the board, change its network config, read the Thread network key or reboot
it. Splitting the VLANs narrows who can reach it, but it is not enough: an infected device or a guest on the same
segment, or any web page a LAN user opens (a cross-site `POST /device/reboot` or `/device/ota/url` is a simple request
that needs no CORS preflight), still gets full control.

Reading is open too: the Thread REST API answers with `Access-Control-Allow-Origin: *`, so any web page that knows or
guesses the board's address can read the Thread network key, without DNS rebinding.

The board gets optional authentication: off by default, as today, and enforced once the owner turns it on. Home
Assistant keeps working because its OTBR integration can already send credentials: the URL it stores is typed by the
user, and `aiohttp` turns `http://user:secret@host` into an `Authorization: Basic` header (`strip_auth_from_url` in
`aiohttp/client.py`). The board makes that the pairing step: it creates a token and shows the URL to paste. Checked
2026-12-23 against a local mock server with the versions Home Assistant 2026.12.3 ships (`aiohttp` 3.14.5,
`python-otbr-api` 3.1.0, `zigpy-ziggurat` 1.3.0): both clients send the token, and a missing or wrong one fails cleanly.

## Goals

- Auth off by default; the owner turns it on with an admin password. Upgrading changes nothing until then.
- The web UI logs in with the admin password and holds a session cookie.
- Scripts and integrations use API tokens, sent as `Authorization: Bearer <token>` or as the Basic password.
- Every token has one fixed scope, so a token leaked from Home Assistant cannot reflash the board. Home
  Assistant's OTBR debug log prints the URL, and ZHA's diagnostics download holds the device path, token included.
- "Connect Home Assistant" on the board creates a `thread` token and shows the URL to paste into the OTBR integration;
  the Zigbee card does the same for ZHA with a `zigbee` token.
- With auth on, cross-site requests and DNS rebinding get nothing.
- A login survives a reboot, so the web UI can follow the board through updates and reboots.
- A forgotten password can be cleared by someone with physical access.

## Non-goals

- HTTPS. Credentials travel in clear text on the LAN; documented.
- Several user accounts, custom permission lists, OAuth, LDAP.
- Raw TCP services: the RCP proxy (6638, ZHA `socket://`, Zigbee2MQTT) and USB/IP (3240) cannot carry credentials.
  An IP allowlist for them is a separate design.
- A password reset without a serial console. `auth reset` is enough for now (owner, 2026-12-23). Looked at for later:
  the BOOT button (GPIO 35 is also Ethernet TXD1, so it can be read only before Ethernet starts) and shorting header
  pins 7 and 9 (GPIO 23, which a wired radio may use, and ground).
- Per-network auth rules. The VLAN roles (`netcfg`) stay as they are and are checked first; a token never opens a
  service on a network without its role.
- Moving the board's API under `/api`. That comes later. The access rules sit in one table (`scope.c`), its rows for the
  guards while auth is off included; a route that moves without its row needs `admin`, and the tests fail until it has
  one.
- Changes to Home Assistant or `python-otbr-api`.

## Anti-goals

- Home Assistant loses the board after an upgrade, or after auth is turned on with the paired URL in place.
- A wrong password or a stolen HA token locks the owner out with no way back short of reflashing.
- A browser caches Basic credentials and then sends them on cross-site requests.
- Request handling noticeably slows down: Home Assistant polls `/node/*`.
- One client's stale token blocks another client on the same host (OTBR and ZHA share Home Assistant's address).

## Constraints

- One `esp_http_server` instance (`esp_br_web.c`, vendored: every change gets a `PATCHES.md` entry).
- Every HTTP entry point already calls `netcfg_request_allowed(req, svc)` with a service: `NETCFG_GATE` in the
  vendored server (`GUI`, `REST_READ`, `REST_WRITE`), `gated_handler` / `gated_ws_handshake` / the live-log handshake
  in `device_api`, and `zigbee/ws.c` (`ZIGBEE`). Auth hooks in at the same points, after the role check. One exception:
  `gated_handler` skips the role check for `POST /device/network/confirm`; auth must still run there.
- IDF v6.1 has no public legacy SHA-256 or PBKDF2 header any more: crypto goes through PSA (`psa/crypto.h`), as
  `esp_br_ota.c` already does.
- The web UI is a Preact app (`p4/web/`) under `/ui/`. All its HTTP calls go through `request()` in
  `src/api/client.ts`; the console and the live log open WebSockets, and a capture is a plain download link.
- No TLS, so the `Secure` cookie flag cannot be set.
- Styleguide: `STYLEGUIDE.md` (component prefix, `esp_err_t`, host tests in `<component>/test_host/`).

## Approaches

1. **One password, full-access tokens.** Simplest. A token copied from HA's debug log (it prints the URL) could flash
   firmware.
2. **Tokens with a fixed scope (picked).** A few built-in scopes; HA gets `thread`. One table lookup more than 1, and it
   caps the damage from the token most likely to leak.
3. **Auth rules per network (VLAN).** More settings and test combinations; the owner said the VLAN split is not
   enough on its own, so it does not replace auth, and adding it on top buys little.

## Design

### Scopes

| Scope | Allows |
| --- | --- |
| `admin` | everything; the session cookie from the admin password is `admin` |
| `zigbee` | the Ziggurat WebSocket `/zigbee`, what ZHA connects to |
| `thread` | the Thread REST API: `/node`, `/node/*`, `/api/node`; `/api/actions`, `/api/devices`, `/api/diagnostics` and what is below these three; all methods. What the HA OTBR integration calls |
| `read` | `GET /metrics` and the `GET` routes of `/device/*`, except `GET /device/auth`, `GET /device/sniffer.pcap`, `GET /device/radio/log`, the WebSockets and `GET /device/update?check=true`. No `/node/*`: the active dataset holds the network key |

With auth off every route is open. With auth on, a route no rule names needs `admin`, so a new route is closed until
someone classifies it. That holds only for a handler that calls the gate, so a test reads the sources: every registered
handler calls it, and every route of `device_api` is listed with its scope and its guard.

Any scope can be given to a token, `admin` included: scripts need it for OTA, `sniffer.pcap` and the console
WebSocket, and should not send the admin password. The Thread web GUI's JSON endpoints (`/get_properties`,
`/form_network`, ...) are `admin`: `/get_properties` answers with the network key. `/.well-known/thread/br-rest` is
`thread`.

Public with auth on: everything under `/ui/`, `/`, the old page names (redirects), `/favicon.ico`, `GET /auth/state`,
`POST /auth/login`, `POST /auth/logout` and `OPTIONS`. The web UI's files are open source and hold no board data.

### Credentials

- **Admin password:** set when turning auth on; 8–64 bytes, not starting with `otbr_`. Only a hash is stored, in NVS
  namespace `auth`, as one blob: format version, PBKDF2-HMAC-SHA256 (PSA) iteration count, a 16-byte random salt per
  password, and the 32-byte derived key. The iteration count is stored so a later build can raise it. The plain password
  is never stored, returned by the API or logged by our code, and our copies of it are wiped after the check. The web
  server's own receive buffer is not: it holds the last request until the next one overwrites it. ESP-IDF's web server
  can log request headers at debug level, which only test builds contain. Changing the password writes a new salt and
  hash; turning auth off erases the blob. Auth is on exactly when the blob exists. A blob that cannot be read keeps auth
  on (tokens work, no password does, the log names `auth reset`): a damaged record must not open the board. An NVS that
  does not start keeps the board locked too, for tokens as well, also when auth was never on: the board cannot know
  that. `GET /auth/state` tells the two apart (`problem`), and the login screen says what to do. Damage to the NVS
  structure around it (the namespace entry, a page header) can make both the record and its mark disappear, and then the
  login is off; no second mark is kept elsewhere, that is documented instead.
- **Tokens:** up to 8, each with an id, a name (1–32 bytes), a scope, a creation time and a last-used time (RAM only,
  not written on every use). The secret is 32 random bytes ("Random bytes"), shown once as `otbr_<base64url>`;
  only its SHA-256 is stored. Tokens can be created and deleted while auth is off, so HA can be paired first and auth
  turned on afterwards with no gap. Anyone on the network can create one while auth is off, so the turn-on form lists
  the existing tokens and lets the owner delete them first.
- **Random bytes** (tokens, session ids, salts): the P4 has no radio, and its noise source is off once the bootloader is
  done, so ESP-IDF calls `esp_fill_random` pseudo-random. A 64-byte seed is taken first in `app_main`, while the noise
  source (the SAR ADC) runs, and it is turned off again, as the temperature sensor shares that hardware. Every 32 bytes
  given out are SHA-256(seed, fresh generator output, counter). Without a seed nothing is created.
- **Accepted forms:** `Authorization: Bearer <token>`; `Authorization: Basic` with any user name and a token or the
  admin password as the password (the password gives `admin`); the session cookie. An `Authorization` header wins over
  a cookie. A Basic password that starts with `otbr_` but is no well-formed token is an invalid credential, not a guess
  at the password. Of several `otbr_session` cookies the first valid one counts; the length limit of a header (1024
  bytes) bounds how many are tried.
- **A new format of a stored blob** goes under a new key, and the old key is still written for one release. A board that
  goes back to an older release would otherwise find a damaged password and lock its owner out.

### Sessions

- `POST /auth/login` with `{"password": ...}` sets `otbr_session=<128-bit random id>; HttpOnly; SameSite=Strict;
  Path=/`. `POST /auth/logout` drops it.
- At most 8 sessions (the oldest is dropped), 12 h idle timeout, 7 days maximum.
- Sessions survive a reboot: NVS holds the SHA-256 of each session id and its login time, written on login,
  logout and eviction, once when a session expires (so that a restart does not revive it), and once when a login from
  before the wall clock was set gets its time. Without this, the page that waits for the board after an update gets 401
  and reports that the board did not come back.
- The idle time counts from the boot after a reboot. The 7 days count by the wall clock once it is set, else
  from the boot.
- Changing the password or turning auth off ends all sessions.
- The cookie belongs to one host. After a network change that gives the board another address, the owner logs in there
  before **Keep new settings**; without a login the trial goes back by itself, as today.

### Browser protections (with auth on)

- **No Basic challenge.** A 401 never carries `WWW-Authenticate: Basic`, so a browser never prompts and never caches
  Basic credentials. HA's `aiohttp` sends Basic up front without a challenge.
- **Cross-site requests:** the `SameSite=Strict` cookie is not sent by other sites. In addition, a cookie-authenticated
  request with a method other than `GET`/`HEAD`, is refused with
  403 `bad_origin` when its `Origin` header is not exactly `http://<Host>`. A missing `Origin` is accepted. So changes
  through a reverse proxy that adds HTTPS or rewrites `Host` are refused; that is documented, not supported.
- **WebSockets:** a browser lets any page open one to any host and read it. So every handshake with an `Origin` that
  does not match is refused, whatever the credential, and with auth off too. Clients that are no browser send no
  `Origin`.
- **Framing:** the UI's files carry `X-Frame-Options: DENY` and `frame-ancestors 'none'`.
- **Caching:** every reply that passes the gate, but the UI's files and redirects, carries `Cache-Control: no-store`, so
  that the browser's cache holds nothing of the board after Log out. The 403 of the role check comes before the gate and
  says nothing worth hiding.
- **DNS rebinding:** with auth on, a rebound page has no board cookie and no token, so it gets 401. With auth off it
  could take the board over for good with a password or a token of its own: `PUT /device/auth` and the token routes then
  need a `Host` that no web site can have (an IP address, a single label, `.local`, `.lan`, `.home.arpa`, `.internal`;
  or none), else 403 `bad_host`. With auth on every name works.
- **Firmware with auth off:** any page can post firmware blindly, as a simple request without a preflight. So the routes
  that write the P4's or the radio's firmware refuse an `Origin` that does not match, and a matching one under a name
  that gives `bad_host`. Browsers send `Origin` with every `POST`; a request without one is a script's and passes. Other
  changes stay open to any page with auth off, so that they keep working through a reverse proxy.
- **Not covered:** a page of the same site (another port of the host) can start a `GET` with an effect: `sniffer.pcap`
  and `update?check=true`. `Sec-Fetch-Site` cannot be the fix: browsers do not send it to plain `http://` addresses. A
  rebound page can guess passwords from the owner's address and so use up that address's tries.
- **Auth and login requests with a body** must be `application/json` (415 `unsupported_type` otherwise). A page of
  another site then needs a CORS preflight, which the board refuses, also while auth is off.
- **The Thread REST API's CORS headers go**, with auth on or off. Home Assistant calls it from its server and does not
  need them. A third-party web page that reads this API from a browser stops working; that is the point. With auth off,
  cross-site simple `POST`s still work as today (documented as the risk of leaving auth off).

### Answers when refused

- 401 `{"error":"unauthorized","detail":"log in or send a valid token"}`: no credential, or one that is not valid.
- 403 `{"error":"forbidden","detail":"scope <have> cannot <need>"}`: a valid credential with the wrong scope.
- 403 `bad_origin`; 403 `bad_host`; 429 `too_many_attempts` with `Retry-After`.
- 500 `internal`: the password could not be checked (PBKDF2 or memory failed). Refused, logged, and not counted as a
  wrong password.
- The same JSON everywhere, `/node/*` and `/api/*` included (the HA client only looks at the status).
- No redirects: the web UI loads without a login and shows its login screen when the board answers 401.

### Revoking open connections

The gate runs when a request or a WebSocket handshake arrives. Long-lived connections (the WebSockets and a
`sniffer.pcap` stream) remember which credential opened them: a token, a session, the password, or none (auth off).

- Deleting a token, ending a session (logout, timeout, eviction) and changing the password end the connections opened
  with that credential.
- Turning auth on ends the connections opened without a valid credential. One that already sends a valid token whose
  scope allows that route, such as a paired ZHA, stays. A `read` token on the console does not. Turning auth off ends
  nothing.
- A WebSocket is closed with `httpd_sess_trigger_close`. A capture is not: its worker task still holds the request, so
  its loop checks whether the credential is still good and ends the stream itself.
- What ends a credential takes effect in RAM and closes its connections also when NVS refuses the write. The answer is
  then 500 `storage_failed` and says that it is valid again after a restart. With no room for the smaller token or
  session table next to the old one, the old one is erased first; when the smaller one then still does not fit, a
  restart ends the others too.
- `DELETE /node` and a Zigbee client's hard reset restart the board, with a `thread` or `zigbee` token. While the
  running image is still pending verification the restart waits, or it would roll an update back. `POST /device/reboot`
  does not.
- Ordinary requests are short and are not tracked. An upload or install already running goes on.

### Brute force

- Only password checks are limited. A wrong token or a stale cookie answers 401 and counts for nothing: both are random
  and long enough that guessing is hopeless, and counting them would let one stale token block every client at the same
  address. Valid tokens and sessions are never refused because of failed logins.
- Failed password checks (login, Basic, change password) are counted per source IP in a small table (16 entries, oldest
  replaced). After 5 failures in a row, password checks from that IP are answered 429 `too_many_attempts` for 1 s,
  doubling per further failure up to 60 s. A success clears its entry. Comparisons are constant-time.
- Source IPs are cheap on IPv6, so password checks also have a global budget: after any failure, at most 10 per minute
  across all sources; beyond that 429 without checking. The cost: while someone on the network keeps guessing, the
  owner's login may be refused too, for as long as the attack lasts (each 429 names a wait of at most a minute).
  Browsers already logged in and tokens keep working, and so does `auth reset` on the serial console.

### Performance

A token check is one SHA-256 of the presented secret and a compare against at most 8 hashes. A password check
(PBKDF2-HMAC-SHA256, 10000 iterations) is slow on purpose, and the web server answers nobody else meanwhile, as it has
one task. PSA needs 857 ms for it on the P4, so the board drives the SHA engine itself and keeps the two HMAC states: 70
ms, with the same result. At boot that function is compared with PSA, which is used when they differ. A successful check
is remembered for 60 s by the SHA-256 of the presented header, so a script using Basic with the password does not pay it
on every request.

### API

| Method and path | Purpose |
| --- | --- |
| `GET /auth/state` | public: `{"enabled": bool, "authenticated": bool, "scope": <scope>\|null, "problem": "storage"\|"password"\|null}` |
| `POST /auth/login` / `POST /auth/logout` | sessions, above |
| `GET /device/auth` | `admin`: `enabled`, `clock_set`, `tokens` (id, name, scope, created, last_used, connected; never secrets), `sessions` count |
| `PUT /device/auth` | `admin` (open while auth is off): `{"enabled": true, "password": ...}` turns on and sets the password (409 `already_on`); `{"enabled": false}` turns off; `{"password": ..., "current_password": ...}` changes it |
| `POST /device/auth/tokens` | `admin`: `{"name", "scope"}` → `{"id", "token", ...}`; the token is returned only here |
| `DELETE /device/auth/tokens/{id}` | `admin`: 204 |

Turning auth on from a request also logs that browser in (the reply sets the session cookie), so the UI does not lock
itself out.

### Home Assistant pairing

Both pairings work because the HA clients use `aiohttp`, which sends `user:password@` from the URL as Basic auth: the
OTBR integration through `python-otbr-api`, and ZHA through `zigpy-ziggurat` (`session.ws_connect(url)` in
`zigbee/transport.py`).

- **Thread:** a **Connect Home Assistant** button on Thread › Network opens the new token dialog with the Thread purpose
  chosen. It creates a `thread` token named `Home Assistant` and shows `http://ha:<token>@<address>` with a copy button
  and the steps: Settings → Devices & services → Add integration → OpenThread Border Router → paste; for an existing
  entry, **Reconfigure**.
- **Zigbee:** the same button on the Zigbee page's card opens it with the ZHA purpose: a `zigbee` token named `ZHA`, and
  `ws://zha:<token>@<address>/zigbee` for ZHA's serial device path.
- **The address follows the VLAN roles,** not the address in the browser: the web UI already works it out (`haView` for
  the network with Thread management, `zhaAddress` for one with Zigbee). With no such address that purpose cannot be
  chosen and today's note says why.
- The button works with auth off too, so Home Assistant can be paired first. With auth on, places that show the plain
  address say that a token is needed.

The mDNS discovery of the Thread integration (`_meshcop._udp`) does not use the REST API and is not affected.

### Security page

Under System, approved 2026-12-23; the layout is `2026-12-23-security-page-mockup.html`.

- A chip by the title says **Open to your network** or **Login on**. The page says "login", never "authentication".
- **Login** section. Off: the warning, the password twice, the tokens that will keep working, each with its access and
  full control first, **Turn on login**. On: the number of logged-in browsers, how to reset a forgotten password,
  **Change password**, **Turn off login**.
- **API tokens** section, in both states: name, access, created, last use, **Delete**, and **New token**. `last_used` is
  RAM only, so a token without one says "not used since restart", or "last use unknown" until the board's clock is set.
  A token with an open connection says "connected now".
- **New token** asks what the token is for, and the purpose gives the scope and a suggested name:

  | Purpose | Scope | Name | Result |
  | --- | --- | --- | --- |
  | Home Assistant, Thread | `thread` | `Home Assistant` | URL to paste |
  | Home Assistant, Zigbee (ZHA) | `zigbee` | `ZHA` | path to paste |
  | Monitoring | `read` | `Monitoring` | token |
  | Script with full control | `admin` | `Script` | token |

- The result is shown once, with Copy and the steps. **Full control** is amber in the list.
- Delete and Turn off login ask first and say what stops working.

### Recovery

- Serial console command `auth reset`: turns auth off, clears the password and all sessions; keeps tokens (so HA keeps
  working once auth is turned back on). It works whatever NVS says: when nothing can be erased, auth is off until the
  next restart, which is enough to update the firmware. `auth show` prints the state and token names. Physical access to
  the USB port is the proof of ownership.

### Where it lives

- New component `auth` (prefix `auth_`): credential store (NVS), sessions, brute-force table, one URI classifier that
  decides the scope every route needs, and one gate function called with the request. Host-tested.
- `device_api`: `gated_handler` and the WebSocket handshakes call the gate after the role check; new `/auth/*` and
  `/device/auth*` routes; the capture loop checks its credential.
- `esp_br_web.c` (vendored, new patches): the CORS headers go; `NETCFG_GATE` also calls the gate.
- `zigbee/ws.c`: the gate after the role check.
- Web UI (`p4/web/`): a login screen over the page on any 401, so an expired login loses no unsaved edits; the Security
  page and its new token dialog, which the Thread and Zigbee pages open too; Log out, which empties the page and loads
  it anew, in the browser's other tabs too, so that nobody reads the old data out of it. It asks `GET /auth/state`
  every 30 s, and sooner while no answer came, so that a lost answer or a login turned on elsewhere does not go unseen.
- `Makefile`: `TOKEN=<token>` for the targets that call a board (`ota`, `radio`, `recover`, `status`).
- Docs: new `docs/security.md`; every page that says there is no authentication or shows a `curl` call.

## Left to the builder

- PBKDF2 iteration count: 10000, 70 ms per check on the P4 (measured 2026-12-24 on the board; through PSA it took 857
  ms).
- The login screen's look; it follows the current UI.
- Exact NVS key layout.

## Changes on 2026-12-23

- Caused by the new web UI: login inside the app instead of a login page and redirects; `/ui/*` public; logins survive a
  reboot.
- Caused by VLAN roles: pairing addresses by role; auth also on the trial confirm, which skips the role check.
- Caused by IDF v6.1: PSA crypto.
- Found in the review of the design: only password checks are throttled (a stale OTBR token would have locked out ZHA
  on the same host); captures end themselves instead of having their socket closed; unknown routes need `admin`; an
  unreadable password blob keeps auth on; tokens made while auth was off are shown when it is turned on; JSON-only
  bodies on the auth endpoints.
- New: the Thread REST API loses its CORS headers.

## Changes on 2026-12-24

After an adversarial review of the implementation:

- Random bytes are mixed with a seed from the noise source; no seed, no new credential.
- With auth off: a `Host` check on what can take the board over, and an `Origin` check on WebSockets.
- `X-Frame-Options`, `frame-ancestors` and `no-store`.
- A restart asked for with a `thread` or `zigbee` token does not undo an update.
- An expired session stays ended after a restart; a login from before the clock was set keeps to the 7 days.
- Ending a credential no longer depends on NVS. A password that NVS stored without removing the old one counts as
  changed, and a password without its mark gets the mark at the next boot.
- A mistyped token and a password of an impossible length use up no password tries.
- Token names are UTF-8 without control characters, C1 included.
- The password check runs on the SHA engine. Other users of the engine may wait for the whole check, 70 ms.
- With auth off, no web page can write firmware.

## Changes after the review of the pull request

- The `thread` scope names the Thread API's own paths below `/api` instead of all of `/api`, so that another API there
  does not open to Home Assistant's token.
- `auth reset` works without NVS, until a restart, and `GET /auth/state` has `problem`.
- With auth off, a request with a token counts as its use: the owner looks for it before turning auth on.
- A login is stored on a full NVS as a logout is: the old table is erased first. A new token is not: that could cost the
  tokens in use.
- The guards while auth is off are part of the scope table, and tests read the sources for handlers without the gate.
