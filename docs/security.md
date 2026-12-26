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

    Whoever reaches one of these two controls the radio or USB device behind it completely. They can read the network
    keys that a Zigbee or Thread dongle stores, and replace its firmware.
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
4. Under **Login**, enter the new admin password twice and press **Turn on login**. It has 8 to 64 characters; a letter
   such as ä counts as 2, an emoji as 4 or more. This browser is logged in at once.

Connections that were open without a token, such as a live log or an unpaired ZHA, are closed. A paired ZHA stays
connected.

## API tokens

**New token** asks what the token is for. That decides what it may do:

| What is it for? | Access in the list | Scope in the API | What it opens |
| --- | --- | --- | --- |
| Home Assistant, Thread | Thread | `thread` | the Thread REST API, reading and changing. The network key is part of it, and so is resetting Thread: that erases the board's Thread network and restarts the board |
| Home Assistant, Zigbee (ZHA) | Zigbee | `zigbee` | the Zigbee connection for ZHA. That is full control of the Zigbee network: reading its keys, letting devices join, listening to its traffic, and restarting the board |
| Monitoring | Read only | `read` | the metrics, and reading the board's status and settings. Not the network key |
| Script with full control | Full control | `admin` | everything the admin password opens |

- The token is shown **once**. Copy it before you press **Done**; if it is lost, delete it and create a new one.
- The board keeps at most 8 tokens. Give each program its own, so that you can delete one without touching the others.
- The list shows when a token was last used. The board forgets that when it restarts, and shows "last use unknown" until
  its clock is set.
- **Delete** works at once and also closes connections that use the token.
- A restart that a Thread or Zigbee token asks for right after an update waits until the new firmware is confirmed,
  about a minute. Otherwise it would undo the update.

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

Adding a board to Home Assistant 2026.11.1 with a token was checked: both integrations connect, and connect again after
the board restarts. The names of menus and fields below are from the source code of 2026.12.3. Changing an entry that
exists was not tried.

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

**Log out** is at the top right. It loads the page anew, here and in the other tabs of this browser, so nothing the
board showed is left in them. Changes you had not saved are lost, and an upload that still runs in one of the tabs is
cut off. The nicknames you gave devices on the Topology page stay in the browser.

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

If the board answers `auth off until the next restart`, it could not change its settings storage: see "storage
unavailable" in [Troubleshooting](troubleshooting.md#radio-faults).

The tokens are kept, so Home Assistant stays connected throughout. `auth show` on the same console says whether the
login is on and lists the tokens' names, not the tokens.

## If a page says to open the board by its IP address

While the login is off, the board lets you turn it on, create and delete tokens, or install firmware (its own or the
radio's) from the web UI only when the address bar shows its IP address, a name without a dot, or a name that ends in
`.local`, `.lan`, `.home.arpa` or `.internal`. Any other name could belong to a web site that tries to take the board
over. Open `http://<IP address>/` for that step. Once the login is on, every name works. Scripts can use any name for
firmware, with the login off too.

Installing firmware from the web UI does not work through a reverse proxy that adds HTTPS or changes the host name, with
the login on or off. Open the board by its own address for it.

## Limits

- **No HTTPS.** The board speaks plain HTTP. Someone who can listen on your network can read the password when you
  log in, the login cookie and the tokens, and then use them.
- **No changes through a reverse proxy.** With the login on, the board accepts a change from a browser only when the
  page was opened by the board's own address, as plain `http://`. Behind a proxy that adds HTTPS or changes the host
  name you can log in and look at the pages, but each change is refused (403 `bad_origin`), **Log out** too, and the
  console and the live log do not connect. Open the board by its own address for that. Programs that send a token are
  not affected.
- **Guessing passwords locks others out too.** After 5 wrong passwords in a row, an address has to wait, 1 second at
  first and up to a minute. For a minute after any wrong password, the board also checks at most 10 passwords from all
  addresses together. While someone on your network keeps guessing, your own login can be refused for as long as that
  lasts. Browsers that are logged in, tokens and `auth reset` go on working.
- **Damaged settings mostly keep the board locked.** If the stored password cannot be read, the login stays on and no
  password is right; the login screen says so, and `auth reset` helps. A browser that is still logged in can also turn
  the login off and on again on the Security page, with a new password; do not log out before that. But damage to the
  settings storage itself, for example worn-out flash, can make the password look as if it had never been set. The login
  is then off after the next restart.
- **If the settings storage does not start, the board is locked, even if you never turned the login on.** The board
  cannot know whether there is a password, so it lets nobody in: no password and no token works. The login screen says
  why. `auth reset` on the USB console opens the board until its next restart: see "storage unavailable" in
  [Troubleshooting](troubleshooting.md#radio-faults).
- **A settings storage of a newer format is erased.** If the board starts and finds that a newer ESP-IDF wrote its
  settings storage in a format it cannot read, it erases it, and with it the password, the tokens and all other
  settings: the login is then off. That can only happen after a downgrade across such a change of the format; the
  releases so far all use the same one.
- **Older firmware has no login.** After a downgrade to a release before this feature, the board is open to your
  network, whatever you set. The password and the tokens stay stored, and count again once a firmware with the login
  runs.
- **While the login is off, anyone on your network can take the board over:** they can turn the login on with a password
  of their own, or create a token with full control that goes on working after you turn the login on. **Turn on login**
  therefore lists each token with its access. Someone who locked you out is removed with `auth reset`.
- **While the login is off, a web site that you open in your browser can control the board too.** Any site can send it
  some commands blindly, such as a restart. With a trick called DNS rebinding a site can do nearly everything the web UI
  does: read the Thread network key and the live log, change the network settings, erase the Thread network, control the
  Zigbee network. But a site cannot install firmware on the board or its built-in radio, turn the login on, or create or
  delete a token. A USB dongle is not protected like that: a site could hand it to the [RCP proxy](radios.md#rcp-proxy),
  which gives full control of it. With the login on, the board refuses such a site.
- **Another service at the same address or on the same site** as the board, such as another port of a reverse proxy,
  counts as the same site for a browser. While you are logged in, a page of it can start a packet capture or a check for
  updates. It cannot read the result or change a setting.
- **A web site can guess passwords through your browser.** With DNS rebinding such guesses come from your own address,
  so they can make the board refuse your login for a while. A long password is what protects you.
- **The web UI does not show inside another page**, for example in a Webpage panel of Home Assistant. Otherwise a page
  could make you click its buttons without your seeing it.
- **If the settings storage is broken**, a deleted token or a logout works at once, but the board may say that it could
  not store it: the token or login is then valid again after a restart. For a login, change the password once the
  storage works again. A token is in the list again after that restart: delete it then. If the storage is only full,
  both stay ended; at worst a restart then also ends the other logins or tokens.
- **Others on your network can still get in the way.** Whether the login is on or not, one very slow connection can hold
  up the whole web server, many idle connections can push out ZHA's connection, and the body of a request in chunked
  form is not read but taken for the next request on that connection.
- Erasing the flash, for example with **Erase the flash first** in the [browser flasher](flash.md), deletes the password
  and all tokens: the login is then off.
