# HTTP API

Reference for scripts and integrations. For using the board, start with the [Web UI tour](web-ui.md).

Everything is on port 80, over plain HTTP. The login (authentication) is off by default, and then every request is
served without a credential. With it on, a request needs a token with the right scope or the session cookie: see [Login
and API tokens](#login-and-api-tokens), and [the guide](security.md) for turning it on.

Errors on `/device/*` and `/auth/*` are JSON `{"error": "<code>", "detail": "<text>"}`. Besides the errors listed below,
any of them can answer 500 `internal` or `no_memory`, and with the login on 401, 403 and 429 as
[listed there](#answers-when-refused).

## Login and API tokens

### Credentials

| Credential | How it is sent | What it opens |
| --- | --- | --- |
| API token | `Authorization: Bearer <token>`, or `Authorization: Basic` with any user name and the token as the password (`curl -u x:<token>`, `http://x:<token>@<board>`) | what its scope allows |
| Admin password | `Authorization: Basic` with any user name | everything (`admin`) |
| Session cookie | `otbr_session`, set by `POST /auth/login`; `HttpOnly`, `SameSite=Strict`, never `Secure` | everything (`admin`) |

- An `Authorization` header decides alone, also when it is wrong and a valid cookie is next to it.
- A token is `otbr_` and 43 characters of `A-Z a-z 0-9 - _`. Any other `Authorization: Basic` password that starts with
  `otbr_` is a mistyped token: 401, and not counted as a wrong password.
- A session ends after 12 hours without a request (`GET /auth/state` does not count as one) and 7 days after the login.
  It survives a restart, from which the 12 hours count again. At most 8: a ninth login ends the oldest.
- With several `otbr_session` cookies in a request, the first valid one counts.
- With a session cookie, a request with a method other than `GET` or `HEAD` must come from the board's own pages: an
  `Origin` header that does not match `Host` is refused (403 `bad_origin`). A missing `Origin` is accepted. Tokens and
  the password are not checked for this.
- Every WebSocket handshake with an `Origin` that does not match `Host` is refused in the same way, whatever the
  credential, and with the login off too.
- With the login off, a request with an `Origin` that writes firmware (`POST` on `/device/ota`, `/device/ota/url`,
  `/device/update`, `/device/radio/firmware` and `/device/radio/recover`) must come from the board's own pages too (403
  `bad_origin`), under a name that is not refused with 403 `bad_host`. Without an `Origin`, as from `curl`, it is
  accepted under any name.
- WebSockets and packet captures remember the credential that opened them. They are closed when that token is deleted
  or that session ends; a password change ends all sessions, and closes those opened with the password. Turning the
  login on closes those opened without a token that allows them; turning it off closes none.

### Headers of the answers

- `Cache-Control: no-store` on every answer that has got past the check of the network's [role](#networks-and-roles),
  but not on the web UI's files, the redirects to them, a 404 below `/ui/` and answers to `OPTIONS`. The web server's
  own errors, such as 405, do not have it.
- The web UI's files have `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`: no page can
  show them in a frame.

### Scope of each route

| Scope | Routes |
| --- | --- |
| none (public) | `GET /`, `GET /ui`, `GET /ui/*`, `GET /favicon.ico`, the page addresses of earlier releases (`GET /network.html` and the others), `GET /auth/state`, `POST /auth/login`, `POST /auth/logout`, `OPTIONS` on any path |
| `read` | `GET /metrics`; `GET` on `/device/status`, `/device/diag`, `/device/network`, `/device/names`, `/device/time`, `/device/thread`, `/device/thread/router_bans`, `/device/topology`, `/device/routing`, `/device/console`, `/device/logging`, `/device/channels`, `/device/zigbee`, `/device/usbip`, `/device/usb`, `/device/pins`, and `/device/update` without `check` or with `check=false` |
| `thread` | the [Thread REST API](#thread-rest-api), all methods: `/node`, `/node/*`, `/api/node`, `/api/actions`, `/api/devices` and `/api/diagnostics` with what is below the last three, `/.well-known/thread/br-rest`. It includes the network key |
| `zigbee` | the WebSocket `/zigbee` |
| `admin` | everything else: every other method on `/device/*`; `GET` on `/device/update` with any other `check`, `/device/sniffer.pcap`, `/device/radio/log` and `/device/auth`; the WebSockets `/device/console/ws` and `/device/logging/ws`; the [Thread web GUI endpoints](#thread-web-gui-endpoints-the-web-ui-uses); any path not named here |

`admin` opens every route. The other scopes open only their own and the public ones: a `thread` or `zigbee` token cannot
read `/device/status`.

`thread` and `zigbee` can restart the board: `DELETE /node` erases the Thread settings and restarts, and a hard reset
sent over `/zigbee` restarts. In the first minute after an update that restart waits until the new firmware is
confirmed, as it would undo the update otherwise. `POST /device/reboot` does not wait.

### Answers when refused

With the login on, any route that needs a scope can answer these, `/node/*` and `/api/*` included. The board never sends
`WWW-Authenticate` and never redirects to a login page.

| Answer | When |
| --- | --- |
| 401 `unauthorized` | no credential, or one that is not valid (any more) |
| 403 `forbidden` | a valid token with another scope; `detail` is `scope <have> cannot <need>`, e.g. `scope read cannot admin` |
| 403 `bad_origin` | a session cookie in a request from another site, or through a reverse proxy that adds HTTPS or changes `Host`; a WebSocket opened by such a page, whatever the credential and with the login off too; with the login off, firmware sent by such a page |
| 403 `bad_host` | only with the login off: `PUT /device/auth`, creating or deleting a token, and firmware sent with an `Origin`, with a `Host` that is not an IP address, a name without a dot, or a name ending in `.local`, `.lan`, `.home.arpa` or `.internal`. Use the board's IP address. A request without `Host` is accepted |
| 429 `too_many_attempts` | only with a password: too many wrong ones. `Retry-After` has the seconds to wait. |
| 500 `internal` | the board could not check the password (out of memory; not counted as a wrong password), or could not read the request's headers: this one on any route, public ones included, and with the login off too. Try again |

The network's [roles](#networks-and-roles) are checked first: a network without the needed role answers 403 `forbidden`
with the detail `this service is not available on this interface`, whatever the credential. Logging in needs a network
with Admin.

Limits on passwords (login, `Authorization: Basic`, change of the password): after 5 wrong ones in a row from one
address, that address waits 1 s, doubling with each further one up to 60 s. For 60 s after any wrong one, at most 10 are
checked in 60 s from all addresses together. Tokens and sessions are never limited. A password in an `Authorization`
header that was right is not checked again for 60 s. A password that cannot be the admin password (not 8 to 64 bytes, or
starting with `otbr_`) is wrong without being counted.

A refused upload may end in a closed connection before the client has read the answer. `GET /auth/state` with the same
credential then tells whether the login is why.

### Routes

| Method and path | Purpose | Notable errors |
| --- | --- | --- |
| `GET /auth/state` | `{"enabled": bool, "authenticated": bool, "scope": "admin"\|"thread"\|"zigbee"\|"read"\|null, "problem": "storage"\|"password"\|null}`: whether the login is on, and what the token or session cookie of this request may do. A password is not checked here: it reads as `authenticated: false`. `problem` says why no password is right although the login is on: the settings storage did not start (`storage`; tokens do not work either), or the stored password is damaged (`password`). `auth reset` on the console helps, with `storage` until the next restart | |
| `POST /auth/login` | body `{"password": "<text>"}`; 200 `{"status":"ok"}` with the session cookie | 400 `invalid_request`, `length_required`; 401 `unauthorized` (`wrong password`); 409 `auth_off`; 413 `payload_too_large`; 415 `unsupported_type`; 429 `too_many_attempts` with `Retry-After`; 500 `storage_failed`, `internal` (the password could not be checked or processed, or the board has no random numbers since its start: then only a restart helps; not counted as a wrong one) |
| `POST /auth/logout` | no body; ends the session of the cookie and clears it; 204, also without a session | 403 `bad_origin`; 500 `storage_failed` (logged out and the cookie cleared, but the session is valid again after a restart) |
| `GET /device/auth` | `{"enabled": bool, "clock_set": bool, "tokens": [...], "sessions": <number>}`; per token `id`, `name`, `scope`, `created` (epoch seconds; `null` when the clock was not set then), `last_used` (epoch seconds; `null` when not used since the restart, and for every token while `clock_set` is `false`: then the last use is unknown), `connected` (a WebSocket or capture is open). Never the token itself | |
| `PUT /device/auth` | `{"enabled": true, "password": "<new>"}` turns the login on; 200 with the session cookie, so the caller is logged in. `{"enabled": false}` turns it off, and forgets the password and the sessions; the tokens stay. `{"password": "<new>", "current_password": "<old>"}` changes the password and ends every session, the caller's too. 200 `{"status":"ok"}` | 400 `invalid_request` (`detail` names the field; a new password is 8 to 64 bytes and does not start with `otbr_`), `length_required`; 403 `bad_host`, `wrong_password` (`current_password`); 409 `already_on`, `auth_off` (a change while the login is off); 413 `payload_too_large`; 415 `unsupported_type`; 429 `too_many_attempts` with `Retry-After`; 500 `storage_failed`, `internal` (the password could not be checked or processed, or the board has no random numbers since its start: then only a restart helps; not counted as a wrong one) |
| `POST /device/auth/tokens` | body `{"name": "<1 to 32 bytes>", "scope": "admin"\|"thread"\|"zigbee"\|"read"}`; 201 `{"id", "name", "scope", "created", "token"}`. The only answer that has the token. The name is UTF-8 without control characters | 400 `invalid_request` (`detail` names the field), `length_required`; 403 `bad_host`; 409 `too_many_tokens` (8 at most); 413 `payload_too_large`; 415 `unsupported_type`; 500 `storage_failed`, `internal` (no random numbers for a token) |
| `DELETE /device/auth/tokens/{id}` | deletes a token and closes its connections; 204 | 403 `bad_host`; 404 `not_found`; 500 `storage_failed` (deleted, but `detail` says what a restart does: this token is valid again, or the other tokens are lost) |

- `/device/auth` and `/device/auth/tokens` need `admin`. While the login is off they are open, like the rest: tokens can
  be created and deleted then, except under a name that gives 403 `bad_host`.
- The bodies must be sent as `Content-Type: application/json` (else 415), be at most 512 bytes (else 413) and arrive
  within 2 seconds in total (else 400 `invalid_request`, `the body did not arrive in time`, and the connection closes).

```
curl -X POST -H 'Authorization: Bearer <admin token>' -H 'Content-Type: application/json' \
  -d '{"name": "Monitoring", "scope": "read"}' http://<board>/device/auth/tokens
```

## Device API

| Method and path | Purpose | Notable errors |
| --- | --- | --- |
| `GET /device/status` | mode, app version and slot, `zigbee_channel` (id of the channel in Zigbee mode, `null` when none), `rcp`, `jumper` (the detection, plus `enabled`, the stored [maintenance jumper setting](#maintenance-jumper-setting), and `restart_required`), `eth` addresses, `pd`, `routing`, `sniffer` stats, `fault_reason`, `storage_ok`, `radio_chip` (this firmware's radio chip, `esp32c6` or `esp32c5`), `radio_wrong_chip` (only present when the board's built-in radio turned out to be the other chip family, ESP-Hosted or the ROM loader named it: its chip id, e.g. `esp32c5` on a build for an ESP32-C6 board; `fault_reason` is then `wrong radio chip`, and the Overview says to install the right board's firmware from the Flash page), `trel` (`enabled`, `active`, `peers` (this Thread network), `peers_other` (other networks), `tx_packets`, `tx_failures`, `rx_packets`, `peer_list`: at most 8, this network's first, each `ext_address`, `ext_pan_id`, `same_network`, `preference` (`{"ieee802154": 0..255\|null, "trel": 0..255\|null}`, OpenThread's per-radio preference; `null` when the peer is not a Thread neighbour), `address`; `trel` is `null` in a build without TREL; `active`, both counts and the counters `null` when OpenThread's state could not be read), `thread` (`null` unless the mode is `BR_RUNNING`; then `{"role":"router","network_name":"ha-thread-7c42","channel":15,"pan_id":"0x7c42","ext_pan_id":"2f7c4a91d03e6b58"}`: `role` one of `disabled`, `detached`, `child`, `router`, `leader`, `pan_id` `0x` and 4 lowercase hex digits, `ext_pan_id` 16; without an active dataset `role` is read and `network_name`, `channel`, `pan_id` and `ext_pan_id` are `null` (no `partial`); when OpenThread's state could not be read in time every field is `null` and `"partial":true` is added), `uptime_s` (seconds since boot, an integer in every mode) | |
| `GET /device/sniffer.pcap?channel=&duration=` | stream a pcap capture (`channel` 11 to 26, by default the Thread network's; `duration` 1 to 3600 seconds, by default 600); it ends when its time is up, on `DELETE /device/sniffer`, on a radio fault, and when the client closes the connection or has not answered for about 16 s | 400 `invalid_channel`, `invalid_duration`, `no_channel`; 409 `busy` (not `BR_RUNNING`); 503 `busy` (no channel given and OpenThread's state could not be read within 100 ms: retry); 500 `sniffer_failed` |
| `DELETE /device/sniffer` | stop the running capture | 404 `not_found`; 500 `sniffer_failed` |
| `GET /device/update[?check=true\|false]` | the cached state of the update check against the latest GitHub release; never waits for the network. `check=true` starts a check on a worker (the reply shows `state: "checking"`; a running check is joined) and the caller polls the plain `GET`. Fields: `state` (`never`, `checking`, `done`, `failed`), `checked_age_s` (seconds since the last finished check, `null` before the first), `error` (detail of the last failed check, else `null`), `release` (`null` until a check succeeded, then kept: `{"tag": <string>\|null, "app", "rcp": <string>\|null, "url": <release page>}`; `tag` and `rcp` are `null` when `versions.txt` has no such line; `installer_url` is the release's installer for the board's radio (`c6_installer.bin` on an ESP32-C6 board, `c5_installer.bin` on an ESP32-C5 one), which the Firmware page installs through `POST /device/radio/firmware?from_url=` before `POST /device/update` while `fault_reason` is `esp-hosted firmware`), `repo_url`, `board_id` and `chip_id` (the firmware target of this build, e.g. `ESP32-P4-WIFI6-POE-ETH` and `ESP32-P4-rev3.0`), `radio_chip` (the board's radio chip, `esp32c6` or `esp32c5`; its short name `c6` or `c5` gives the radio file names `<short>_rcp.bin` and `<short>_installer.bin`, and the `<short>_rcp` line of the release's `versions.txt` is the one `release.rcp` and `rcp_differs` read: a release without that line, e.g. an older one on an ESP32-C5 board, gives `rcp` `null` and `rcp_differs` `false`), `bundle` (the release file the board downloads, `<board_id>_<chip_id>.ota`), `running` (`{"app", "rcp"}`; `rcp` `null` when unknown), `app` (`newer`, `same`, `older`, `unknown`; `null` without a release), `rcp_differs`, `available` (`app` is `newer` or `unknown`, or `rcp_differs`). See [Updates](updates.md) | 400 `invalid_request` (`check` is not `true` or `false`); 409 `busy` (`check=true` while OTA, a radio push or ROM recovery runs) |
| `POST /device/update[?force=1\|0]` | check again (the cached result is not used), then install the latest release: the bundle, then the radio firmware when it differs, then one reboot. The body is empty and the request is held until the install ends. 200 `{"status":"ok","app":"installed"\|"unchanged","rcp":"installed"\|"unchanged"\|"failed","detail":...,"rebooting":bool}`; `rcp` `failed` means the new app is committed and the board reboots, and the next update pushes only the radio firmware. `force=1` installs although nothing is newer | 400 `invalid_request` (a body, or `force` not `0` or `1`), `invalid_bundle`; 409 `wrong_board` (the release's bundle is for another board), `up_to_date` (nothing to install, no `force`), `busy` (another long operation or a check runs; the radio firmware is to be installed and the board is sniffing or starting); 502 `check_failed` (`versions.txt` could not be fetched or read; nothing changed), `transfer_failed` (bundle download, also when the release has no file for this target; the detail names the URL; nothing changed), radio-only update: the errors of `POST /device/radio/firmware?from_url=` |
| `POST /device/ota` | upload an `otbr.bundle`, then reboot | 400 `length_required`, `invalid_bundle` (detail `the web image does not fit; is the bundle for another board?` when the web image is larger than this board's web slot); 413 `payload_too_large`; 409 `busy`, `wrong_board` (detail `the bundle is for another board`: the app image's board descriptor names another board, or it has none and this is not the ESP32-P4-WIFI6-POE-ETH; nothing is committed, see [Updates](updates.md)); 502 `transfer_failed` (the upload was interrupted) |
| `POST /device/ota/url` | body `{"url": "http(s)://..."}`, same via download (https is checked against the built-in certificate bundle; only 301, 302 and 307 redirects are followed) | 400 `invalid_request`, `invalid_bundle`; 409 `busy`, `wrong_board`; 502 `transfer_failed` |
| `POST /device/radio/firmware[?from_url=]` | (`from_url` is an `http://` or `https://` address; redirects are followed) push the radio firmware (`c6_rcp.bin` on a board with an ESP32-C6, `c5_rcp.bin` on one with an ESP32-C5) to the built-in radio, then wait (up to 180 s) until the mode on it runs again (Thread, Zigbee or the RCP proxy); on a factory radio (`fault_reason` `esp-hosted firmware`) only the installer (`c6_installer.bin` or `c5_installer.bin`) with this firmware's base version for the radio chip, sent through ESP-Hosted, then `{"installed":null}` and `no rcp firmware` | 400 `length_required` (also when the server of `from_url` gives no Content-Length), `invalid_request` (`from_url` is malformed, over 256 bytes or not `http(s)`, or a body was sent with it), `invalid_image` (also the installer to our updater, anything else to ESP-Hosted, an installer with another base version), `image_too_large`, `wrong_radio_chip` (the image is for another radio chip: its header names the C5 on a C6 board or the reverse, an RCP image or an installer; refused before the radio erases anything); 413 `payload_too_large`; 409 `busy` (sniffing, starting, OpenThread being moved, update running), `c6_busy` (`rcp-proxy` on the built-in radio has a connected peer; the code keeps this name on a board with an ESP32-C5); 502 `fetch_failed`, `push_failed`, `install_failed` (ESP-Hosted transfer of the installer), `restart_failed` (the image is installed, but the mode on the built-in radio did not start on it, whatever the mode; the detail names it and why: "the image is installed, but OpenThread did not start on it: <reason>", or "...: still starting after 180 s") |
| `POST /device/radio/recover` | maintenance jumper: rewrite the built-in radio's base image (no RCP firmware) and restart | 200 `{"recovered":true,"rcp":"<installed version>"\|"no rcp firmware"\|"unknown","mode":...}` (also when the radio has no RCP firmware afterwards); 400 `invalid_request` (a body was sent); 412 `no_jumper` (`detail` `the maintenance jumper is off in settings` when the setting is off); 409 `busy`, `c6_busy`; 502 `recovery_failed` (only when the recovery itself failed) |
| `GET /device/radio/log` | jumper: the newest 16 KB of the built-in radio's console (`text/plain`) | 412 `no_jumper` (`detail` `the maintenance jumper is off in settings` when the setting is off) |
| `PUT /device/radio/jumper` | body `{"enabled": bool}` (required, no other keys): the [maintenance jumper setting](#maintenance-jumper-setting); applies at the next restart; replies `{"enabled": bool, "restart_required": bool, "disables": ["uart-1", ...]}` | 400 `invalid_request` (`enabled` missing or not a boolean, other keys), `length_required`; 413 `payload_too_large` (over 512 bytes); 500 `storage_failed`, `no_memory` (nothing changed) |
| `GET /device/diag` | per-core load, per-task CPU/stack/affinity, memory, OpenThread lock stats, uptime, reset reason, chip temperature (`chip_temperature_c`, die temperature in °C with one decimal, `null` when unavailable) | 503 `busy` (the figures are being updated: retry), `not_started` |
| `GET /device/network` | `mode` (`single` for one network, `split` for two), `active` (the running config: the stored one, or the defaults after a fallback) and `trial` (the config being tried, with `remaining_s`; `null` when no trial runs; `active` is never `null`), both in the new shape, `dns_servers` (3 entries, see [Networks and roles](#networks-and-roles)), `vlan_rx_dropped`, `fallback` (and `error`), and `interfaces[]` (`name`, `vlan`, `roles`, `link`, `ipv4`, `ipv6`). See [Networks and roles](#networks-and-roles) | 503 `not_started` |
| `PUT /device/network` | store a trial network config and reboot into it (body: see [Networks and roles](#networks-and-roles)): 200 `{"status":"trial","detail":...}`, and the board goes back to the old config unless the trial is confirmed within 300 s; a body that changes only `trel` is applied at once without a trial (`{"status":"applied"}`; `{"status":"saved","detail":...}` when Thread is not running or busy and it applies at the next start; see [TREL](networking.md#trel-thread-over-ethernet)) | 400 `invalid_config` (`detail` names the field, see [Networks and roles](#networks-and-roles)), `length_required`, `invalid_request`; 409 `busy` (also a `trel`-only change while a trial runs); 413 `payload_too_large`; 503 `not_started`; 500 `store_failed` |
| `POST /device/network/confirm` | commit the trial config (no body); 200 `{"status":"confirmed"}` | 400 `invalid_request` (a body was sent); 409 `no_trial`; 403 `wrong_interface` (the request is not on a network with the Admin role, or comes from the Thread mesh); 500 `store_failed` |
| `GET /device/names` | network names: `hostname`, `hostname_default`, `hostname_live` (differs after an mDNS conflict rename), `ha_name_follows_hostname`, `ha_name`, `ha_name_effective`, `http_advert`, `http_advert_available` (false unless the network with the Thread backbone carries Admin), `dhcp_name`, `dhcp_name_default`, `mode` | |
| `PUT /device/names` | body `{hostname, ha_name_follows_hostname, ha_name, http_advert, dhcp_name}` (all required; empty hostname / DHCP name = default); applied live, no reboot; replies the GET body plus `applied` and, when a live step failed, `detail` | 400 `invalid_config` with `field` (`hostname`, `ha_name`, `dhcp_name`, or a missing / wrongly typed key, `body` for no JSON object), `length_required`, `invalid_request`; 413 `payload_too_large`; 500 `storage_failed` |
| `GET /device/time` | clock and NTP sync: `enabled`, `mode` (`auto` \| `custom`), `server` (the custom server; may be empty in `auto`), `state` (`off`, `waiting`: no answer yet and under a minute since the start or the last save; `synced`; `unreachable`: no answer for a minute, or every server in use stopped answering), `now` (board time, epoch seconds; `null` when the clock is not set, before 2020), `synced_age_s` (seconds since the last answer; `null` when none since boot), `source` (`custom`, `dhcp`, `default` = `pool.ntp.org`, `null` when off), `servers` (`[{address, answered}]`, the servers in use, `answered` on the one that answered last), `dhcp_servers` (what the DHCP lease names, up to two, whatever the mode), `dhcp_iface` (`single` for the only network, `mgmt` or `thread_bb` with two, or `null` when not known) | |
| `PUT /device/time` | body `{enabled, mode, server}` (all required; `server` at most 63 bytes, a hostname, IPv4 or IPv6 address; required in `custom`; in `auto` an empty server keeps the stored custom one); applied live, no reboot; replies the GET body | 400 `invalid_config` with `field` (`enabled`, `mode`, `server`, `body` for no JSON object), `length_required`, `invalid_request`; 413 `payload_too_large` (over 256 bytes); 500 `storage_failed` |
| `GET /device/thread` | leader weight: `leader_weight_adjustment` (stored, -16..16), `leader_weight` (this board's local weight) and `leader_weight_base` (weight minus adjustment); only the adjustment while OpenThread is not running, plus `partial: true` when its lock was not free in time | |
| `PUT /device/thread` | body `{leader_weight_adjustment?, become_leader?}` (at least one; `8.0` counts as 8; `become_leader: false` does nothing). Order: validate the whole body, store and apply the adjustment, then take over as leader (only from a strictly lower weight; never automatic). Replies the GET body plus `applied` (and `detail` when false: `Thread is not running` or `OpenThread is busy, applied within seconds or at the next start`) and `"become_leader":"started"` (the reply then always has the weights: when they cannot be read again, those the take-over read) | 400 `invalid_config` with `field` (`leader_weight_adjustment`, `become_leader`, `body`), `length_required`, `invalid_request`; 409 `cannot_take_over` with `detail` `weight not higher` / `already leader` / `not attached` / `not router eligible` (an adjustment sent in the same body stays stored); 409 `busy` (`mode <MODE>`); 413 `payload_too_large`; 500 `storage_failed`, `internal` (`taking over failed`); 503 `busy` (`OpenThread is busy, retry` or `OpenThread is restarting, retry`). When the body also had an adjustment, a 409/503/500 from the take-over step also carries `leader_weight_adjustment` (the stored value) and `applied` |
| `GET /device/thread/router_bans` | the router ban list, see [Keeping a device from routing](#keeping-a-device-from-routing): `active` (the list is in force now; when `false`, `reason` is `not_leader`, `not_attached` or `not_running`), `capacity` (16), `bans`: per entry `ext_address` (16 lower-case hex digits), `router_id` (only while `active`, when the router table holds one for the address), `refused` (since boot) and `last_refused_s` (absent when never refused); `partial: true` with no `active` and no `router_id` when the OpenThread lock was not free in time | |
| `POST /device/thread/router_bans` | body `{ext_address, release?, router_id?}` (at most 128 bytes; `ext_address` 16 hex digits, either case; `release` default `false`; `router_id` 0..62, read only with `release`). Adds the address to the list. 201 with the GET body for a new entry, 200 for one already listed. With `release` the body also has `released` and, when it is `false`, a `detail`: `not leader`, `router id not known`, `router id not in use`, `router id belongs to another device`, `busy` (lock not free within 1 s) or the OpenThread error name | 400 `invalid_config` with `field` (`ext_address`: not 16 hex digits or this board's own address; `release`: not a boolean; `router_id`: not an integer 0..62 or this board's own; `body`: not a JSON object, or it holds the escape `\u0000`), `invalid_request`, `length_required`; 409 `list_full`; 413 `payload_too_large`; 500 `storage_failed` |
| `DELETE /device/thread/router_bans/{ext_address}` | removes the address from the list; 204. Nothing is sent to the device | 400 `invalid_config` (`field` `ext_address`); 404 `unknown_ban`; 500 `storage_failed` |
| `POST /device/topology` | start a mesh scan (or join the running one); 202 with the state object | 409 `busy` (`mode <MODE>`, an update or radio job running, `a capture stream is already running` while a capture stream holds the pcap slot, `mesh diagnostics are in use`); 503 `busy` (`OpenThread is busy, retry`, or `topology scan unavailable` when the scan component failed to start at boot); 500 `no_memory` |
| `GET /device/topology` | the scan, without mesh traffic: `state` is `idle`, `running` (with `progress`), `done` (with `age_s` and `result`) or `failed` (with `age_s` and `error`: `busy`, `stopped` or `no_memory`), see [Topology scan result](#topology-scan-result); in a build with TREL, a link of this board's router carries `transport` when OpenThread knows that neighbour's radios: `{"ieee802154": 0..255\|null, "trel": 0..255\|null}` (OpenThread's preference per radio, `null` for a radio it does not use); no `transport` on this board's link means its radios are unknown, and other routers' links never have it; the result carries service records from every SRP server, see [Service records](#service-records-in-the-topology-scan) | |
| `GET /device/routing` | routing settings and status, see [Routing](#routing) | 503 `not_started` |
| `PUT /device/routing` | store the routing settings and apply them live (no reboot) | 400 `invalid_request` (`detail` names the field), `length_required`; 413 `payload_too_large` (over 2048 bytes); 500 `storage_failed` (nothing changed), `internal` (the body could not be checked, `detail` is the error; nothing changed), `no_memory` (the settings were stored and applied, the answer could not be built); 503 `not_started` |
| `GET /device/console` | Thread console setting and session: `{"enabled": bool, "session": null \| {"peer": "<address>", "since_s": <s>}}`, see [Thread console](#thread-console) | |
| `PUT /device/console` | body `{"enabled": bool}`; stored, off by default; turning it off closes the session (4003); replies like GET | 400 `invalid_request` (`enabled` missing or not a boolean), `length_required`; 413 `payload_too_large`; 500 `storage_failed`; 503 `not_started` (the console did not start at boot) |
| `GET /device/console/ws` | WebSocket: the board's OpenThread CLI, see [Thread console](#thread-console) | 403 on a network without the Admin role; 503 `no_radio` in `NO_RADIO` |
| `GET /device/logging` | log settings and status: `max_level` (the highest level this build compiles in: `info` in a release build, `verbose` in a test build), `channels` (`uart`, `jtag` with `host`, `syslog` with `target` and `state`), `components` (`"*"` is the default level), `known_tags`, `viewers`, `counters` (`sent` and `dropped` for `uart`, `jtag`, `syslog`, `live`), see [Logging](logging.md) | 503 `not_started` |
| `PUT /device/logging` | any subset of `channels.<name>.level`, `channels.syslog.target` and `components`; applied at once and stored; `components` replaces the override set (`"*"` sets the default); a level above `max_level`, or `"*"` above `debug`, is refused; unknown keys are ignored, so a client may PUT back what GET gave it; replies like GET | 400 `invalid_request` (`detail` names the field, e.g. `channels.syslog.target`, `components.<tag>`; a tag listed twice is refused), `length_required`; 413 `payload_too_large` (over 4096 bytes); 500 `storage_failed` (the levels are in force but were not stored), `no_memory`; 503 `not_started` |
| `GET /device/logging/ws` | WebSocket: the live log, see [Live log](#live-log) | 400 `invalid_request` (`level` in the URL is not a level or is above `max_level`), 403 on a network without the Admin role, 503 `too_many_viewers` (two viewers are open) |
| `GET /device/channels` | every radio channel and the modes the board offers, see [Radio channels](#radio-channels) | |
| `POST /device/channels` | add a [wired radio](wired-radios.md) (`kind` `uart`, `label`, `pins`, optionally `baud`, `flow_control`); 201 with the channel | 400 `bad_value` (`detail` names the field, e.g. `pins.rx`), `length_required`; 409 `pin_unavailable`, `pin_taken`, `no_free_port`, `no_free_channel`; 413 `payload_too_large` (over 512 bytes); 500 `failed`; 503 `not_started`, `mux_busy` (the radio may still be added) |
| `GET /device/pins` | the board's header pins and which are usable for a wired radio, see [Radio channels](#radio-channels) | |
| `PUT /device/channels/{id}` | any of `mode`, `baud`, `flow_control` and an `rcp_proxy` object, on a wired radio also `label` and `pins`; replies with the channel (`"reboot": true` when the mode's consumer reboots), or 202 `{"moving": true, "moved_from": "<id>"}` when Thread moves to this channel (also for a start, `moved_from` null, and a stop of Thread, `moved_from` the channel itself); `otbr` on the channel that runs Zigbee is no 202 but the channel with `"reboot": true` (Thread moves or starts there through the reboot) | 400 `bad_value` (`detail` names the field), `length_required`; 404 `unknown_channel`; 409 `unavailable`, `not_available`, `incompatible`, `undetected`, `mode_taken`, `probe_failed`, `port_taken`, `busy`, `in_use`, `pin_unavailable`, `pin_taken`, `usbip_enabled`; 413 `payload_too_large` (over 512 bytes); 500 `failed`; 503 `mux_busy` (the radio mux took the change but did not answer in time: a mode, speed or proxy change may still be applied, a start, move or stop will not) |
| `DELETE /device/channels/{id}` | forget an unplugged radio, or a wired radio whose mode is `off`, and its settings; 204 | 404 `unknown_channel`; 409 `in_use` (the C6, a plugged-in radio, or a wired radio whose mode is not `off` or onto which Thread is being moved); 500 `failed`; 503 `not_started`, `mux_busy` (taken but not answered in time: the radio may still be forgotten) |
| `GET /device/usb` | the USB port speed, see [USB port speed](#usb-port-speed) | 500 `storage_failed` |
| `PUT /device/usb` | `{"speed": "full"\|"high"}`: stores the speed (it applies at the next USB host start, a restart) and answers `{"restart_required": bool}` | 400 `invalid_request`, `length_required`; 413 `payload_too_large` (over 64 bytes); 500 `storage_failed` |
| `GET /device/usbip` | USB/IP server setting and status, see [USB/IP](#usbip) | |
| `PUT /device/usbip` | `{"enabled": bool}` or `{"kick": true}`, see [USB/IP](#usbip) | 400 `bad_value`, `length_required`, `invalid_request`; 409 `usb_channel_in_use`, `busy`; 413 `payload_too_large` (over 128 bytes); 500 `storage_failed` |
| `GET /device/zigbee` | Zigbee mode status, see [Zigbee coordinator](#zigbee-coordinator-experimental) | 409 `not_zigbee` (no channel runs `ziggurat`) |
| `POST /device/reboot` | reboot | 409 `busy` while an update or push runs (other reboots, such as the network trial revert, `net reset` and `DELETE /node`, wait until it ends) |
| `GET /metrics` | device health and Thread figures in the Prometheus text format, see [metrics](metrics.md) | 500 `no_memory` |

`/device/status` modes: `STARTING`, `BR_RUNNING`, `SNIFFER`, `RADIO_FAULT`, `NO_RADIO` (no present radio channel is in `otbr`: Thread is switched off on purpose or its dongle is unplugged; the Thread REST API and the console WebSocket answer 503 `no radio in OTBR mode`). `otbr_channel` is the id of the channel stored in mode `otbr` (present or not), or `null` when none is: it is not proof that Thread runs there, which only `mode` `BR_RUNNING` or `SNIFFER` says (in `NO_RADIO` it names the unplugged dongle, in `RADIO_FAULT` the faulted radio). The Radios page shows "Thread runs on" only then, otherwise a warning with the state. `POST /device/radio/firmware` and `POST /device/radio/recover` also answer 409 `c6_busy` while `rcp-proxy` on the built-in radio has a peer (the code keeps its name on every board).

### Topology scan result

`progress` has `routers` (to ask), `queried` (routers done), `children` (`total`, `queried`: the awake children asked
for their addresses) and `info` (see [Device info](#device-info-in-the-topology-scan)). `result` has:

- `partial`: `true` when a router did not answer, a router's `children_detail` is `false`, or the 60 s cap hit before
  the routers, their children and the addresses were read.
- `network`: `name`, `channel`, `partition_id`, `leader_router_id`, `mesh_local_prefix`, `this_rloc16`, `omr_prefixes`.
- `routers[]`: `rloc16`, `router_id`, `ext_address`, `version` (when known), `leader`, `this_device`, `border_router`,
  `links` (`router_id`, `lq_in`, on this board's router also `transport`), `addresses`, `responded`, `children_detail`
  (`false` when the details of its children could not be read completely), `children` and `info`. A router that did not
  answer has only `router_id`, `rloc16`, `responded` (`false`) and `info`.
- `children[]` of a router: `rloc16`, `mode` (`rx_on_when_idle`, `full_thread_device`, `full_network_data`), `lq_in`,
  `addresses`, `info`, and `addresses_reported` (`false`) only when its router gave no addresses for it and the child
  itself did not answer or was not asked in time. While the router's `children_detail` is `true` and its child table
  listed the child, also `ext_address`, `timeout_s`, `age_s`, `connected_s`, `rssi_avg`, `rssi_last`, `link_margin_db`,
  `version`, `csl`, and `frame_error_pct` and `message_error_pct` when the router tracks them.
- `srp_hosts` and `srp_servers`: see the next section.

### Service records in the topology scan

The scan result lists the hosts and services registered with the network's SRP servers (`srp_hosts`) and says which
servers were asked (`srp_servers`). The SRP step runs next to the router and child phases from the start of the scan,
with its own 15 s budget inside the 60 s cap.

- Where records come from: this board's SRP server is read locally (with lease and key lease). Every other DNS/SRP
  server in the network data is asked over DNS-SD on port 53 for `_matter._tcp`, `_matterc._udp`, `_esphomelib._tcp`,
  `_hap._udp`, `_http._tcp`, `_meshcop._udp` and `_trel._udp`. An instance the browse answer did not describe (SRV,
  TXT and an address) is resolved for port, host address and TXT (with a follow-up AAAA query when the SRV answer has
  no address), unless the browse answer gave addresses and none passes the filter below; ESPHome and HomeKit resolves
  go first. At most 4 queries are in flight, 2 per server while several are asked; a server whose query times out
  before it answered anything is not asked again. A record whose TXT cannot be parsed is kept without TXT.
- Filter: a host is kept when it has an address under an OMR prefix or the mesh-local prefix. A border router record
  (`_meshcop._udp`, `_trel._udp`) is kept when its extended PAN ID (`xp`) is this network's and it has an extended
  address (`xa`) other than this board's.
- De-duplication: by host name; a host seen on several servers is listed once.
- Limits: 64 hosts, 8 services per host, 512 TXT bytes per service (`txt_truncated` is set when cut), 6 subtypes per
  service, 48 resolves per scan (16 of them kept for `_esphomelib._tcp` and `_hap._udp`), 15 s.
- A server that does not answer never sets `partial`. `srp_servers[].state` is `answered` (at least one query was
  answered, an empty answer counts, and all its queries ended), `no_answer` (no query it was asked got an answer:
  they all timed out or failed, or it was given up after a timeout), or `cut_short` (the budget or the cap ended the
  step while it still had queries in flight or waiting and had not been given up, or it answered only after its
  waiting queries were dropped).

```json
"srp_servers": [
  {"rloc16": 26624, "address": "fd8f:...:a75c", "port": 53536, "this_board": true, "state": "answered", "hosts": 1},
  {"rloc16": 4096, "address": "fd8f:...:bff7", "port": 53554, "this_board": false, "state": "answered", "hosts": 2}
],
"srp_hosts": [{
  "name": "c6-thread-test", "addresses": ["fd87:9b49:8264:1:c158:979b:6560:a15f"],
  "source": 26624, "lease_s": 7012, "key_lease_s": 1209412,
  "services": [{
    "instance": "c6-thread-test", "type": "_esphomelib._tcp", "port": 6053, "source": 26624,
    "subtypes": [], "txt": "<base64 of the TXT RDATA>", "txt_truncated": false
  }]
}]
```

- `srp_servers[]`: `rloc16` (number) of the server router, its `address`, the SRP `port` from the network data (the
  DNS query goes to port 53), `this_board`, `state`, and `hosts`, the hosts kept from it (after the address filter,
  before de-duplication).
- `srp_hosts[].source` and `services[].source`: the `rloc16` of the server the record came from. `lease_s` and
  `key_lease_s` only for hosts from this board's server; hosts from other servers have `ttl_s` instead.
- `services[].port` is the SRV port. `txt` is the base64 of the raw TXT RDATA, `""` when the record has none.
  `subtypes` is always empty for hosts from other servers.

### Device info in the topology scan

After the router and child tables, the scan asks every router and every child (except this board, which is read
locally) for its Network Diagnostic vendor TLVs. Each router and each child in the result carries an `info` object.
While the scan runs, `progress.info` counts the answers.

- `info.state`: `answered` (the device replied; the fields below follow), `no_answer` (asked, but the deadline passed
  or the send failed), `cut_short` (still queued when the cap hit), `not_asked` (never asked: a router that did not
  answer discover, or any device when the 60 s cap hit before the info step). This board's router entry is always
  `answered`, with its local values.
- Fields, present only after an answer and only when not empty:

| Field | Format |
| --- | --- |
| `eui64` | factory EUI-64, 16 hex digits |
| `vendor_name` | string, up to 32 bytes |
| `vendor_model` | string, up to 32 bytes |
| `vendor_sw_version` | string, up to 16 bytes |
| `thread_stack_version` | string, up to 64 bytes, e.g. `openthread-esp32/fff9895c-b678a4f; esp32c6;  2026-11-03 21:47:25` |
| `vendor_app_url` | string, up to 96 bytes |
| `vendor_oui` | 24-bit OUI, 6 hex digits |

- Strings are JSON-escaped; bytes that are not valid UTF-8 become U+FFFD. A device may answer with none of the asked
  TLVs: it is `answered` and has no fields.
- `progress.info` is `{total, answered, sleepy_waiting, wait_s, awake_left, done}`: devices to ask, devices that
  replied (`answered` counts replies only, not `no_answer`), sleepy devices still waiting, the seconds until the
  latest sleepy deadline (0 when none waits), awake devices (routers and rx-on children) queued or in flight, and
  devices answered or given up (`done` counts `no_answer` too). Once `awake_left` is 0 only sleepy devices are left.
- A sleepy child answers only after its next poll. The scan waits for sleepy children up to 300 s from the scan start,
  each for the child's own timeout from the child table (240 s when unknown), and asks again every 60 s while it
  waits (OpenThread drops an unanswered request after 62-93 s, so one request is always pending). Every other step stays bounded by the 60 s cap. At
  the sleepy cap the scan finishes with what it has. Missing info never sets `partial`.
- During the info step the scan holds no mesh diagnostics operation, so the REST `/topology` and diagnostics endpoints
  work; `POST /device/topology` joins the running scan. Both answers reach the scan, which ignores one that can't be
  its own: with a TLV the scan does not ask for, or with addresses it did not ask for (or none when it did). A REST
  Get for a subset of the scan's TLVs at the same moment can still be taken as its answer; it describes that device
  correctly.
- When this board is a child, its own child entry is read locally, like its router entry.

```json
"info": {"state": "answered", "eui64": "0a1b2cfffe3d4e5f", "vendor_name": "Home Assistant",
         "vendor_model": "OpenThread Border Router",
         "thread_stack_version": "OPENTHREAD/cb18e0f; POSIX; Oct  6 2026 20:28:48"}
```

### Keeping a device from routing

Some Thread devices are bad routers: they drop or delay the traffic they forward, and the devices behind them suffer.
Thread has no standard way to stop a device from becoming a router, but the [leader](glossary.md) hands out the
[router IDs](glossary.md), so a leader that refuses chosen devices keeps them as children. The router ban list is a
list of up to 16 devices, each by its [extended address](glossary.md), that this board refuses a router ID while it is
the leader. The list is stored in flash, survives a reboot and `net reset`, and can be read and changed in every mode.
To make this board the leader, see [Choosing the leader](thread-network.md#choosing-the-leader).

The list only works while this board is the leader and the mode is running. `GET` shows it: `active` is `true` while
the list is in force, otherwise `reason` says why. If another device takes over the leader role (for example after
this board was off for about two minutes), the list does nothing until the board is made leader again; only `active`
shows that.

```
curl http://<board>/device/thread/router_bans
curl -X POST -d '{"ext_address": "f4ce36a1b2c3d4e5", "release": true}' http://<board>/device/thread/router_bans
curl -X DELETE http://<board>/device/thread/router_bans/f4ce36a1b2c3d4e5
```

`refused` counts how often this board refused the device a router ID since boot, and `last_refused_s` is how many
seconds ago the last refusal was. A banned OpenThread device asks again about every minute or two, so `refused` grows
slowly; a much higher rate marks a device that retries hard. Only OpenThread's reaction to a refusal is known.

`release` is optional and runs once, only when the request is made. A device that is a router now holds its router ID
and asks for none while it stays attached, so without `release` it stays a router until it next attaches again (or
until this board takes over the leader role, when every router asks again). `router_id` in `GET` shows a listed device
that still holds a router ID. With `release` this board takes the ID away at once, from the ID the router table holds
for the address or, when it holds none, from `router_id`; the released device keeps its children until its next
request is refused, up to about two minutes later.

Warnings:

- If a banned device is the only router in reach of some devices, those devices lose the network. This board cannot
  know that.
- A release moves the router's children, up to two minutes later: they attach elsewhere, and traffic to them can drop
  meanwhile.
- A wrong `router_id` (for example from an old topology scan) can name an ID that now belongs to another router whose
  address this board does not know. That router is released, attaches again and asks for an ID within two minutes; its
  children may move once.
- The list is by extended address. A device that is factory-reset can get a new address and is no longer listed.
- A ban is not silent: while the network has fewer than 16 routers, the device asks again every minute or two for
  good, one small request and reply each time.

### Routing

How the core router learns the route into the mesh (see [Routing to the mesh](routing.md)).
`GET /device/routing` returns this shape; `PUT /device/routing` takes the same body, without `status` (ignored if sent),
and answers 200 with the new GET shape:

```
{
  "method": "bgp",
  "omr": {"mode": "custom", "prefix": "2001:db8:42:100::/64"},
  "announce_ula": true,
  "bgp": {
    "local_asn": 4200000001,
    "router_id": null,
    "hold_time": 90,
    "peers": [ {"address": "2001:db8:42::1", "asn": 4200000001} ]
  },
  "status": {
    "omr_prefix": "2001:db8:42:100::/64",
    "own_omr_prefix": "2001:db8:42:100::/64",
    "ula_prefix": "fd98:2656:4740:1::/64",
    "announced": ["2001:db8:42:100::/64", "fd98:2656:4740:1::/64"],
    "bgp": {
      "router_id": "192.168.20.15",
      "blocked": null,
      "peers": [ {
        "address": "2001:db8:42::1",
        "state": "established",
        "uptime_s": 8123,
        "last_error": null,
        "received_dropped": 3
      } ]
    },
    "ripng": null
  }
}
```

Settings (defaults: `pd`, `auto`, `false`, local ASN 4200000001, router ID `null`, hold time 90, no peers):

- `method`: `pd`, `ripng`, `bgp` or `off`. Required.
- `omr`: required. `mode` `auto` or `custom`; `prefix` is required for `custom` and ignored for `auto` (GET shows
  `null`). The prefix is a /64 with the host bits zero, not `::/64`, not link-local (`fe80::/10`), not multicast, and
  not on-link on the backbone.
- `announce_ula`: `true` or `false`. Required.
- `bgp`: optional; left out, the stored BGP settings stay (their peers still get the address checks below, so a peer
  that has become one of the board's own addresses is refused with `bgp.peers`). When present it is checked whatever the method, so the
  stored BGP settings are always valid, and it must be complete (`null` is refused):
  - `local_asn` and each peer's `asn`: 1..4294967295, not 23456 (AS_TRANS);
  - `router_id`: `null` (use the backbone IPv4 address) or a dotted IPv4 address other than `0.0.0.0`; the backbone
    address wins when there is one;
  - `hold_time`: 0 or 3..65535;
  - `peers`: 0..2 entries with distinct addresses, not multicast, not `::`, not one of the board's own addresses. A
    link-local address is on the backbone interface.
- Method `bgp` needs at least one peer.

A body that fails a check answers 400 `{"error": "invalid_request", "detail": "<field>"}` and changes nothing. The
field is one of `body` (not a JSON object), `method`, `omr`, `omr.mode`, `omr.prefix`, `announce_ula`, `bgp`,
`bgp.local_asn`, `bgp.router_id`, `bgp.hold_time`, `bgp.peers`.

Status:

- `omr_prefix`: the OMR prefix the mesh uses, which OpenThread picks among all border routers (it can be another
  border router's); `own_omr_prefix`: this board's OMR prefix (custom, delegated or ULA), withdrawn while another one
  is preferred; `ula_prefix`: the self-generated ULA. Each is `null` while unknown.
- `announced`: what RIPng or BGP announces now; empty with `pd` and `off` and while the border router is not running.
- `bgp`: `null` unless the method is `bgp`. `router_id` is the one in use (`null`: none). `blocked` is `null` or why
  sessions do not run: `"no router id"`, `"no link-local address"`. One entry in `peers` per configured peer: `state`
  is `idle`, `connect`, `active`, `opensent`, `openconfirm` or `established`; `uptime_s` counts from Established (0
  when down); `received_dropped` counts the routes received and dropped; `last_error` is `null` or, for example,
  `"notification 6/2 received"`, `"notification 4/0 sent"`, `"connect: refused"`, `"connect: host unreachable"`,
  `"hold timer expired"`, `"connection lost"`.
- `ripng`: `null` unless the method is `ripng`, else `{"last_update_s_ago", "updates_sent", "requests_answered",
  "responses_dropped"}`. `last_update_s_ago` is `null` before the first update.

`/device/status` carries a summary, `null` while routing is not running:

```
"routing": {"method": "bgp", "omr_mode": "custom", "announced_count": 2, "peers_established": 1, "peers_configured": 1}
```

`peers_established` and `peers_configured` are `null` unless the method is `bgp`. The `pd` object stays as it is; with
any method but `pd` its `state` is `disabled`.

### Thread console

The board's own OpenThread CLI over a WebSocket, for debugging a mesh without a second Thread device. The board stays a
border router while it is used. It is off by default: turn it on with `PUT /device/console` or on the
**Thread › Console** page. One session at a time; a new one takes over.

- Send one command per text frame (a leading `ot ` is dropped, the line may be up to 383 bytes). The CLI's output comes
  back as text frames, ending with `Done` or `Error <n>: <text>`. Async commands such as `ping` and `dns browse` print
  their result later, before their `Done`.
- Board notices are separate frames starting with `# `: `# Connected to <host> (OpenThread <version>, <role> <0xRLOC16>)`,
  `# Thread is not running (mode <MODE>)` (lines run only in `BR_RUNNING`), `# Busy: "<line>" is still running` (only
  `factoryreset` gets through while a command runs), `# Line too long (max <n> bytes)`, `# Output dropped (<n> bytes)`
  (more than 8 KB waiting), `# Closed: a new console session opened from <address>`,
  `# Closed: the console was turned off`.
- Close codes: 4001 taken over, 4003 the console is off (also right after the upgrade), 4009 output not read for 15 s,
  1001 `no answer` (the board pings every 10 s; 30 s without a pong), 1007 a line with a NUL byte, 1009 a frame over
  1 KB, 1013 the board has no room for another session (try again).
- Every command is logged at INFO by its first word and length only, as the rest can carry keys
  (`console <peer>: dataset (52 bytes)`). The page asks before `factoryreset`, `reset`, `thread stop`, `ifconfig down`
  and `dataset` changes; a raw WebSocket client does not.

```
websocat ws://<board>/device/console/ws
```

With the login on, add `-H='Authorization: Bearer <admin token>'`, for the live log below too.

### Logging

Concepts, channels and levels are in [Logging](logging.md), the internals in
[Internals](reference/internals.md#logging). `GET /device/logging` answers

```json
{
  "max_level": "verbose",
  "channels": {
    "uart": {"level": "info"},
    "jtag": {"level": "info", "host": false},
    "syslog": {"level": "off", "target": "", "state": "off"}
  },
  "components": {"*": "info", "ziggurat": "debug"},
  "known_tags": ["esp_netif", "OPENTHREAD", "ziggurat"],
  "viewers": 0,
  "counters": {"uart": {"sent": 0, "dropped": 0}, "jtag": {"sent": 0, "dropped": 0},
               "syslog": {"sent": 0, "dropped": 0}, "live": {"sent": 0, "dropped": 0}}
}
```

Levels are `off`, `error`, `warning`, `info`, `debug`, `verbose`. `syslog.state` is `off`, `resolving`, `sending`,
`unresolved` (the name does not resolve) or `no_socket` (resolved, but no UDP socket was free; tried again like a
failed lookup). `jtag.host` is whether a USB host is connected; while none is, JTAG lines are neither sent nor counted.
`target` is `host[:port]` (port 514 when omitted; `[fd00::1]:514` for IPv6). `components` holds one level per tag plus
`"*"`; a tag is 1 to 23 bytes of printable ASCII without spaces, quotes or backslashes (else 400
`components.<tag>`). A `PUT` with `components` replaces the whole override set, so leaving a tag out removes its
override. The syslog level cannot be raised above `off` while the target is empty (400 `channels.syslog.target`).

### Live log

`GET /device/logging/ws` sends the log lines logged after the connection, one per text frame, as
`<L> (<uptime ms>) <tag>: <text>` with `L` one of `E W I D V`. Connect with `?level=<level>` (default `info`); a text
frame `{"level":"<level>"}` changes the level of this viewer only (anything else is answered with a `# ignored` notice).
Board notices start with `# `: `# dropped <n> lines` (this viewer lost lines; shown whatever its level). At most two
viewers: a third is refused with 503 before the upgrade. The board pings every 10 s and closes with 1001 `no answer` a
client silent for 30 s, with 1009 one that sends a frame over 128 bytes, and with 1013 a new one it has no room for.
Frames are valid UTF-8: ill-formed bytes in a line are replaced by U+FFFD. Viewers (and syslog) get no `debug` or
`verbose` lines of the network-path tags (`httpd*`, `esp.emac*`, `esp_eth*`, `esp_netif*`, `lwip*`, `vfs_calls*`).

```
websocat 'ws://<board>/device/logging/ws?level=debug'
```

### Radio channels

Every radio is a channel: the built-in radio, the ESP32-C6 (`builtin-c6`) or on a board with an ESP32-C5 the ESP32-C5
(`builtin-c5`, label "ESP32-C5 (built-in)"), kind `builtin` (its id was `c6` before, which is no longer accepted; the NVS key and the error code `c6_busy` keep the `c6` name on every board) and a USB dongle (`usb-<vid>-<pid>`, plus `-<serial>` when the device
reports one) and a wired radio (`uart-1` or `uart-2`, kind `uart`, see [Wired radios](wired-radios.md)). Concepts, modes and behaviour are in [Radios](radios.md). `GET /device/channels` answers

```
{"available_modes": ["off", "otbr", "rcp-proxy", "ziggurat"], "usbip": false, "usb_open_max": 1, "uart_max": 2,
 "channels": [
  {"id": "builtin-c6", "kind": "builtin", "label": "ESP32-C6 (built-in)", "mode": "otbr", "stored_mode": "otbr",
   "state": "running", "error": null, "line": {"baud": 460800, "flow_control": false}, "usb": null, "uart": null,
   "caps": {"firmware_update": true, "hw_reset": true, "flow_control": false},
   "rcp_proxy": {"direction": "listen", "adapter": "tcp", "port": 6638, "host": "", "framing": "hdlc",
                 "state": null, "peer": null, "last_error": null},
   "firmware": {"type": "spinel", "version": "1.4.0", "chip": "esp32c6", "baud": null, "source": "passive", "at": 1762430000},
   "counters": {"frames_in": 10, "frames_out": 9, "bytes_in": 1000, "bytes_out": 900, "drops": 1, "resets": 2, "rx_errors": 3,
               "uart_errors": 0},
   "channel_state": "ready", "channel_reason": null, "mode_state": "running", "mode_reason": null, "open": true,
   "usb_owner": null},
  {"id": "usb-10c4-ea60-abc123", "kind": "usb", "label": "Sonoff Zigbee 3.0 USB Dongle Plus", "mode": "rcp-proxy",
   "stored_mode": "rcp-proxy", "state": "running", "error": null, "line": {"baud": 115200, "flow_control": true},
   "usb": {"vid": "10c4", "pid": "ea60", "serial": "abc123", "driver": "cp210x"}, "uart": null,
   "caps": {"firmware_update": false, "hw_reset": false, "flow_control": true},
   "rcp_proxy": {"direction": "connect", "adapter": "udp", "port": 9999, "host": "host.local", "framing": "raw",
                 "state": "connected", "peer": "192.168.1.20:9999", "last_error": null},
   "firmware": {"type": "znp", "version": "20240710", "chip": null, "baud": 115200, "source": "probe", "at": null},
   "counters": {"frames_in": 0, "frames_out": 0, "bytes_in": 0, "bytes_out": 0, "drops": 0, "resets": 0, "rx_errors": 0,
               "uart_errors": 0},
   "channel_state": "ready", "channel_reason": null, "mode_state": "connected", "mode_reason": null, "open": true,
   "usb_owner": "mux"},
  {"id": "uart-1", "kind": "uart", "label": "ESP32-H2 RCP", "mode": "off", "stored_mode": "off",
   "state": "idle", "error": null, "line": {"baud": 460800, "flow_control": false}, "usb": null,
   "uart": {"port": 2, "pins": {"tx": 23, "rx": 21, "rts": null, "cts": null, "reset": 20}, "locked": false},
   "caps": {"firmware_update": false, "hw_reset": true, "flow_control": false},
   "rcp_proxy": {"direction": "listen", "adapter": "tcp", "port": 6638, "host": "", "framing": "hdlc",
                 "state": null, "peer": null, "last_error": null},
   "firmware": {"type": "spinel", "version": "1.4.0", "chip": null, "baud": 460800, "source": "probe", "at": null},
   "counters": {"frames_in": 0, "frames_out": 0, "bytes_in": 0, "bytes_out": 0, "drops": 0, "resets": 0, "rx_errors": 0,
               "uart_errors": 0},
   "channel_state": "ready", "channel_reason": null, "mode_state": null, "mode_reason": null, "open": true,
   "usb_owner": null}
 ],
 "modes": [
  {"mode": "otbr", "channel": "builtin-c6", "state": "running", "reason": null, "reboot_on_change": false},
  {"mode": "rcp-proxy", "channel": "usb-10c4-ea60-abc123", "state": "connected", "reason": null,
   "reboot_on_change": false}
 ]}
```

- `usbip` is `true` while the [USB/IP server](usbip.md) is on: the USB channels are then `unavailable` with
  `channel_reason` "USB is exported over USB/IP".
- `uart_max` is how many wired radios the board takes (2); `uart` is `null` on every channel but a wired radio, where it
  holds `port` (the P4's UART number: 2 for `uart-1`, 3 for `uart-2`) and `pins` (`tx`, `rx`, `rts`, `cts`, `reset` as
  P4 GPIO numbers, `null` for a role not wired). Channels are listed in this order: the built-in radio, the wired
  radios, the USB dongles. A wired radio's `caps` are `hw_reset` true with a reset pin, `flow_control` true with RTS and
  CTS, `firmware_update` false. On a wired radio `uart` also has `locked`: true when the board locked it at boot because
  it uses a pin of the [maintenance jumper](#maintenance-jumper-setting) (`false` on the other wired radios). A locked
  radio is in `fault` with the reason `pins.<role>: GPIO <n> is used by the maintenance jumper (on in settings)`, its
  UART is not opened and its stored mode is `off`. Wired radios count toward the 8 channels the board remembers.
- `usb_open_max` is how many USB dongles the board keeps open at once (1). Every supported dongle that is plugged in is
  listed; the others are in `standby`. Which one is open: a dongle stored in a mode other than `off` first, else the
  one already open, else the lowest in the list; unplugging the open one opens a standby one. At most one USB channel
  is stored in a mode other than `off`: setting a mode on one stores the others `off` in the same commit, also an
  unplugged one that holds `otbr` (the Radios page names it). Old stored data with several USB channels in a mode keeps
  the one seen most recently (`last_seen`); without a usable clock, the one in `otbr`, then `ziggurat`, then the
  lowest.
- `open` says whether the channel's device is open (the built-in radio: while it answers). `usb_owner` is who owns a
  USB channel's device: `mux`, or `usbip` on every USB channel while the [USB/IP server](usbip.md) holds the USB port
  (`null` on the built-in radio).
- `available_modes` are the modes the build offers (those with a registered instance: `off`, `otbr`, `rcp-proxy` and
  `ziggurat`).
- `mode` is what the channel does now: `unavailable` (reported only: not detected, unplugged, no driver), `off`,
  `otbr`, `ziggurat` or `rcp-proxy`. `stored_mode` is the mode it returns to, also while unavailable or when
  the firmware does not fit.
- `state` is `idle`, `starting`, `running`, `fault` (with `error`) or `busy` (the C6's maintenance: its boot steps,
  `error` "the radio's boot steps run", or a firmware push or ROM recovery, "a radio job holds the radio"). A failed start of
  OpenThread shows as `fault` on its channel, with the board's fault reason; on a USB dongle the board tries the start
  again on its own, 3 attempts in all 2 s apart (a dongle can miss the first spinel reset right after it enumerates),
  and a PUT of `otbr` starts the count again. `state` and `error` are derived from the
  four fields below, as before them.
- `channel_state` is the channel's own lifecycle: `absent` (an unplugged dongle), `reinit` (maintenance runs on it;
  `channel_reason` names it: `boot steps`, `detecting firmware`, `firmware push`, `ROM recovery`), `ready`, `fault`
  (`channel_reason` says why), or `standby`: a supported dongle that is plugged in but not open, because other dongles
  take every open slot (`channel_reason` "`<open id>` is open"); it shows `mode` `off`, `state` `idle` and its
  `stored_mode`. `mode_state` and `mode_reason` are the state of the mode bound to the channel in that
  mode's own words (Thread: `no_radio`, `starting`, `running`, `sniffer`, `releasing`, `fault`; Zigbee: `idle`,
  `starting`, `running`, `no_radio`, `incompatible`; the proxy: `off`, `listening`, `connecting`, `backoff`,
  `connected`, `no_radio`), `null` for a channel in `off` or before its mode reported one. At the end of a maintenance
  the orchestrator shows the bound mode as `starting`, whatever the mode, until it reports again. A reason is `null`
  when there is none.
- `modes` lists the mode instances: Thread and Zigbee once each, the proxy once per channel in `rcp-proxy`. `channel`
  is the channel stored in that mode (`null` for none: Thread is `no_radio` "no channel in otbr", Zigbee `idle`);
  `state` and `reason` are that channel's `mode_state` and `mode_reason`; `reboot_on_change` says whether entering or
  leaving the mode reboots the board.
- `usb` is `null` for the C6 and for a wired radio. `rcp_proxy` carries the stored settings (`null` for a USB device
  without a driver, on which no mode runs); its `state` (`listening`, `connecting`, `backoff`, `connected`) and `peer`
  are set only while the channel runs `rcp-proxy`. `last_error` says why the proxy's last try to listen or connect
  failed (`"tcp port 6638: Address already in use"`, `"host.local does not resolve"`, `"connect timed out"`) and is
  `null` once a try worked; while the proxy is in `backoff` it is also the channel's `error`.
- `firmware` is `null` before a detection; `type` is `spinel`, `ziggurat`, `znp`, `ezsp` or `unknown`; `source` is
  `probe` or `passive`; `version`, `chip`, `baud` and `at` are `null` when unknown.
- `counters` count since boot: `drops` are frames (raw: chunks) lost to a full pool or queue, `resets` the radio's
  resets, `rx_errors` HDLC frames with a bad CRC or too long, `uart_errors` receive errors: those the USB bridge itself
  reported (a CH34x status packet with an overrun, parity, framing or receive error bit, as the ch34x driver's defines read it, not confirmed against a datasheet; 0 on other bridges and the
  C6), and on a wired radio its UART's receive FIFO overflows: bytes lost because the board fell behind (a wrong speed does not count there; it shows as `rx_errors` or as no answer). A dongle that sends them, and a wired radio that overflows, is also logged, at most once per 10 s.

`PUT /device/channels/{id}` takes a body of at most 512 bytes with any of: `mode` (`off`, `otbr`, `ziggurat`,
`rcp-proxy`), `baud` (38400, 57600, 115200, 230400, 460800, 921600, 1000000, 2000000; refused on the C6), `flow_control`
(bool), and `rcp_proxy` with any of `direction` (`listen`, `connect`), `adapter` (`tcp`, `udp`), `port` (1-65535, not 80
or 179), `host` (up to 63 bytes, needed for `connect`), `framing` (`hdlc`, `raw`; UDP only) and `kick` (`true` drops the
current peer or releases the UDP lock; not stored). On a wired radio also `label` (1 to 47 bytes) and `pins` (see
below). Unknown keys are refused. Line and proxy settings are stored and applied at once, also for an unplugged radio.

| Reply | Meaning |
| --- | --- |
| 200 + the channel | applied; with `"reboot": true` when the mode's consumer reboots the board on a change. A mode on a `standby` dongle switches to it: the open dongle is closed and stored `off` in the same commit; `rcp-proxy` switches at once, `otbr` and `ziggurat` answer `"reboot": true` (the board reboots into the switch), `off` only stores. A switch that closes a dongle stored in `otbr` or `ziggurat` also answers `"reboot": true`, also for `rcp-proxy`: Thread or Zigbee is never stopped live. `otbr` on the channel that runs Zigbee is such a reboot, not a 202 move: no probe; both radios are stored at once (this one `otbr`, the radio Thread ran on `off`), and Thread starts here after the reboot |
| 202 `{"moving": true, "moved_from": "<id>"}` | `otbr` on a channel while another has it: Thread moves after the target passed a probe; the target shows `starting` until it settles. The stored modes change once OpenThread stopped on the old radio, before it starts on the target; a start that fails leaves Thread on the target in `fault` (`RADIO_FAULT`, no rollback), and an abandoned start is `RADIO_FAULT` "an earlier OpenThread start was abandoned: reboot" without a reboot ([Radios](reference/internals.md#moving-thread)). The same for a start (`otbr` while no channel has it; `moved_from` null) and a stop (another mode on the channel that has `otbr`; `moved_from` is that channel: its sessions drain, OpenThread stops, then the new mode is stored) |
| 400 `bad_value` | wrong type or value; `detail` names the field (`mode`, `baud`, `rcp_proxy.port`, `rcp_proxy.host`, ...); `unavailable` cannot be set; a start, move or stop of Thread may not carry `label`, new `pins` (the same pins again are no change), `baud`, `flow_control` or `rcp_proxy` settings (send them in a request of their own; nothing is stored); `label` or `pins` on a channel that is not a wired radio; unknown keys inside `pins` (`detail` `pins.<key>`) |
| 404 `unknown_channel` | no such id |
| 409 `unavailable`, `incompatible`, `not_available` | the radio is not usable, its detected firmware does not fit the mode (`otbr` or `ziggurat` on a wired radio whose firmware was not detected is `incompatible` too), or no consumer is registered for the mode (`ziggurat`) |
| 409 `in_use` | `pins` on a wired radio whose stored mode is not `off` (`detail` "pins change only while the mode is off: set it off first") |
| 409 `pin_unavailable`, `pin_taken` | `pins` with a pin that is not usable on this board, or that the other wired radio uses; as for `POST` |
| 409 `undetected` | `otbr` on a `standby` dongle whose firmware was never detected (`detail` "detect it first: set rcp-proxy, then otbr"): set `rcp-proxy` first, which opens the dongle and detects its firmware, then `otbr` (a probed move) |
| 409 `mode_taken` | the mode is at its channel limit (one radio runs Thread, one runs Zigbee; both may run at once on different radios) |
| 409 `probe_failed` | the target of a move or start did not answer as a spinel RCP; nothing changed. A target that runs `rcp-proxy` is set off first and gets `rcp-proxy` back when `otbr` is refused; a target the mux could not lease (in use, already being moved, not open) is 409 `busy` with the reason |
| 409 `port_taken` | the channel would listen in `rcp-proxy` on the adapter and port another channel stored in `rcp-proxy` listens on (also an unplugged one); `detail` names the port and that channel; nothing changed |
| 409 `usbip_enabled` | a mode change on a USB channel while USB/IP is on (line and proxy settings are still accepted) |
| 409 `busy` | an update, a firmware push, a recovery or another move runs, a mode is changed during a move, or the board is stopping or starting OpenThread on its radio (after an unplug, a plug-in) |
| 500 `failed` | the mux is not started, storage failed or a probe took too long |
| 503 `mux_busy` | the radio mux took the change but did not answer within 5 s; a mode, speed or proxy change may still be applied, a start, move or stop will not (read the channel again) |

#### Wired radios

`POST /device/channels` adds a [wired radio](wired-radios.md). The body is at most 512 bytes:

```
{"kind": "uart", "label": "ESP32-H2 RCP", "pins": {"tx": 23, "rx": 21, "reset": 20}, "baud": 460800, "flow_control": false}
```

`kind` (`uart`) and `label` (1 to 47 bytes) are required, `pins` takes `tx` and `rx` (required), `rts` and `cts` (both
or neither) and `reset` (optional, active low, open-drain), each a P4 GPIO number 0 to 54 or `null`. `baud` (default
460800) and `flow_control` are optional; `flow_control` needs `rts` and `cts`. Unknown keys at the top level are
ignored; an unknown key inside `pins` is refused. The answer is 201 with the new channel (`uart-1` or `uart-2`, the
lowest free id, mode `off`), whose firmware the board then checks.

| Reply | Meaning |
| --- | --- |
| 201 + the channel | added |
| 400 `bad_value` | `detail` names the field: `body`, `kind`, `label`, `pins`, `pins.tx`, `pins.rx`, `pins.rts`, `pins.cts`, `pins.reset`, `pins.<unknown key>`, `baud`, `flow_control`; or the reason: `tx` or `rx` missing, RTS without CTS (or the reverse), one GPIO in two roles, `flow_control` without RTS and CTS |
| 409 `pin_unavailable` | a pin is not usable on this board's header; `detail` says which and why ("Ethernet", "built-in radio", "console", "maintenance jumper", "boot strap", "USB", "1.8 V", "on-board part", or not on the header). On a board whose header is not mapped yet: every pin |
| 409 `pin_taken` | a pin is used by the other wired radio |
| 409 `no_free_port` | both wired radios exist: delete one first |
| 409 `no_free_channel` | all 8 channels are used, and none is an unplugged USB radio in mode `off` that the board could forget to make room (it forgets the one seen longest ago): forget an unplugged USB radio first |
| 413 `payload_too_large` | the body is over 512 bytes |
| 500 `failed` | the add failed |
| 503 `not_started`, `mux_busy` | the radio mux is not running, or did not answer in time (the radio may still be added: read the channels) |

`PUT /device/channels/{id}` on a wired radio also takes `label` and `pins`. `pins` replaces the wiring (a role left out
is unwired) and is allowed only while the stored mode is `off` (409 `in_use` otherwise; 409 `busy` while Thread is
moved onto the radio). The same pins as before are no change. After a rewire the board checks the radio's firmware
again; after a wiring fix with the same pins it does so at its next boot. `DELETE` works only while the stored mode is
`off`: a wired radio whose mode is not `off`, or onto which Thread is being moved, is 409 `in_use`.

`GET /device/pins` lists the header of the board the firmware is built for:

```
{"board": "ESP32-P4-WIFI6-POE-ETH", "mapped": true,
 "pins": [
  {"gpio": 7, "header": "3", "usable": false, "reason": "on-board part", "used_by": null},
  {"gpio": 23, "header": "7", "usable": true, "reason": null, "used_by": "uart-1"},
  ...
 ]}
```

`header` is the pin's label in the board's pinout (`3`, or `P1-12` on the NANO boards), `usable` whether the table allows
it for a wired radio, `reason` why not (`null` when usable; "maintenance jumper" on GPIO 4, 5 and 22 while the jumper is on now or will be after the restart, and usable when it is off both now and after the restart), and `used_by` the id of the wired radio that has it in any
role (`null` when free). A board whose header is not mapped yet answers `"mapped": false` and no pins. The tables are
in [Wired radios](wired-radios.md#header-pins-per-board).

A move can fail in two ways after the 202. When open Thread sessions do not end within 45 s, nothing is committed:
Thread keeps running on the old channel, `otbr_channel` still names it, and the target shows `"state": "fault"` with
`error` `drain_timeout` (send the move again). When the target does not start, the move is already committed: Thread
stays on the target in `fault` (`RADIO_FAULT`, the reason in `fault_reason` and the target's `error`); there is no
switch back, a PUT of `otbr` on the target retries and one on another channel moves it. After an abandoned start
(`fault_reason` "an earlier OpenThread start was abandoned: reboot") no retry or move starts OpenThread again until
the board reboots. A refused stop leaves the
channel `running` in `otbr` with `error` `drain_timeout`. Poll
`GET /device/channels` after a 202. While OpenThread starts on its channel, that channel shows `starting`.

### Maintenance jumper setting

`PUT /device/radio/jumper` with `{"enabled": true|false}` stores whether the board listens on the maintenance jumper's
pins (GPIO 4, 5 and 22). It is on by default, also after an update from an older release, and applies at the next
restart: `restart_required` is true while the stored value differs from the one running since boot. `disables` lists,
only when turning it on, the wired radios the next restart will switch off (those that use GPIO 4, 5 or 22 and are not locked yet; they are locked at the restart; see
[Wired radios](wired-radios.md#the-maintenance-jumpers-pins)). With the jumper off the board treats it as absent: no
detection, no radio log, no ROM recovery, no automatic recovery, and `POST /device/radio/recover` and
`GET /device/radio/log` answer 412 `no_jumper`. Remove the jumper wires before turning it off
([Maintenance jumper](maintenance-jumper.md#the-setting)). The web UI has the switch on the
Radios page, in the built-in radio's Configure dialog.

While the jumper is on now or will be after the restart, a new wired radio or a rewire onto GPIO 4, 5 or 22 is refused
(409 `pin_unavailable`, `pins.<role>: GPIO <n> is used by the maintenance jumper (on in settings)`). On a locked wired
radio a mode other than `off` is refused the same way; `label`, `off` and `DELETE` work, and `pins` clear of 4, 5 and 22
unlock it (its mode stays `off` after a rewire alone; a rewire with a `mode` in the same PUT applies that mode,
except `otbr`: that starts or moves Thread, which takes no new pins in the same PUT (400 `bad_value`), so rewire
first, then set `otbr` in a second PUT).

### Networks and roles

The board carries one or two networks on its Ethernet port; each carries roles (see
[Networking](networking.md#networks-and-roles)).
`PUT /device/network` takes, and `GET /device/network` returns in `active` and `trial`:

```
{"vlans": [
   {"vlan": 0, "ipv4": {"dhcp": true}, "ipv6": {"mode": "static", "addr": "fd12:3456:789a::5"},
    "roles": ["admin", "thread-mgmt", "rcp-proxy", "usb-ip", "zigbee"]},
   {"vlan": 20, "ipv4": {"dhcp": false, "addr": "192.168.20.5", "mask": "255.255.255.0", "gw": "192.168.20.1"},
    "ipv6": {"mode": "slaac"}, "roles": ["thread-backbone"]}],
 "trel": true}
```

- `vlan` is `0` for untagged or 1 to 4094. `ipv4` is `{"dhcp": true}` or a static `addr` and `mask`, with optional
  `gw` and `dns`. `roles` lists the role names `admin`, `thread-mgmt`, `thread-backbone`, `rcp-proxy`, `usb-ip` and
  `zigbee`. An unknown key in an entry is refused.
- `ipv6` is the network's IPv6 mode: `{"mode": "slaac"}`, `{"mode": "off"}` or `{"mode": "static", "addr": "<address>"}`
  ([what they do](networking.md#ipv6-on-a-network)). It is optional in a PUT, and **a network without it is set to
  `slaac`**: a PUT is the whole config, so send `ipv6` back to keep `static` or `off`. `GET` always has it.
  - The network with `thread-backbone` must be `slaac`, so a config with one network is always `slaac`.
  - `addr` is required with `static` and refused with `slaac` and `off`. It is a global (`2000::/3`) or unique-local
    (`fc00::/7`) address whose last 64 bits are not all zero. No zone (`%`), prefix length, brackets, dotted IPv4
    tail or spaces; the prefix length is always 64. `GET` prints it in the RFC 5952 form (lower case, the longest run
    of zero groups as `::`).
  - No other keys. The PUT accepts an address whose /64 is used on another network. The board checks that only when the
    link comes up, against the addresses it has at that moment, and does not see the prefix advertised on the
    backbone network then (see [Networking](networking.md#ipv6-on-a-network)).
- `trel` is optional; without it the running value is kept.
- Rules: one or two entries; exactly one entry has `thread-backbone`; at least one has `admin`; every entry has a
  role; with one entry it has all six roles; VLAN IDs differ and at most one is untagged; the static address rules
  apply to each entry, and two static IPv4 addresses must not share a subnet.
- Today's shape is still accepted as input: `{"mode":"single","single":{...},"trel":...}` is one network with all
  six roles, and `{"mode":"split","mgmt":{...},"thread_bb":{...},"trel":...}` is `mgmt` with `admin`, `rcp-proxy`,
  `usb-ip` and `zigbee`, and `thread_bb` with `thread-mgmt`, `thread-backbone` and `rcp-proxy`. A body with both
  `mode` and `vlans`, or with neither, is refused. An `ipv6` key in `single`, `mgmt` or `thread_bb`, or at the top
  level of a body of either shape, is refused (`detail` `ipv6`): today's shape cannot set it, and its networks are
  `slaac`. Output is always the new shape: `active` and `trial` of `GET /device/network` changed from `{"mode": ...,
  ...}` to `{"vlans": [...], "trel": ...}`; this is the one change that breaks a script reading them.
- The stored config keeps today's shape when today's shape can say it (one network, or two networks with exactly the
  split roles above, and every `ipv6` at `slaac`); any other config is stored in the new shape. v0.8.0 and older do not
  read the new shape: after a downgrade the board starts with its defaults (one untagged network, DHCP, IPv6 on),
  which can leave a board on a tagged-only switch port unreachable. `net reset` sets the same defaults: give the
  board a port with an untagged network, then apply the config again.
- `dns_servers` in `GET /device/network` is what the board's own resolver uses: an array of 3 entries, each an address text
  or `null`, asked in this order. Entries 0 and 1 are the IPv4 servers (from the DHCP lease or the static settings).
  Entry 2 is the server from the router advertisements on the network with `thread-backbone`; advertisements on any
  other network are ignored, and only the first server of an advertisement is kept. Lookups forwarded for Thread
  devices leave entry 2 out while entry 0 or 1 is set.
- `interfaces[].ipv6` lists the addresses the network really has, uncompressed. A `static` address that the board does
  not use (another device has it, or another interface of the board already had an address in its /64 when the link
  came up) is missing there; `off` gives an empty list.
- `interfaces[].name` is `eth` with one network. With two, `thread_bb` is the network with the Thread backbone and
  `mgmt` the other. `roles` lists the roles of the network.
- A `400 invalid_config` has `detail` naming the field: `vlans`, `vlans[<i>]` (not an object, or an unknown key),
  `vlans[<i>].vlan`, `vlans[<i>].roles`, `vlans[<i>].ipv4`, `vlans[<i>].ipv4.addr`, `.mask`, `.gw` or `.dns`,
  `vlans[<i>].ipv6` (not an object, also `null`; no `mode`; an unknown key), `vlans[<i>].ipv6.mode` (not one of the
  three, or `static` / `off` on the Thread backbone's network), `vlans[<i>].ipv6.addr` (missing with `static`, present
  with `slaac` or `off`, not a text, not an address or not a usable one),
  `trel` (not a boolean) or `json` (not valid JSON). A broken count or backbone or Admin rule names `vlans`; equal VLAN
  IDs or two untagged networks name `vlans[1].vlan`; two static IPv4 addresses in one subnet name
  `vlans[1].ipv4.addr`. A body in today's shape reports today's names (`mode`, `single`, `mgmt`, `thread_bb`, `vlan`,
  `ipv4`, `ipv4.addr`, and so on).
- Roles and services: Admin serves the web UI, `/device/*`, `/metrics`, the console and log WebSockets, the Thread REST
  reads and the trial confirm; Thread management serves the Thread REST reads and writes; the Thread backbone carries
  routing, TREL, the border router's IPv6 and the SRP proxy; the RCP proxy, USB/IP and Zigbee roles serve those
  services. mDNS runs on a network with the Thread backbone or Thread management, and these two roles decide what the
  board announces there (see [mDNS on each network](networking.md#mdns-on-each-network)). An HTTP request to a Thread mesh
  address gets the roles of the Thread backbone network (except that it cannot confirm a trial); the RCP proxy and
  USB/IP refuse connections from the mesh.

### USB/IP

The board can export the device on its USB-A port with USB/IP (TCP 3240); see [USB/IP server](usbip.md).
`GET /device/usbip` answers:

```
{"enabled": true, "active": true, "pending_reboot": false,
 "state": "attached", "reason": null,
 "port": 3240, "interface": "mgmt",
 "device": {"busid": "1-1", "vid": "10c4", "pid": "ea60", "bcd_device": "0100", "class": "00",
            "speed": "full", "manufacturer": "Silicon Labs", "product": "CP2102N USB to UART Bridge Controller",
            "serial": "abc123", "interfaces": 1, "endpoints": 2},
 "client": {"addr": "192.168.10.20:51322", "since": 1762790000},
 "counters": {"sessions": 3, "refused": 1, "submits": 12000, "completed": 11950, "errors": 2, "unlinks": 48,
              "bytes_in": 1048576, "bytes_out": 65536, "sessions_ended_overload": 0},
 "memory": {"inflight_bytes": 4096, "inflight_peak": 16384, "waiting_bytes": 0, "waiting_peak": 2048},
 "last_error": null}
```

- `enabled` is the stored value, `active` whether USB/IP owns the port this boot, `pending_reboot` when they differ
  (except after a failed start, below).
- `state` is `off`, `blocked`, `no_device`, `unsupported`, `exportable` or `attached`; `reason` explains `blocked` and
  `unsupported` and is `null` otherwise. When USB/IP is on but failed to start at boot, `state` is `off`, `reason` and
  `last_error` are `"USB/IP failed to start: <error>"` and `pending_reboot` is `false` (`true` once it is turned off).
- `interface` is the network the server listens on: `single` (one network), `mgmt` or `thread_bb` (the one network of
  two with the USB/IP role), `both` (both have it) or `none` (neither). `device` is `null` without a device, `client`
  without a session (`since` in
  epoch seconds, 0 when the clock is not set). `speed` is `low`, `full`, `high` or `unknown`.
- `counters` and `memory` (bytes) count since boot.

`PUT /device/usbip {"enabled": true|false}` answers `{"reboot": true}` when the board reboots, and `{"reboot": false}`
when the value is the stored one already. `PUT /device/usbip {"kick": true}` drops the current client and answers `{}`
(also without a session; not stored).

| Reply | Meaning |
| --- | --- |
| 200 | applied |
| 400 `bad_value` | the body is not one of the two forms |
| 400 `length_required`, `invalid_request` | no `Content-Length`, or the body could not be read |
| 409 `usb_channel_in_use` | switching on while a USB channel's stored mode is `otbr` or `ziggurat`; `detail` is "`<id>` runs `<mode>`: move it or switch it off first" |
| 409 `busy` | "an update or firmware push is running or waits for its reboot" |
| 413 `payload_too_large` | the body is over 128 bytes |
| 500 `storage_failed` | the setting could not be written to flash; nothing changed |

### USB port speed

With `full` the P4's USB controller never negotiates High-Speed, so a hub (the CH334F on the DEV-KITs' hub jumper
setting) runs at Full-Speed and the Full-Speed radio dongles behind it work; at `high` the USB host drops every
Full-Speed device behind a hub (no transaction translator). `GET /device/usb` answers:

```
{"speed": "full", "default": "full", "active": "high", "hub": true}
```

- `speed` is the stored value (the board default when none is stored), `default` the board default (`full` on the
  DEV-KITs, `high` elsewhere), `active` what the running USB host uses.
- `hub` is `true` while the USB host lists a hub (a device whose device class is 0x09), at either speed and with or
  without devices behind it; the port watcher reads the list once a second. Hubs are not radios: they are not listed
  as channels.
- `PUT /device/usb {"speed": "full"|"high"}` answers `{"restart_required": true}` when the stored value differs from
  `active`: it applies after the next restart (the API does not restart the board; use `POST /device/reboot`).
  Anything else is 400 `invalid_request` and nothing is stored.

### Zigbee coordinator (experimental)

A radio in `ziggurat` mode serves ZHA over a WebSocket at `ws://<board>/zigbee` (binary protocol of zigpy-ziggurat, one
client, a second one takes over; 403 on a network without the Zigbee role; with the login on it needs a `zigbee` or
`admin` token); see
[Zigbee coordinator](zigbee.md). `GET /device/zigbee` answers:

```
{"channel": "builtin-c6", "firmware": "spinel 1.2 efr32", "state": "running", "reason": "",
 "client": {"address": "192.168.1.20:51234", "since": 1790000000}, "last_client": null,
 "radio": {"channel": 15, "pan_id": 6754, "short_address": 0, "extended_address": "00124b00abcdef01", "tx_power_dbm": 8},
 "counters": {"rx": 10, "rx_dropped": 1, "tx": 9, "tx_no_ack": 2, "tx_cca": 3, "tx_failed": 4, "energy_scans": 5,
              "rcp_resets": 6, "frames_in": 7, "frames_out": 8},
 "heap": {"current": 1000, "peak": 2000}, "started": 1789999000}
```

`state` is `idle`, `starting`, `running`, `no_radio` or `incompatible`; `reason` says why when it is not `running`.
`client` (`{"address", "since"}`) and `last_client` (`{"address", "left"}`) are `null` when absent, `radio` while the
stack has no network settings, and times are epoch seconds (0 when the board's clock is not set). `counters.tx` counts
transmits the radio accepted; `tx_failed` also counts those refused before reaching it. `rx_dropped` is the radio
channel's counter: frames received from the radio that the board dropped because its frame pool or event queue was full.
`heap` is the memory the stack holds, in bytes. The radio's mode is set with `PUT /device/channels/<id>`.

## Thread REST API

Upstream esp-thread-br, ot-br-posix 0.6.0 compatible: `/node`, `/node/state`, `/node/dataset/active|pending`,
`/node/ba-id`, `/node/ext-address`, `/node/ext-panid`, `/node/network-name`, `/node/rloc`, `/node/rloc16`,
`/node/leader-data`, `/node/num-of-router`, `/node/coprocessor/version`, `/node/ba-epskc/*`, `/node/commissioner/*`,
`/api/actions`, `/api/devices`, `/api/diagnostics`, `/api/node`, `/.well-known/thread/br-rest`. In `SNIFFER` these
answer 503 (reads) or 409 (changes); in `STARTING`, `RADIO_FAULT` and `NO_RADIO` they answer 503.
`/.well-known/thread/br-rest` answers in every mode. `DELETE /node/dataset/...` is not supported.
`PUT /node/dataset/active` is accepted while Thread runs (ot-br-posix answers 409): the board stops Thread, stores the
dataset and starts Thread on it (the old network's pending dataset is deleted); the dataset it already has is accepted
without a restart. A partial dataset (e.g. only `channel`) still answers 409 while Thread runs: use
`/node/dataset/pending` to change a running network. The mode, fault reason and version information are in
`/device/status`, which works in every mode. Home Assistant's OpenThread Border Router integration connects to
`http://<board>`, with the login on to `http://ha:<token>@<board>` with a `thread` token: `tools/otbr_compat.py` checks
the `python-otbr-api` calls it makes against the board (`delete_active_dataset`, its fallback for a router without
factory reset, is not used here: the board supports `DELETE /node`); see [Home Assistant](home-assistant.md).

### Commissioner (Thread REST)

The web UI's **Mesh tools** page commissions a device with these:

- `GET /node/commissioner/state` answers the JSON string `"disabled"`, `"petitioning"` or `"active"`.
- `PUT /node/commissioner/state` takes the JSON string `"enable"` or `"disable"`: 200, 400 for another body, 409 when
  OpenThread refuses the change in its current state. Starting takes a moment: the state goes through `petitioning`.
- `GET /node/commissioner/joiner` lists the waiting joiners as `[{"pskd", "timeout", "joinerId": "*" | "eui": "<16 hex>" |
  "discerner": "0x<hex>/<bits>"}]`.
- `POST /node/commissioner/joiner` adds one: `{"pskd": "<6 to 32 characters>", "timeout": <seconds, default 60>}` and at
  most one of `"joinerId": "*"` (any device), `"eui"` or `"discerner"`. 200, 400 for a bad body, 409 unless the
  commissioner is `active`, 507 when the joiner table is full.
- `DELETE /node/commissioner/joiner` removes one. The body is a JSON string: `"*"`, the EUI-64 (`"<16 hex>"`) or the
  discerner (`"0x<hex>/<bits>"`). 200, 400 for a bad body, 409 unless the commissioner is `active`.

## Thread web GUI endpoints the web UI uses

Upstream esp-thread-br's web GUI calls, kept for the **Thread network** and **Mesh tools** pages. They follow the mode
rules of the Thread REST API: the changes and `GET /available_network` answer 409 during a capture and 503 while Thread
does not run; the other reads answer 503 when OpenThread is not up. They are part of the web UI, so all of them, reads
too, need a network with the Admin role (403 on any other). Every body is JSON and must stay under 1024 bytes.

They answer **HTTP 200 for success and for failure** with `{"error": <number>, "result": <any>, "message": "<text>"}`:
`error` is 0 on success, otherwise an OpenThread error number, and `message` says what failed. A mode refusal has the
same envelope with status 409 or 503 and the reason in `message` (`sniffer active`, `no radio in OTBR mode`,
`radio not available`). When a call fails before the board can build the envelope (a scan that does not end, a ping to
an address it cannot parse, a ping while another one runs), the board closes the connection without an answer.

| Call | Body | `result` |
| --- | --- | --- |
| `GET /get_properties` | | an object of strings, among them `Network:Name`, `Thread:Role`, `RCP:Channel`, `RCP:TxPower`, `Network:PANID`, `Network:XPANID`, `Network:PartitionID`, `OpenThread:Version`, `RCP:EUI64`, `Network:BorderAgentID`, `IPv6:RoutingLocalAddress`, and `OpenThread:PSKc`, which is a secret |
| `GET /ipaddr` | | `[{"address", "prefixLength", "origin", "preferred", "meshLocal", "rloc"}]`; `origin` is `thread`, `slaac`, `dhcpv6`, `manual` or `unknown` |
| `POST /add_ipaddr` | `{"address"}` | `{"status": "ok"}`, or `{"status": "error", "message": "<OpenThread's reason>"}` with `error` 1. The address gets prefix length 64 |
| `POST /delete_ipaddr` | `{"address"}` | as `/add_ipaddr` |
| `POST /add_prefix` | `{"prefix", "defaultRoute": <bool>}` | `"successful"` or `"failed"`. `/64` is added to a prefix without a length; the prefix becomes on-mesh, SLAAC, preferred and stable. `defaultRoute` must be present |
| `POST /delete_prefix` | `{"prefix"}` | `"successful"` or `"failed"` |
| `GET /available_network` | | the scan, which the board waits for up to 30 s: `[{"id", "nn", "ch", "pi", "ep", "ri", "ha", "li"}]` (index, network name, channel, PAN ID, extended PAN ID, RSSI, extended address, LQI) |
| `POST /join_network` | `{"index", "credentialType": "networkKeyType", "networkKey": "<32 hex>", "pskd": ""}` | `"successful"` once the join is started; the board then attaches by itself. `index` is the `id` of the board's latest scan; it must be present for every `credentialType`, though a join by `pskdType` does not use it. Only the credential of the `credentialType` is read: `networkKey` for `networkKeyType`, `pskd` for `pskdType` (the board then joins as a Joiner); any other type is refused |
| `POST /form_network` | `{"networkName", "networkKey": "<32 hex>", "panId": "0x....", "channel": <11 to 26>, "extPanId": "<16 hex>", "passphrase": "<6 to 255 characters>"}` | `"successful"` once the network is being formed. `passphrase` is optional: the network's PSKc is derived from it, which takes the board a moment; without it (or with `""`) the PSKc is random |
| `POST /ping` | `{"address", "count": <1 to 10, default 4>, "size": <bytes, default 32>}` | `{"replies": [{"from", "seq", "size", "rtt", "hlim"}], "statistics": {"sent", "received", "loss_percent", "rtt_min", "rtt_avg", "rtt_max"}}`; the `rtt_*` only with replies. The board holds the request until the ping ends, up to `count` + 4 seconds. One ping at a time for the whole board |

The board also still serves upstream's `GET /topology`, `GET /node_information`, `POST /commission`, `GET /diagnostics`
and `GET /.well-known/thread/esp-br-rest`. The web UI does not use them; use `/device/topology` and the Thread REST API
instead. They need the same scope and role as the calls above.

Whether a join or a form worked shows in `GET /node/state` (and in `thread` of `/device/status`): the role becomes
`child`, `router` or `leader`.

## Web UI and guides

The web UI is served under `/ui/`: a path there that is no file answers the UI's `index.html`, so every page address
works on reload. A missing file under `/ui/a/`, or one with a dot in its name, answers 404. `/` and the page addresses
of earlier releases answer 302 to their page under `/ui/`; any other unknown path outside `/ui/` answers 404 (401 with
the login on and no credential). The web pages are described in the [Web UI tour](web-ui.md). Creating a network, adding
border routers and choosing the leader are in [Your Thread network](thread-network.md).
