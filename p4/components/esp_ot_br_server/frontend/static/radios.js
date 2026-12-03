/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 * ESP Thread Border Router - Radios page (GET /device/channels, PUT and DELETE /device/channels/{id}, /device/status)
 *
 * RadiosLogic is pure and runs under node too (tools/tests/test_radios_page.py). RadiosPage is the page. Everything
 * that comes from the device is inserted with textContent, never as markup.
 */
'use strict';

var RadiosLogic = (function() {
var C = typeof DeviceCommon !== 'undefined' ? DeviceCommon : require('./device_common.js');
var DASH = '—';
var BAUDS = [ 115200, 230400, 460800, 921600 ];
var PORT_DEFAULT = 6638;

/* The mode cards, in order. `needs`: the firmware type the mode runs on. */
var MODES = [
  {id : 'off', icon : 'i-off', name : 'Off', desc : 'Listed, not used.'}, {
    id : 'otbr',
    icon : 'i-otbr',
    name : 'Thread border router',
    desc : 'This board\'s own Thread network runs on it.',
    needs : 'spinel'
  },
  {id : 'rcp-proxy', icon : 'i-proxy', name : 'RCP proxy', desc : 'Its serial line goes to another computer.'},
  {id : 'ziggurat', icon : 'i-zig', name : 'Zigbee (Ziggurat)', desc : 'The on-board Zigbee coordinator.'}
];
var FW_NAMES = {spinel : 'an OpenThread RCP', znp : 'Z-Stack (a Zigbee coprocessor)', ezsp : 'EZSP (a Zigbee coprocessor)'};
var FW_SHORT = {spinel : 'an OpenThread RCP', znp : 'Z-Stack', ezsp : 'EZSP'};

function modeOf(id) {
  for (var i = 0; i < MODES.length; i++)
    if (MODES[i].id === id)
      return MODES[i];
  return {id : id, icon : 'i-off', name : String(id), desc : ''};
}

/*
 * THE one place that decides whether this build can run a mode. The snapshot lists them in `available_modes`; a
 * snapshot without the list (an older board) can run off, otbr and rcp-proxy, and not ziggurat.
 */
function modeAvailable(mode, snapshot) {
  if (snapshot && Array.isArray(snapshot.available_modes))
    return snapshot.available_modes.indexOf(mode) >= 0;
  return mode !== 'ziggurat';
}

/*
 * The USB port speed card (GET and PUT /device/usb: {speed, default, active, hub}). The setting applies at the next
 * USB host start, which is a restart.
 */
var USB_SPEEDS = [ 'high', 'full' ];
var USB_NAMES = {high : 'High-Speed', full : 'Full-Speed'};
var USB_COST = 'Full-Speed runs everything on the port at 12 Mbit/s, so USB/IP of High-Speed devices such as flash ' +
               'drives is slower. Radios are Full-Speed anyway. The change applies after a restart.';
var USB_HUB_NOTE = 'Radios behind a hub need USB port speed Full-Speed';

/* Is this a /device/usb body this page can show? */
function usbValid(u) {
  return !!u && USB_SPEEDS.indexOf(u.speed) >= 0 && USB_SPEEDS.indexOf(u.active) >= 0 &&
         USB_SPEEDS.indexOf(u.default) >= 0 && typeof u.hub === 'boolean';
}

/* The warning while a hub is attached and the running USB host would drop Full-Speed devices behind it. */
function usbHubNote(u) { return usbValid(u) && u.hub && u.active === 'high' ? USB_HUB_NOTE : ''; }

/* Does the stored speed wait for a restart? */
function usbRestartNeeded(u) { return usbValid(u) && u.speed !== u.active; }

/* The line under the control: what the stored value costs, and the board's default. */
function usbCost(u) { return USB_COST + ' Board default: ' + USB_NAMES[u.default] + '.'; }

function present(ch) { return ch.mode !== 'unavailable'; }

/* Is this dongle plugged in and listed but not open (another one is open)? Its mode is off; stored_mode is kept. */
function standby(ch) { return ch.channel_state === 'standby'; }

/* The mode a Save compares the pick with: a standby dongle is off, whatever is stored for it. */
function savedMode(ch) { return standby(ch) ? ch.mode : ch.stored_mode; }

/* The open USB channels of a snapshot. */
function openChannels(snapshot) {
  var list = snapshot && snapshot.channels ? snapshot.channels : [];
  return list.filter(function(c) { return !!c.usb && c.open === true; });
}

/* The open dongle a save of `pick` on standby dongle `ch` closes, or null (not on standby, off, or a slot is free). */
function closedBy(snapshot, ch, pick) {
  if (!standby(ch) || pick === 'off')
    return null;
  var open = openChannels(snapshot);
  var max = snapshot && typeof snapshot.usb_open_max === 'number' ? snapshot.usb_open_max : 1;
  return open.length === 0 || open.length < max ? null : open[0];
}

/*
 * The unplugged (or standby) USB radios holding Thread or Zigbee that a save of `pick` on USB radio `ch` stores off by
 * the one-USB-mode rule: with `ch` counted first, other USB radios keep a stored mode while fewer than usb_open_max do
 * (in list order); the closed dongle `closed` goes off anyway. Each entry is {radio, stops} with stops 'Thread' or
 * 'Zigbee'. A radio holding Thread is not listed when the pick is otbr (Thread moves here), one holding Zigbee not when
 * the pick is ziggurat. Empty when the pick is off, unchanged, or for the built-in radio.
 */
function holdersOff(snapshot, ch, pick, closed) {
  if (!ch.usb || pick === 'off' || pick === savedMode(ch))
    return [];
  var max = snapshot && typeof snapshot.usb_open_max === 'number' ? snapshot.usb_open_max : 1;
  var list = snapshot && snapshot.channels ? snapshot.channels : [];
  var kept = 1, out = [];
  list.forEach(function(c) {
    if (!c.usb || c.id === ch.id || (closed && c.id === closed.id) || c.stored_mode === 'off')
      return;
    if (kept < max)
      kept++;
    else if (c.stored_mode === 'otbr' && pick !== 'otbr')
      out.push({radio : c, stops : 'Thread'});
    else if (c.stored_mode === 'ziggurat' && pick !== 'ziggurat')
      out.push({radio : c, stops : 'Zigbee'});
  });
  return out;
}

/*
 * What a save of `pick` does to the other USB radios. On a standby dongle it closes the open one (it goes off), and
 * otbr or ziggurat also reboot the board; when the closed one runs Thread or Zigbee (and the pick does not take it
 * over) that stops and the board reboots. A radio that holds Thread or Zigbee and is stored off by the one-USB-mode rule is
 * named. '' when nothing else changes.
 */
function closingNote(snapshot, ch, pick) {
  var parts = [];
  var closed = closedBy(snapshot, ch, pick);
  if (closed) {
    var was = closed.stored_mode;
    var stops = was === 'otbr' && pick !== 'otbr' ? 'Thread' : (was === 'ziggurat' && pick !== 'ziggurat' ? 'Zigbee' : '');
    if (stops)
      parts.push('Saving closes ' + closed.label + '; it goes off and ' + stops + ' stops. The board reboots.');
    else
      parts.push('Saving closes ' + closed.label + '; it goes off.' +
                 (pick === 'otbr' || pick === 'ziggurat' ? ' The board also reboots.' : ''));
  }
  holdersOff(snapshot, ch, pick, closed).forEach(function(h) {
    parts.push(h.radio.label + ' stops holding ' + h.stops + ': only one USB radio keeps a mode, so it is stored off.');
  });
  return parts.join(' ');
}

var USBIP_REASON = 'USB is exported over USB/IP';

/* Is this channel's USB port exported over USB/IP? The snapshot says so ("usbip": true) for every USB channel. */
function external(snapshot, ch) { return !!snapshot && snapshot.usbip === true && !!ch.usb; }

/* The mode a channel is set to: the stored one while it is unplugged. */
function currentMode(ch) { return present(ch) ? ch.mode : ch.stored_mode; }

function findChannel(snapshot, id) {
  var list = snapshot && snapshot.channels ? snapshot.channels : [];
  for (var i = 0; i < list.length; i++)
    if (list[i].id === id)
      return list[i];
  return null;
}

function labelOf(snapshot, id) {
  var ch = findChannel(snapshot, id);
  return ch ? ch.label : String(id);
}

/*
 * The other channel Thread runs on (the one a move takes Thread from), or null. The board's `otbr_channel` of
 * /device/status says it when it is not null; only without it (null, or no status yet) the stored modes are looked at.
 */
function threadElsewhere(snapshot, ch, status) {
  var running = status ? status.otbr_channel : null;
  if (typeof running === 'string')
    return running === ch.id ? null : (findChannel(snapshot, running) || {id : running, label : running});
  var list = snapshot && snapshot.channels ? snapshot.channels : [];
  for (var i = 0; i < list.length; i++)
    if (list[i].id !== ch.id && list[i].stored_mode === 'otbr')
      return list[i];
  return null;
}

/*
 * What a save that enters or leaves Zigbee does: Zigbee's (re)start reboots the board, and Thread running on another
 * radio with it. otbr picked on the radio that runs Zigbee moves (or starts) Thread there through that reboot; Zigbee
 * picked on the radio that runs Thread stops Thread. With Thread off it says only the reboot. '' when the pick does
 * not enter or leave ziggurat, or the radio is unplugged (the page sends no mode change then).
 */
function rebootNote(snapshot, ch, pick, status) {
  if (!present(ch) || (pick === 'ziggurat') === (ch.mode === 'ziggurat'))
    return '';
  var running = status ? status.otbr_channel : null;
  var threadHere = typeof running === 'string' ? running === ch.id : ch.stored_mode === 'otbr';
  if (pick === 'ziggurat' && threadHere)
    return 'Saving reboots the board and starts Zigbee on this radio. Thread stops: no other radio runs it, so its ' +
           'devices lose the border router until you set another radio to Thread.';
  var from = threadElsewhere(snapshot, ch, status);
  if (!from)
    return pick === 'otbr' ? 'Saving reboots the board and starts Thread on this radio; Zigbee stops.'
                           : 'Saving reboots the board.';
  if (pick === 'otbr')
    return 'Saving reboots the board and moves Thread from ' + from.label + ' to this radio; Zigbee stops. ' +
           'Thread devices lose the border router for about 20 s.';
  return 'Saving reboots the board. Thread restarts with it: its devices lose the border router for about 20 s.';
}

/* otbr on a standby dongle whose firmware was never detected: the board refuses it (409 undetected). */
var UNDETECTED_TEXT = 'Detect it first: set rcp-proxy, then otbr.';

/* Is the dongle's firmware unknown (none recorded, or a record of type unknown)? */
function firmwareUnknown(ch) {
  var type = ch.firmware && ch.firmware.type;
  return !type || type === 'unknown';
}

/* Why a mode card of this channel can't be picked ('' when it can). */
function cardWhy(mode, ch, snapshot) {
  if (external(snapshot, ch))
    return 'USB/IP is on: turn it off to change the mode.';
  if (!modeAvailable(mode, snapshot))
    return 'Not in this build';
  if (!present(ch)) {
    return mode === ch.stored_mode ? '' : 'Plug it in to change the mode.';
  }
  if (mode === 'otbr' && standby(ch) && firmwareUnknown(ch))
    return UNDETECTED_TEXT;
  var m = modeOf(mode);
  var type = ch.firmware && ch.firmware.type;
  if (m.needs && type && FW_NAMES[type] && type !== m.needs)
    return 'Needs ' + FW_NAMES[m.needs] + '; this stick runs ' + FW_SHORT[type] + '.';
  if (mode === 'rcp-proxy' && ch.rcp_proxy === null)
    return 'No driver for this adapter.';
  return '';
}

function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

function stateView(ch) {
  if (!present(ch))
    return {text : 'Unplugged', tone : ''};
  if (ch.state === 'fault')
    return {text : 'Fault' + (ch.error ? ': ' + ch.error : ''), tone : 'chip-bad'};
  if (ch.state === 'starting')
    return {text : 'Starting', tone : 'chip-warn'};
  if (ch.state === 'busy')
    return {text : 'Busy', tone : 'chip-warn'};
  if (ch.state === 'running') {
    var ps = ch.mode === 'rcp-proxy' && ch.rcp_proxy && ch.rcp_proxy.state;
    if (ps === 'backoff') // the listener or the connection failed: it is tried again, the reason says why
      return {text : 'Backoff' + (ch.rcp_proxy.last_error ? ': ' + ch.rcp_proxy.last_error : ''), tone : 'chip-warn'};
    return {text : ps ? capitalize(ps) : 'Running', tone : 'chip-ok'};
  }
  return {text : capitalize(ch.state || 'idle'), tone : ''};
}

function activityText(ch) {
  if (!present(ch))
    return 'Settings are kept';
  var p = ch.rcp_proxy;
  if (ch.mode === 'rcp-proxy' && p && ch.state === 'running') {
    if (p.peer)
      return 'to ' + p.peer;
    return p.direction === 'connect' ? 'dialing ' + p.host + ':' + p.port : 'waiting on port ' + p.port;
  }
  if (ch.mode === 'off' || !ch.counters)
    return '';
  return ch.counters.frames_in + ' frames in · ' + ch.counters.drops + ' drops';
}

/* Everything a table row shows: {gone, icon, modeText, modeSub, fwText, fwSub, state, activity}. */
function rowView(ch, snapshot) {
  var gone = !present(ch);
  var m = modeOf(ch.mode);
  var v = {gone : gone, state : stateView(ch), activity : activityText(ch), modeSub : '', external : false};
  if (external(snapshot, ch)) {
    // The stored mode and settings are kept; they apply again once USB/IP is off.
    v.external = true;
    v.icon = modeOf(ch.stored_mode).icon;
    v.modeText = modeOf(ch.stored_mode).name + ' (when USB/IP is off)';
    v.state = {text : 'USB/IP', tone : ''};
    v.activity = ch.channel_reason || USBIP_REASON;
  } else if (standby(ch)) {
    // Plugged in, not open: not greyed; the stored mode applies once it is opened, the reason says what is open.
    v.icon = modeOf(ch.stored_mode).icon;
    v.modeText = modeOf(ch.stored_mode).name + ' (stored)';
    v.state = {text : 'Standby', tone : ''};
    v.activity = ch.channel_reason || '';
  } else if (gone) {
    v.icon = 'i-gone';
    v.modeText = modeOf(ch.stored_mode).name + ' (when back)';
  } else if (ch.mode === 'off' && ch.stored_mode !== 'off') {
    v.icon = 'i-off';
    v.modeText = 'Off, stored: ' + modeOf(ch.stored_mode).name;
    v.modeSub = ch.error || '';
  } else {
    v.icon = m.icon;
    v.modeText = m.name;
  }
  var fw = ch.firmware;
  v.fwText = fw ? (fw.type || DASH) + ' ' + (fw.version || DASH) : DASH;
  v.fwSub = fw ? (fw.chip || DASH) : '';
  return v;
}

/* Subtitle of the dialog: id and what runs on the radio. */
function subtitle(ch) {
  var fw = ch.firmware;
  return ch.id + (fw ? ' · ' + (fw.type || DASH) + ' ' + (fw.version || DASH) + ' · ' + (fw.chip || DASH) : '');
}

function proxyOf(ch) {
  var p = ch.rcp_proxy;
  return {
    direction : p ? p.direction : 'listen',
    adapter : p ? p.adapter : 'tcp',
    port : p ? p.port : PORT_DEFAULT,
    host : p ? p.host : '',
    framing : p ? p.framing : 'hdlc'
  };
}

/*
 * What Save sends for `draft` = {pick, touched, direction, adapter, framing, host, port, baud, flow}: {error} or
 * {requests: [body, ...], move}. The settings go first and the mode alone after them: the API refuses a start, move
 * or stop of Thread that carries settings. Thread onto a radio that runs rcp-proxy sets it off first (the API refuses otbr while
 * the proxy runs on it).
 */
function plan(ch, snapshot, draft, status) {
  var settings = {};
  var plugged = present(ch);
  if (ch.usb) {
    var baud = C.wholeNumber(draft.baud, 1, 4000000);
    if (baud !== null && baud !== ch.line.baud)
      settings.baud = baud;
    if (ch.caps && ch.caps.flow_control && !!draft.flow !== !!ch.line.flow_control)
      settings.flow_control = !!draft.flow;
  }
  if (draft.pick === 'rcp-proxy') {
    var old = proxyOf(ch);
    var port = C.wholeNumber(draft.port, 1, 65535);
    if (port === null)
      return {error : 'The port must be a number from 1 to 65535.'};
    var host = String(draft.host).trim();
    if (draft.direction === 'connect' && host === '')
      return {error : 'Connect needs the host to dial.'};
    if (host.length > 63)
      return {error : 'The host is at most 63 characters.'};
    var px = {};
    if (draft.direction !== old.direction)
      px.direction = draft.direction;
    if (draft.adapter !== old.adapter)
      px.adapter = draft.adapter;
    if (port !== old.port)
      px.port = port;
    if (host !== old.host)
      px.host = host;
    if (draft.framing !== old.framing)
      px.framing = draft.framing;
    if (Object.keys(px).length)
      settings.rcp_proxy = px;
  }
  var requests = [];
  if (Object.keys(settings).length)
    requests.push(settings);
  var move = false;
  if (plugged && draft.touched && draft.pick !== savedMode(ch)) {
    if (draft.pick === 'otbr' && ch.mode === 'rcp-proxy')
      requests.push({mode : 'off'});
    requests.push({mode : draft.pick});
    move = draft.pick === 'otbr' && !!threadElsewhere(snapshot, ch, status);
  }
  return {requests : requests, move : move};
}

var CODE_TEXT = {
  mode_taken : 'Another radio already runs this mode.',
  incompatible : 'The radio\'s firmware does not fit this mode.',
  unavailable : 'The radio is not plugged in or has no driver.',
  not_available : 'This mode is not in this build.',
  c6_busy : 'The on-board radio is busy: a firmware job runs, or a client is connected to its proxy.',
  drain_timeout : 'The previous radio did not stop in time, so Thread did not move.',
  port_taken : 'Another radio\'s proxy already listens on this port.',
  unknown_channel : 'This radio is no longer known to the board.',
  in_use : 'This radio is in use. Only an unplugged radio can be forgotten.',
  not_started : 'The radio service is not running yet. Try again in a moment.',
  undetected : UNDETECTED_TEXT
};

/* Text for a refused PUT or DELETE (status and parsed body, null when it had none). */
function errorText(status, body) {
  var code = body && typeof body.error === 'string' ? body.error : '';
  var detail = body && typeof body.detail === 'string' ? body.detail : '';
  if (code === 'probe_failed')
    return 'The test run failed' + (detail ? ': ' + detail : '') + '. Thread stays where it is.';
  if (code === 'busy')
    return 'The board is busy' + (detail ? ': ' + detail : '') + '. Try again in a moment.';
  if (code === 'bad_value')
    return 'Refused' + (detail ? ': ' + detail : ' (a value is not accepted)') + '.';
  if (code === 'port_taken')
    return CODE_TEXT.port_taken + (detail ? ' (' + detail + ')' : '');
  if (code === 'failed')
    return 'The change failed on the board' + (detail ? ' (' + detail + ')' : '') + '.';
  if (CODE_TEXT[code])
    return CODE_TEXT[code];
  return C.errorMessage(status, body);
}

/*
 * What the dialog says when Save's PUTs stopped at a refusal: `requests` as plan() made them, `replies` the answers in
 * order (the last one refused, or {status: 0, message} for a lost connection). What the PUTs before it already did comes
 * first: settings stored, and the radio switched off on its way to Thread (its proxy stopped, its peer dropped).
 */
function saveFailureText(requests, replies) {
  var last = replies[replies.length - 1];
  var why = last.status === 0 ? last.message : errorText(last.status, last.body);
  var settings = false, off = false;
  for (var i = 0; i < replies.length - 1; i++) {
    if (requests[i].mode === 'off')
      off = true;
    else if (requests[i].mode === undefined)
      settings = true;
  }
  if (off)
    return (settings ? 'The settings were saved and the radio was switched off' : 'The radio was switched off') +
           ' (its proxy stopped), but Thread did not start on it. ' + why;
  if (settings)
    return 'The settings were saved, but the mode change failed: ' + why;
  return why;
}

return {
  MODES : MODES,
  BAUDS : BAUDS,
  DASH : DASH,
  modeOf : modeOf,
  modeAvailable : modeAvailable,
  present : present,
  standby : standby,
  closingNote : closingNote,
  external : external,
  USBIP_REASON : USBIP_REASON,
  currentMode : currentMode,
  findChannel : findChannel,
  labelOf : labelOf,
  threadElsewhere : threadElsewhere,
  rebootNote : rebootNote,
  USB_SPEEDS : USB_SPEEDS,
  USB_NAMES : USB_NAMES,
  USB_HUB_NOTE : USB_HUB_NOTE,
  usbValid : usbValid,
  usbHubNote : usbHubNote,
  usbRestartNeeded : usbRestartNeeded,
  usbCost : usbCost,
  cardWhy : cardWhy,
  rowView : rowView,
  subtitle : subtitle,
  proxyOf : proxyOf,
  plan : plan,
  errorText : errorText,
  saveFailureText : saveFailureText
};
})();

