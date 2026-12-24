# Login and API tokens

The board has an optional login (authentication) for its web UI and its HTTP API. **It is off by default.** While it is
off, anyone on your network can change, update or restart the board, and can read the Thread network key. With it on, a
browser needs the admin password, and Home Assistant, Prometheus and scripts need an **API token**.

Everything is on **System › Security**. The page says **Open to your network** or **Login on** next to its title.

<img src="images/security.png" width="640" alt="System › Security page with the login on: the Login on chip, one browser logged in, Change password and Turn off login; three of 8 API tokens, Home Assistant with Thread access, Prometheus with Read only and a backup script with Full control, each with its creation date, last use and Delete">

## What it protects

With the login on, these need a password or a token: everything the web UI shows and does, the board's API
(`/device/`), the Thread REST API that Home Assistant uses, the Zigbee connection for ZHA, and the
[metrics](metrics.md).

These stay open:

- **The [RCP proxy](radios.md#rcp-proxy)** has no login. It is off by default. It listens on port 6638 unless you chose
  another, with TCP or UDP, or the board itself connects out to a host you set. A firewall rule for TCP port 6638 alone
  does not cover all of that.
- **The [USB/IP server](usbip.md)** (TCP port 3240) has no login. It is off by default.
- **The console on the USB port.** Whoever can plug a cable into the board can turn the login off.
- The files of the web UI itself. They are the same on every board and hold nothing of yours.

The login does not replace a network you trust. Read [Limits](#limits) before you rely on it.

## Turn it on

Home Assistant loses the board the moment the login is on, unless it has a token by then. So on a board that is in use,
do it in this order:

1. **Pair Home Assistant** and, if a radio runs Zigbee, **ZHA**: see [below](#pair-home-assistant). Tokens can be
   created while the login is off.
2. **Create tokens** for [monitoring](metrics.md#scrape-config) and scripts, and put them in place.
3. **Check the list under API tokens.** Tokens that exist already keep working after you turn the login on, and while
   the board was open, anyone on your network could have created one. Delete those you do not know.
4. Under **Login**, enter the new admin password twice, 8 to 64 characters, and press **Turn on login**. This browser
   is logged in at once.

Connections that were open without a token, such as a live log or an unpaired ZHA, are closed. A paired ZHA stays
connected.

## API tokens

**New token** asks what the token is for. That decides what it may do:

| What is it for? | Access in the list | Scope in the API | What it opens |
| --- | --- | --- | --- |
| Home Assistant, Thread | Thread | `thread` | the Thread REST API, reading and changing. The network key is part of it |
| Home Assistant, Zigbee (ZHA) | Zigbee | `zigbee` | the Zigbee connection for ZHA |
| Monitoring | Read only | `read` | the metrics, and reading the board's status and settings. Not the network key |
| Script with full control | Full control | `admin` | everything the admin password opens |

- The token is shown **once**. Copy it before you press **Done**; if it is lost, delete it and create a new one.
- The board keeps at most 8 tokens. Give each program its own, so that you can delete one without touching the others.
- The list shows when a token was last used. The board forgets that when it restarts.
- **Delete** works at once and also closes connections that use the token.

Which token each address of the API needs: [HTTP API](api.md#login-and-api-tokens).

### Use a token

Send it in a header with each request:

```
curl -H 'Authorization: Bearer <token>' http://<board>/device/status
```

Programs that only know a user name and a password can send the token as the password, with any user name:
`curl -u me:<token> http://<board>/device/status`. The same works inside an address, `http://me:<token>@<board>`, which
is how Home Assistant does it.

The admin password works as the password too, and opens everything. Use a token in scripts: you can delete it, and
passwords are [limited](#limits).

For Prometheus, use a Monitoring token:

```yaml
scrape_configs:
  - job_name: thread-border-router
    authorization:
      credentials: <token>
    static_configs:
      - targets: ["192.168.1.117"]
```

A token belongs to one board, so each board with a login needs a job of its own.

??? note "From a checkout"
    `make ota`, `make radio` and `make recover` need a token with full control, `make status` also takes a Monitoring
    token. Put it in the environment variable `TOKEN`, for example with `read -rs TOKEN && export TOKEN` in bash or zsh,
    then run `make status BOARD=<board>`. `make status BOARD=<board> TOKEN=<token>` works too, but then the token is in
    your shell's history, and other users of the computer can see it in the process list while `make` runs.

## Pair Home Assistant

The steps below follow the source code of Home Assistant 2026.12.3. They have not been tried in a running Home
Assistant.

### Thread

1. On **Thread › Network** press **Connect Home Assistant**, then **Create token**.
2. Copy the **URL**. It looks like `http://ha:<token>@<board>`.
3. In Home Assistant open **Settings > Devices & services**:
    - **The board is not added yet:** **Add integration**, then **OpenThread Border Router**, and paste the URL.
    - **The board is added already:** choose **Reconfigure** in the menu of its entry and paste the URL. Before Home
      Assistant 2026.11 there is no Reconfigure: delete the entry and add it again with the new URL. The board keeps its
      Thread network.

### Zigbee (ZHA)

**Do not add ZHA a second time** to give it the token: that resets the board's Zigbee settings. The steps for a new and
for an existing ZHA are in [Zigbee coordinator](zigbee.md#connecting-home-assistant).

### Where Home Assistant keeps the token

The token is part of the address, so it can show up where Home Assistant writes the address: in its debug log, and in a
diagnostics download of ZHA. Take it out before you share such a file. If one got out, delete the token and pair again.

## Logging in

When a login ends by itself, the page shows the login on top of itself, and changes you had not saved are still there
afterwards.

**Log out** is at the top right. It loads the page anew, here and in the other tabs of this browser, so nothing the board
showed is left in them. Changes you had not saved are lost, and an upload that still runs in one of the tabs is cut off.
The nicknames you gave devices on the Topology page stay in the browser.

- A login ends after 12 hours without use, and after 7 days in any case. It survives a restart of the board, and the
  12 hours then start again.
- Up to 8 browsers can be logged in. A ninth logs out the one that logged in first.
- A login counts for one address of the board. If you open the board by another address or name, log in there too, for
  example to [keep new network settings](networking.md#confirm-or-revert).
- **Change password** logs out every browser, this one too. Tokens keep working.
- **Turn off login** opens the board to your network again. The password is forgotten and the tokens stay.

## Forgot the password

`auth reset` on the USB console turns the login off, so that you can set a new password.

!!! warning "The board is open from that moment"
    `auth reset` does not ask for a new password. Until you turn the login on again, anyone on your network can change
    the board, read the network key and create tokens. Have the new password ready.

1. Connect the board's USB-C port to a computer and open the serial port with a terminal program at 115200 baud
   (`make monitor` from a checkout).
2. Press Enter to get a prompt, type `auth reset` and press Enter. The board answers
   `auth off; password cleared; tokens kept`.
3. Open **System › Security** and check the tokens: delete any you do not know.
4. Set a new password with **Turn on login**.

The tokens are kept, so Home Assistant stays connected throughout. `auth show` on the same console says whether the
login is on and lists the tokens' names, not the tokens.

## Limits

- **No HTTPS.** The board speaks plain HTTP. Someone who can listen on your network can read the password when you
  log in, the login cookie and the tokens, and then use them.
- **No changes through a reverse proxy.** With the login on, the board accepts a change from a browser only when the page
  was opened by the board's own address, as plain `http://`. Behind a proxy that adds HTTPS or changes the host name you
  can log in and look at the pages, but each change is refused (403 `bad_origin`), **Log out** too, and the console and
  the live log do not connect. Open the board by its own address for that. Programs that send a token are not affected.
- **Guessing passwords locks others out too.** After 5 wrong passwords in a row, an address has to wait, 1 second at
  first and up to a minute. For a minute after any wrong password, the board also checks at most 10 passwords from all
  addresses together. While someone on your network keeps guessing, your own login can be refused for as long as that
  lasts. Browsers that are logged in, tokens and `auth reset` go on working.
- **Damaged settings keep the board locked.** If the stored password cannot be read, the login stays on and no password
  is right; `auth reset` helps. If the board cannot open its settings storage at all, tokens and `auth reset` do not
  work either. Then the storage has to be erased over USB, with everything stored in it: see "storage unavailable" in
  [Troubleshooting](troubleshooting.md#radio-faults).
- **A settings storage of a newer format is erased.** If the board starts and finds that a newer ESP-IDF wrote its
  settings storage in a format it cannot read, it erases it, and with it the password, the tokens and all other
  settings: the login is then off. That can only happen after a downgrade across such a change of the format; the
  releases so far all use the same one.
- **Older firmware has no login.** After a downgrade to a release before this feature, the board is open to your
  network, whatever you set. The password and the tokens stay stored, and count again once a firmware with the login
  runs. This follows from the code; it was not tried on a board.
- **While the login is off**, a web site that you open in your browser may reach the board too: it can send it commands,
  and with a trick called DNS rebinding also read its answers. With the login on, the board refuses such a site.
- Erasing the flash, for example with **Erase the flash first** in the [browser flasher](flash.md), deletes the password
  and all tokens: the login is then off.