function RadiosPage(env) {
var C = typeof DeviceCommon !== 'undefined' ? DeviceCommon : require('./device_common.js');
var L = RadiosLogic;
var kit = C.DeviceKit(env, {actionIds : [ 'mSave', 'mForget', 'usb-high', 'usb-full', 'usbRestart' ]});
var $ = kit.$, el = kit.el, clear = kit.clear, setText = kit.setText, show = kit.show, note = kit.note;
var doc = env.document;
var SVG_NS = 'http://www.w3.org/2000/svg';
var FAST_MS = 2000;
var MOVE_GIVE_UP_MS = 90000;

var snap = null;       // last GET /device/channels
var status = null;     // last GET /device/status
var openId = null;     // the channel the dialog shows
var draft = null;
var moving = null;     // {from, to}: a move of Thread that was accepted and has not settled
var usb = null;        // last valid GET /device/usb
var usbPending = false; // a PUT /device/usb answered restart_required
var poll = null;
var fastTimer = null;

function icon(id, cls) {
  var svg = doc.createElementNS(SVG_NS, 'svg');
  if (cls)
    svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  var use = doc.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#' + id);
  svg.appendChild(use);
  return svg;
}

function cell(children) {
  var td = doc.createElement('td');
  children.forEach(function(c) { td.appendChild(c); });
  return td;
}

function sub(text, cls) { return el('span', text, 'sub' + (cls ? ' ' + cls : '')); }

/* ---- the table ---- */

function renderRow(ch) {
  var v = L.rowView(ch, snap);
  var tr = doc.createElement('tr');
  tr.className = v.gone ? 'gone' : '';
  var modeCell = el('span', null, 'mode-cell');
  modeCell.appendChild(icon(v.icon));
  modeCell.appendChild(el('span', v.modeText));
  var modeTd = cell([ modeCell ]);
  if (v.modeSub)
    modeTd.appendChild(sub(v.modeSub));
  var fwTd = cell([ el('span', v.fwText) ]);
  if (v.fwSub)
    fwTd.appendChild(sub(v.fwSub));
  var cfg = el('button', 'Configure', 'btn btn-outline btn-sm');
  cfg.setAttribute('type', 'button');
  cfg.addEventListener('click', function(ev) {
    if (ev && ev.stopPropagation)
      ev.stopPropagation();
    openDialog(ch.id);
  });
  tr.appendChild(cell([ el('b', ch.label), sub(ch.id, 'mono') ]));
  tr.appendChild(fwTd);
  tr.appendChild(modeTd);
  tr.appendChild(cell([ el('span', v.state.text, 'chip' + (v.state.tone ? ' ' + v.state.tone : '')) ]));
  var activity = [ sub(v.activity) ];
  if (v.external) {
    var link = el('a', 'Open USB/IP');
    link.setAttribute('href', '/usbip.html');
    link.addEventListener('click', function(ev) {
      if (ev && ev.stopPropagation)
        ev.stopPropagation(); // the row opens the dialog; the link goes to the page
    });
    activity.push(link);
  }
  tr.appendChild(cell(activity));
  tr.appendChild(cell([ cfg ]));
  tr.addEventListener('click', function() { openDialog(ch.id); });
  return tr;
}

/* Where Thread runs: DeviceCommon.threadChip ("Thread runs on" only while it runs, else a warning with the state). */
function renderChip() {
  var chip = $('radios-chip');
  var id = status ? status.otbr_channel : undefined;
  var c = status ? C.threadChip(status, id ? L.labelOf(snap, id) : '') : null;
  if (!c) {
    chip.classList.add('hidden');
    return;
  }
  chip.classList.remove('hidden');
  chip.textContent = c.text;
  chip.className = 'chip ' + c.tone;
}

function anyStarting() {
  return !!snap && snap.channels.some(function(c) { return c.state === 'starting'; });
}

/*
 * After a stop of Thread was accepted (202 for another mode on its radio), says how it ended: stopped once the radio
 * stores the new mode; refused when it stays in otbr with a reason (drain_timeout: Thread runs on); else after 90 s.
 */
function settleStop() {
  var ch = L.findChannel(snap, moving.to);
  var name = L.labelOf(snap, moving.to);
  if (ch && ch.stored_mode === moving.mode) {
    note('rMsg', 'Thread stopped on ' + name + '.', false);
  } else if ((ch && ch.stored_mode === 'otbr' && ch.error) || env.now() - moving.at > MOVE_GIVE_UP_MS) {
    note('rMsg', 'Thread did not stop on ' + name + (ch && ch.error ? ' (' + ch.error + ')' : '') +
                     ': it keeps running there.', true);
  } else {
    return;
  }
  moving = null;
}

/*
 * After a move (or a start) was accepted, says how it ended. It failed only when the target was seen starting (or
 * faulted) and then settled without Thread running on it, or when 90 s passed without either: the first answers after
 * the 202 may still show the old picture.
 */
function settleMove() {
  if (!moving)
    return;
  if (moving.stop) {
    settleStop();
    return;
  }
  var to = L.findChannel(snap, moving.to);
  var name = L.labelOf(snap, moving.to);
  if (to && (to.state === 'starting' || to.state === 'fault'))
    moving.seen = true;
  // A move commits before it starts (otbr_channel names the target from then on): it worked once Thread runs there.
  var ok = !!status && status.otbr_channel === moving.to &&
           (status.mode === 'BR_RUNNING' || status.mode === 'SNIFFER');
  // Not committed (open sessions did not end in time): Thread runs on where it was. The channel list decides: the target
  // is stored otbr once the move committed, whatever a status read (failed, or late) still says.
  var kept = !!to && to.state === 'fault' && to.stored_mode !== 'otbr' && !!status && !!moving.from &&
             status.otbr_channel === moving.from;
  if (ok && !anyStarting()) {
    note('rMsg', 'Thread now runs on ' + name + '.', false);
  } else if (kept && !anyStarting()) {
    note('rMsg', 'Thread did not move' + (to.error ? ' (' + to.error + ')' : '') + ': it still runs on ' +
                     L.labelOf(snap, moving.from) + '. Try the move again.',
         true);
  } else if ((moving.seen && !anyStarting()) || env.now() - moving.at > MOVE_GIVE_UP_MS) {
    note('rMsg', 'Thread did not start on ' + name + (to && to.error ? ' (' + to.error + ')' : '') +
                     '. Thread stays on it, in fault: save otbr on it again to retry, or move Thread to another radio.',
         true);
  } else {
    return;
  }
  moving = null;
}

function render() {
  var body = $('rows');
  clear(body);
  snap.channels.forEach(function(ch) { body.appendChild(renderRow(ch)); });
  renderChip();
  if (typeof navSetThreadMenuHidden === 'function' && status && status.otbr_channel !== undefined)
    navSetThreadMenuHidden(status.otbr_channel === null);
  if (openId && !L.findChannel(snap, openId))
    closeDialog();
  settleMove();
  if (anyStarting() && fastTimer === null) {
    fastTimer = env.setTimeout(function() {
      fastTimer = null;
      if (poll)
        poll.wake();
    }, FAST_MS);
  }
}

function refreshChannels() {
  return kit.request('GET', '/device/channels', {timeoutMs : 5000}).then(function(r) {
    if (r.status !== 200 || !r.body || !Array.isArray(r.body.channels)) {
      setText('radios-stale', 'The radio list could not be read: ' + kit.failure(r));
      show('radios-stale', true);
      return false;
    }
    snap = r.body;
    show('radios-stale', false);
    return kit.request('GET', '/device/status', {timeoutMs : 5000}).then(function(s) {
      if (s.status === 200 && s.body)
        status = s.body;
      render();
      return true;
    }, function() {
      render();
      return true;
    });
  }, function(e) {
    setText('radios-stale', e.message);
    show('radios-stale', true);
    return false;
  });
}

/* ---- the USB port speed card ---- */

function renderUsb() {
  show('usbSection', !!usb);
  if (!usb)
    return;
  L.USB_SPEEDS.forEach(function(v) { $('usb-' + v).setAttribute('aria-pressed', v === usb.speed ? 'true' : 'false'); });
  setText('usbCost', L.usbCost(usb));
  var hub = L.usbHubNote(usb);
  show('usbHubNote', !!hub);
  setText('usbHubNote', hub);
  show('usbRestart', usbPending || L.usbRestartNeeded(usb));
}

/* A board without the endpoint (or an answer this page does not know) hides the card. */
function refreshUsb() {
  return kit.request('GET', '/device/usb', {timeoutMs : 5000}).then(function(r) {
    usb = r.status === 200 && L.usbValid(r.body) ? r.body : null;
    renderUsb();
  }, function() {
    usb = null;
    renderUsb();
  });
}

function refresh() {
  return refreshChannels().then(function(ok) { return refreshUsb().then(function() { return ok; }); });
}

function setUsbSpeed(speed) {
  if (!usb || kit.isBusy() || usb.speed === speed && !usbPending)
    return Promise.resolve(null);
  return kit.runOp(function() {
    note('usbMsg', 'Saving...', false);
    return kit.request('PUT', '/device/usb', {headers : {'Content-Type' : 'application/json'},
                                              body : JSON.stringify({speed : speed}), timeoutMs : 10000})
        .then(function(r) {
          if (r.status !== 200 || !r.body) {
            note('usbMsg', kit.failure(r), true);
            return r;
          }
          usbPending = r.body.restart_required === true;
          note('usbMsg', usbPending ? 'Saved ' + L.USB_NAMES[speed] + '. It applies after a restart.'
                                    : 'Saved ' + L.USB_NAMES[speed] + '. The port already runs at this speed.',
               false);
          return refreshUsb().then(function() { return r; });
        }, function(e) { note('usbMsg', e.message, true); });
  });
}

function restartBoard() {
  if (kit.isBusy() || !env.confirm('Restart the board now? Thread devices lose the border router for about 20 s.'))
    return Promise.resolve(null);
  return kit.runOp(function() {
    return kit.request('POST', '/device/reboot').then(function(r) {
      if (r.status !== 200) {
        note('usbMsg', kit.failure(r), true);
        return r;
      }
      note('usbMsg', 'Restarting; this page reloads when the board is back.', false);
      kit.waitForBoard('usbMsg');
      return {handoff : true};
    }, function(e) { note('usbMsg', e.message, true); });
  });
}

/* ---- the dialog ---- */

function current() { return openId ? L.findChannel(snap, openId) : null; }

function setSeg(prefix, values, picked) {
  values.forEach(function(v) { $(prefix + '-' + v).setAttribute('aria-pressed', v === picked ? 'true' : 'false'); });
}

function renderCards(ch) {
  var track = $('track');
  clear(track);
  var dots = $('dots');
  clear(dots);
  L.MODES.forEach(function(m) {
    var why = L.cardWhy(m.id, ch, snap);
    var b = el('button', null, 'rd-card');
    b.setAttribute('type', 'button');
    b.setAttribute('data-m', m.id);
    b.setAttribute('aria-pressed', m.id === draft.pick ? 'true' : 'false');
    b.disabled = !!why;
    b.appendChild(icon(m.icon));
    b.appendChild(el('b', m.name));
    b.appendChild(el('span', m.desc));
    if (why)
      b.appendChild(el('span', why, 'why'));
    b.addEventListener('click', function() {
      if (b.disabled)
        return;
      draft.pick = m.id;
      draft.touched = true;
      renderDialog();
    });
    track.appendChild(b);
    dots.appendChild(el('i', null, m.id === draft.pick ? 'on' : ''));
  });
}

function moveText(ch) {
  var from = L.threadElsewhere(snap, ch, status);
  if (!from)
    return 'Saving starts the Thread border router on this radio.';
  return 'Saving moves Thread from ' + from.label + ' to this radio. Thread devices lose the border router for a ' +
         'few seconds; the network and its settings stay the same. If this radio does not start, Thread stays on ' +
         'this radio in fault (it does not switch back): save otbr here again to retry, or move it to another radio.';
}

function renderDialog() {
  var ch = current();
  if (!ch)
    return;
  renderCards(ch);
  var moveHere = draft.pick === 'otbr' && ch.mode !== 'otbr';
  var reboot = L.rebootNote(snap, ch, draft.pick, status);
  show('panelOtbr', moveHere);
  if (moveHere)
    setText('otbrNote', reboot || moveText(ch));
  show('zigbeeNote', !!reboot && !moveHere);
  setText('zigbeeNote', moveHere ? '' : reboot);
  var closing = L.closingNote(snap, ch, draft.pick);
  show('closeNote', !!closing);
  setText('closeNote', closing);
  show('panelProxy', draft.pick === 'rcp-proxy');
  setSeg('dir', [ 'listen', 'connect' ], draft.direction);
  setSeg('ad', [ 'tcp', 'udp' ], draft.adapter);
  setSeg('fr', [ 'hdlc', 'raw' ], draft.framing);
  show('hostField', draft.direction === 'connect');
  setText('portLabel', draft.direction === 'connect' ? 'Remote port' : 'Local port');
  show('framingField', draft.adapter === 'udp');
  setText('proxyHint', draft.direction === 'connect'
                           ? 'The board dials out and retries every 1 to 30 s while the host is away.'
                           : (draft.adapter === 'udp'
                                  ? 'The first address that sends becomes the peer; others are dropped until it has been silent for 30 s.'
                                  : 'The first client to connect keeps the radio until it disconnects.'));
  setText('mSave', moveHere && L.threadElsewhere(snap, ch, status) ? 'Move Thread here' : 'Save');
}

function fillBauds(ch) {
  var sel = $('baudSel');
  clear(sel);
  var bauds = L.BAUDS.slice();
  if (bauds.indexOf(ch.line.baud) < 0)
    bauds.push(ch.line.baud);
  bauds.forEach(function(b) {
    var o = el('option', b);
    o.value = String(b);
    sel.appendChild(o);
  });
  sel.value = String(ch.line.baud);
}

function openDialog(id) {
  var ch = L.findChannel(snap, id);
  if (!ch)
    return;
  openId = id;
  var p = L.proxyOf(ch);
  draft = {pick : L.currentMode(ch), touched : false, direction : p.direction, adapter : p.adapter, framing : p.framing};
  setText('mTitle', ch.label);
  setText('mSub', L.subtitle(ch));
  var gone = !L.present(ch);
  var ext = L.external(snap, ch);
  show('mUnavailable', gone);
  show('mUsbipLink', ext);
  setText('mUnavailable',
          ext ? (ch.channel_reason || L.USBIP_REASON) + '. Its mode and settings are kept and apply again once USB/IP ' +
                    'is off; the mode cannot be changed meanwhile.'
              : gone ? 'Unplugged. Changes are stored and apply when it is plugged in again; the mode can ' +
                           'only be changed while it is plugged in.'
                     : '');
  show('mForget', gone);
  show('panelLine', !!ch.usb);
  if (ch.usb) {
    fillBauds(ch);
    var canFlow = !!(ch.caps && ch.caps.flow_control);
    $('flowIn').disabled = !canFlow;
    $('flowIn').checked = canFlow && !!ch.line.flow_control;
    setText('flowHint', canFlow ? 'CP210x bridges only; needed by EFR32 radios at 460800.' : 'Not supported by this USB bridge.');
  }
  $('hostIn').value = p.host;
  $('portIn').value = String(p.port);
  note('mMsg', '', false);
  renderDialog();
  var dlg = $('dlg');
  if (!dlg.open)
    dlg.showModal();
}

function closeDialog() {
  openId = null;
  var dlg = $('dlg');
  if (dlg.open)
    dlg.close();
}

/* The dialog's fields, read at the moment of Save. */
function readDraft(ch) {
  draft.host = $('hostIn').value;
  draft.port = $('portIn').value;
  if (ch.usb) {
    draft.baud = $('baudSel').value;
    draft.flow = $('flowIn').checked;
  }
  return draft;
}

/* PUTs the bodies one after the other; resolves to the replies, in order. A refusal or a lost connection ends it. */
function putAll(id, bodies) {
  var replies = [];
  var chain = Promise.resolve();
  bodies.forEach(function(body) {
    chain = chain.then(function() {
      if (replies.length && replies[replies.length - 1].status !== 200 && replies[replies.length - 1].status !== 202)
        return;
      return kit.request('PUT', '/device/channels/' + encodeURIComponent(id),
                         {headers : {'Content-Type' : 'application/json'}, body : JSON.stringify(body), timeoutMs : 20000})
          .then(function(r) { replies.push(r); }, function(e) { replies.push({status : 0, body : null, message : e.message}); });
    });
  });
  return chain.then(function() { return replies; });
}

function save() {
  var ch = current();
  if (!ch || kit.isBusy())
    return Promise.resolve(null);
  var p = L.plan(ch, snap, readDraft(ch), status);
  if (p.error) {
    note('mMsg', p.error, true);
    return Promise.resolve(null);
  }
  if (!p.requests.length) {
    closeDialog();
    return Promise.resolve(null);
  }
  var from = L.threadElsewhere(snap, ch, status);
  return kit.runOp(function() {
    note('mMsg', 'Saving...', false);
    return putAll(ch.id, p.requests).then(function(replies) {
      var last = replies[replies.length - 1];
      var failed = last.status !== 200 && last.status !== 202;
      var rebooting = replies.some(function(r) { return r.body && r.body.reboot; });
      if (failed) {
        // What went through before the refusal is said first (settings stored, the radio switched off).
        note('mMsg', L.saveFailureText(p.requests, replies), true);
      } else {
        closeDialog();
        if (last.status === 202) {
          var mode = p.requests[p.requests.length - 1].mode;
          var stop = mode !== 'otbr'; // another mode on the radio that runs Thread
          moving = {from : stop ? ch.id : (last.body && last.body.moved_from ? last.body.moved_from : (from && from.id)),
                    to : ch.id, at : env.now(), seen : false, stop : stop, mode : mode};
          if (stop)
            note('rMsg', 'Stopping Thread on ' + ch.label + ': its sessions end first, then the radio changes mode.',
                 false);
          else if (moving.from)
            note('rMsg', 'Moving Thread from ' + L.labelOf(snap, moving.from) + ' to ' + ch.label +
                             ': Thread devices lose the border router for a few seconds.', false);
          else
            note('rMsg', 'Starting Thread on ' + ch.label + '.', false);
        } else if (!rebooting) {
          note('rMsg', 'Saved ' + ch.label + '.', false);
        }
      }
      return refresh().then(function() {
        if (rebooting && !failed) {
          note('rMsg', 'Saved. The board is rebooting to apply the change; this page reloads when it is back.', false);
          kit.waitForBoard('rMsg');
          return {handoff : true};
        }
        return last;
      });
    });
  });
}

function forget() {
  var ch = current();
  if (!ch || kit.isBusy())
    return Promise.resolve(null);
  if (!env.confirm('Forget ' + ch.label + '? Its stored settings are deleted.'))
    return Promise.resolve(null);
  return kit.runOp(function() {
    return kit.request('DELETE', '/device/channels/' + encodeURIComponent(ch.id), {timeoutMs : 10000}).then(function(r) {
      if (r.status !== 204 && r.status !== 200) {
        note('mMsg', L.errorText(r.status, r.body), true);
        return r;
      }
      closeDialog();
      note('rMsg', 'Forgot ' + ch.label + '.', false);
      return refresh().then(function() { return r; });
    }, function(e) { note('mMsg', e.message, true); });
  });
}

function wireSeg(prefix, key, values) {
  values.forEach(function(v) {
    $(prefix + '-' + v).addEventListener('click', function() {
      draft[key] = v;
      renderDialog();
    });
  });
}

function init() {
  wireSeg('dir', 'direction', [ 'listen', 'connect' ]);
  wireSeg('ad', 'adapter', [ 'tcp', 'udp' ]);
  wireSeg('fr', 'framing', [ 'hdlc', 'raw' ]);
  L.USB_SPEEDS.forEach(function(v) { $('usb-' + v).addEventListener('click', function() { setUsbSpeed(v); }); });
  $('usbRestart').addEventListener('click', restartBoard);
  $('mSave').addEventListener('click', save);
  $('mForget').addEventListener('click', forget);
  $('mCancel').addEventListener('click', closeDialog);
  $('mClose').addEventListener('click', closeDialog);
  $('dlg').addEventListener('close', function() { openId = null; });
  $('dlg').addEventListener('click', function(ev) {
    if (ev.target === $('dlg'))
      closeDialog();
  });
  [ [ 'carPrev', -180 ], [ 'carNext', 180 ] ].forEach(function(b) {
    $(b[0]).addEventListener('click', function() {
      if ($('track').scrollBy)
        $('track').scrollBy({left : b[1], behavior : 'smooth'});
    });
  });
  kit.start();
  poll = kit.poller(refresh, 5000, 'radiosSection');
}

return {init : init, refresh : refresh, save : save, forget : forget, kit : kit};
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = RadiosLogic;
  module.exports.Page = RadiosPage;
}

if (typeof document !== 'undefined')
  RadiosPage(DeviceCommon.DeviceEnv()).init();
