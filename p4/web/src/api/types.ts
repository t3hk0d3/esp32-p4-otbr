// Shapes of the /device/* answers, as docs/api.md describes them. Field names stay snake_case as the board sends them.
// Fields the board may omit (older firmware, a build without the feature) are optional, fields it may null are nullable.

export type ThreadRole = 'disabled' | 'detached' | 'child' | 'router' | 'leader';

/**
 * `thread` of /device/status: null fields plus `partial` when OpenThread's lock was not free in time; without an active
 * dataset, the role and null for the rest (no `partial`).
 */
export interface ThreadIdentity {
  role: ThreadRole | null;
  network_name: string | null;
  /** null without a dataset; older firmware sent 0 then, and the UI treats 0 as unknown too. */
  channel: number | null;
  /** `0x` and 4 lowercase hex digits. */
  pan_id: string | null;
  /** 16 lowercase hex digits. */
  ext_pan_id: string | null;
  partial?: true;
}

export interface RadioPreference {
  ieee802154: number | null;
  trel: number | null;
}

export interface TrelPeer {
  ext_address: string;
  ext_pan_id: string;
  same_network: boolean;
  preference: RadioPreference | null;
  address: string;
}

export interface TrelStatus {
  enabled: boolean;
  active: boolean | null;
  peers: number | null;
  peers_other: number | null;
  tx_packets: number | null;
  tx_failures: number | null;
  rx_packets: number | null;
  peer_list: TrelPeer[];
}

export interface RoutingSummary {
  method: string;
  omr_mode: string;
  announced_count: number;
  peers_established: number | null;
  peers_configured: number | null;
}

/** `sniffer` of /device/status: the running capture, or the last one since boot. */
export interface SnifferStats {
  active?: boolean;
  ended_by_fault?: boolean;
  channel?: number;
  frames?: number;
  drops?: number;
  elapsed_s?: number;
  duration_s?: number;
  [key: string]: unknown;
}

export interface DeviceStatus {
  mode: string;
  app: { version: string; slot: string | number };
  zigbee_channel: string | null;
  otbr_channel?: string | null;
  rcp?: { installed: string | null; compatible?: boolean | null; [key: string]: unknown };
  jumper?: {
    /** The board saw the jumper at this start; always false while the setting runs off. */
    present?: boolean;
    /** The stored maintenance jumper setting; older firmware omits it. */
    enabled?: boolean;
    /** The stored setting differs from the one running since the start. */
    restart_required?: boolean;
    recovery_failed?: boolean;
    /** The radio base image the board sees, '' or null when it could not be read. */
    base_installed?: string | null;
    base_expected?: string | null;
    [key: string]: unknown;
  } | null;
  eth?: { ipv4?: string | null; ipv6?: string[]; [key: string]: unknown };
  /** Prefix delegation; with any routing method but `pd` its `state` is `disabled`. */
  pd?: { state: string | null; prefix: string | null } | null;
  routing?: RoutingSummary | null;
  sniffer?: SnifferStats;
  fault_reason?: string | null;
  /** The radio chip this firmware is built for, `esp32c6` or `esp32c5`; older firmware omits it (an ESP32-C6). */
  radio_chip?: string | null;
  /** Only with fault_reason `wrong radio chip`: the radio chip the board has. */
  radio_wrong_chip?: string | null;
  storage_ok?: boolean;
  trel?: TrelStatus | null;
  /** Older firmware has no key: the store maps that to null. */
  thread: ThreadIdentity | null;
  /**
   * Seconds since boot, in every mode; older firmware omits it (its uptime is only in /device/diag), and the strip's
   * board line then shows no "Up <duration>".
   */
  uptime_s?: number;
}

/** What a network can carry, by its wire name, in matrix order. */
export type Role = 'admin' | 'thread-mgmt' | 'thread-backbone' | 'rcp-proxy' | 'usb-ip' | 'zigbee';

/** One live interface of /device/network: `eth` for one VLAN, `mgmt` and `thread_bb` for two. */
export interface NetworkInterface {
  name: string;
  vlan: number;
  link?: boolean;
  ipv4?: string | null;
  ipv6?: string[];
  /** What the interface carries; older firmware omits it (see `rolesOf`). */
  roles?: Role[];
  [key: string]: unknown;
}

/** How a VLAN gets IPv6: from router advertisements, one configured address, or not at all. */
export type Ipv6Mode = 'slaac' | 'static' | 'off';

/** One VLAN of a stored configuration: tag 0 is untagged. */
export interface VlanConfig {
  vlan: number;
  ipv4?: { dhcp?: boolean; [key: string]: unknown };
  /** `addr` with `static` only. Older firmware omits the key (automatic). */
  ipv6?: { mode: Ipv6Mode; addr?: string };
  roles: Role[];
  [key: string]: unknown;
}

/** The stored configuration: one or two VLANs. */
export interface NetworkConfig {
  vlans: VlanConfig[];
  trel?: boolean;
  /** `trial` only: seconds left before the board goes back. */
  remaining_s?: number;
  [key: string]: unknown;
}

export interface DeviceNetwork {
  /** `single` for one VLAN, `split` for two. */
  mode?: string;
  active?: NetworkConfig | null;
  trial?: NetworkConfig | null;
  interfaces?: NetworkInterface[];
  fallback?: unknown;
  error?: string | null;
  vlan_rx_dropped?: number;
  trel?: boolean;
  /** The board's 3 DNS slots: the IPv4 servers, then the advertised one. Older firmware omits it. */
  dns_servers?: (string | null)[];
  [key: string]: unknown;
}

/** `counters` of /device/zigbee: all since boot. */
export interface ZigbeeCounters {
  rx: number;
  rx_dropped: number;
  tx: number;
  tx_no_ack: number;
  tx_cca: number;
  tx_failed: number;
  energy_scans: number;
  rcp_resets: number;
  frames_in: number;
  frames_out: number;
}

/** GET /device/zigbee, as the board writes it (zigbee_json.c). Times are epoch seconds, 0 while the clock is not set. */
export interface DeviceZigbee {
  /** The mux channel id of the radio in Zigbee mode: `builtin-c6`, `usb-<vid>-<pid>`. */
  channel: string;
  firmware: string;
  state: 'idle' | 'starting' | 'running' | 'no_radio' | 'incompatible';
  /** Free text from the radio side; '' when there is none. */
  reason: string;
  client: { address: string; since: number } | null;
  last_client: { address: string; left: number } | null;
  /** null while the stack has no radio configuration (ZHA formed no network yet). */
  radio: {
    channel: number;
    pan_id: number;
    short_address: number;
    extended_address: string;
    tx_power_dbm: number;
  } | null;
  counters: ZigbeeCounters;
  heap: { current: number; peak: number };
  /** null until the stack started in this boot. */
  started: number | null;
}

export type UpdateState = 'never' | 'checking' | 'done' | 'failed';

export interface DeviceUpdate {
  state: UpdateState;
  checked_age_s: number | null;
  error: string | null;
  release: {
    tag: string | null;
    app: string;
    rcp: string | null;
    url: string;
    installer_url?: string;
  } | null;
  repo_url: string;
  board_id: string;
  chip_id: string;
  bundle: string;
  /** The board's radio chip, esp32c6 or esp32c5. */
  radio_chip?: string | null;
  running: { app: string; rcp: string | null };
  app: 'newer' | 'same' | 'older' | 'unknown' | null;
  rcp_differs: boolean;
  available: boolean;
}

/** Heap figures of one region, in bytes. */
export interface HeapStats {
  free: number;
  min_free?: number;
  largest_free_block?: number;
}

/** CPU share of a task or core over the last 1, 10 and 60 s, in percent. */
export interface LoadPct {
  '1s'?: number;
  '10s'?: number;
  '60s'?: number;
}

export interface DiagTask {
  name: string;
  state?: string;
  /** The core it runs on, or `any` when it is not pinned. */
  core: number | string;
  priority?: number;
  cpu_pct: LoadPct;
  stack_free_min_bytes: number;
}

/** Lock statistics of OpenThread's API lock; `last_60s` is the same figures over the last minute. */
export interface OtLockStats {
  acquisitions: number;
  max_hold_us: number;
  longest_holder?: string | null;
  max_wait_us: number;
  last_60s?: Omit<OtLockStats, 'last_60s'>;
}

/** GET /device/diag. Firmware older than the task and lock tables sends only the first fields. */
export interface DeviceDiag {
  uptime_s: number;
  reset_reason: string;
  chip_temperature_c: number | null;
  cpu: { core: number; load_pct: LoadPct }[];
  memory: { internal: HeapStats; psram?: HeapStats | null };
  ot_lock?: OtLockStats;
  tasks?: DiagTask[];
  /** Tasks the board had no room to list. */
  tasks_untracked?: number;
}

export interface DeviceNames {
  hostname: string;
  hostname_default: string;
  hostname_live: string;
  ha_name_follows_hostname: boolean;
  ha_name: string;
  ha_name_effective: string;
  http_advert: boolean;
  http_advert_available: boolean;
  dhcp_name: string;
  dhcp_name_default: string;
  mode: string;
  /** PUT replies only: false when a live step failed (`detail` says which). */
  applied?: boolean;
  detail?: string;
}

export interface DeviceTime {
  enabled: boolean;
  mode: 'auto' | 'custom' | string;
  server: string;
  state: 'off' | 'waiting' | 'synced' | 'unreachable' | string;
  /** Epoch seconds, null while the clock is not set. */
  now: number | null;
  synced_age_s: number | null;
  source: 'custom' | 'dhcp' | 'default' | null | string;
  servers: { address: string; answered: boolean }[];
  dhcp_servers: string[];
  dhcp_iface: 'single' | 'mgmt' | 'thread_bb' | null | string;
}

export interface ChannelInfo {
  id: string;
  kind: 'builtin' | 'usb' | 'uart';
  label: string;
  mode: string;
  stored_mode: string;
  /** Whether the board has the radio open; a standby dongle is plugged in but not open. Older firmware omits it. */
  open?: boolean;
  state: string;
  error: string | null;
  channel_state: string;
  channel_reason: string | null;
  mode_state: string | null;
  mode_reason: string | null;
  line?: { baud: number; flow_control: boolean };
  /** Null for the built-in radio. */
  usb?: { vid: string; pid: string; serial: string | null; driver: string | null } | null;
  /** Null on every channel but a wired radio. `locked`: it uses a pin of the maintenance jumper. */
  uart?: { port: number; pins: WiredPins; locked?: boolean } | null;
  caps?: { firmware_update: boolean; hw_reset: boolean; flow_control: boolean };
  /** Null when no proxy driver fits the adapter. */
  rcp_proxy?: RcpProxy | null;
  firmware?: RadioFirmware | null;
  counters?: { frames_in: number; frames_out: number; drops: number; [key: string]: number };
  [key: string]: unknown;
}

export type PinRole = 'tx' | 'rx' | 'rts' | 'cts' | 'reset';
/** A wired radio's pins as P4 GPIO numbers, null for a role that is not wired. */
export type WiredPins = Record<PinRole, number | null>;

/** One pin of the board's header (GET /device/pins). */
export interface HeaderPin {
  gpio: number;
  /** The pin's label in the board's pinout: `7`, or `P1-12` on the NANO boards. */
  header: string;
  usable: boolean;
  /** Why it is not usable; null when it is. */
  reason: string | null;
  /** The id of the wired radio that has it in any role. */
  used_by: string | null;
}

export interface DevicePins {
  board: string;
  /** False on a board whose header is not mapped yet: it takes no wired radio. */
  mapped: boolean;
  pins: HeaderPin[];
}

/** The answer of PUT /device/radio/jumper. */
export interface JumperReply {
  enabled: boolean;
  restart_required: boolean;
  /** Only when turning it on: the wired radios the next restart switches off and locks. */
  disables: string[];
}

export interface RcpProxy {
  direction: 'listen' | 'connect' | string;
  adapter: 'tcp' | 'udp' | string;
  port: number;
  host: string;
  framing: 'hdlc' | 'raw' | string;
  state: string | null;
  peer: string | null;
  last_error: string | null;
}

export interface RadioFirmware {
  type: string | null;
  version: string | null;
  chip: string | null;
  baud?: number | null;
  source?: string | null;
  at?: number | null;
}

export interface DeviceUsb {
  speed: 'high' | 'full';
  default: 'high' | 'full';
  active: 'high' | 'full';
  hub: boolean;
}

export interface DeviceChannels {
  /** Older boards send no list: they run off, otbr and rcp-proxy. */
  available_modes: string[];
  usbip: boolean;
  /** How many USB radios the board keeps open at once (1 when missing). */
  usb_open_max?: number;
  /** How many wired radios the board takes; firmware without wired radios omits it. */
  uart_max?: number;
  channels: ChannelInfo[];
  modes: {
    mode: string;
    channel: string | null;
    state: string;
    reason: string | null;
    reboot_on_change: boolean;
  }[];
}

/** Device info of a scan result (routers and children); `state` is `answered`, `no_answer`, `cut_short` or `not_asked`. */
export interface TopologyInfo {
  state?: string;
  eui64?: string;
  vendor_name?: string;
  vendor_model?: string;
  vendor_sw_version?: string;
  thread_stack_version?: string;
  vendor_app_url?: string;
}

/** A child of a router; the fields from `ext_address` on come only when the parent's child table listed it. */
export interface TopologyChild {
  rloc16: number;
  mode?: { rx_on_when_idle?: boolean } | null;
  lq_in?: number;
  addresses?: string[];
  /** Present (false) only when the child did not report its addresses. */
  addresses_reported?: boolean;
  info?: TopologyInfo | null;
  ext_address?: string;
  timeout_s?: number;
  connected_s?: number;
  rssi_avg?: number;
  rssi_last?: number;
  link_margin_db?: number;
  frame_error_pct?: number;
  message_error_pct?: number;
  version?: number;
}

/** A router's link: the quality into it from `router_id`; `transport` only on this board's links. */
export interface TopologyLink {
  router_id: number;
  lq_in: number;
  transport?: RadioPreference | null;
}

/** A router of a scan result; one that did not answer (`responded: false`, a stub) has little more than its id. */
export interface TopologyRouter {
  router_id: number;
  rloc16?: number;
  responded?: boolean;
  ext_address?: string;
  version?: number;
  leader?: boolean;
  this_device?: boolean;
  border_router?: boolean;
  links?: TopologyLink[];
  addresses?: string[];
  children_detail?: boolean;
  children?: TopologyChild[];
  info?: TopologyInfo | null;
}

export interface TopologyNetwork {
  name?: string;
  channel?: number;
  partition_id?: number;
  leader_router_id?: number;
  /** `"fd..::/64"`. */
  mesh_local_prefix?: string;
  this_rloc16?: number;
  /** `"prefix/len"` each. */
  omr_prefixes?: string[];
}

/** A service of an SRP host; results of older firmware have only `instance` and `type`. */
export interface SrpService {
  instance: string;
  type: string;
  port?: number;
  /** RLOC16 of the SRP server that gave it. */
  source?: number;
  /** Base64 of the raw TXT RDATA, "" when none. */
  txt?: string;
  txt_truncated?: boolean;
}

export interface SrpHost {
  name: string;
  addresses?: string[];
  source?: number;
  /** Only from this board's SRP server. */
  lease_s?: number;
  /** Only from other SRP servers. */
  ttl_s?: number;
  services?: SrpService[];
}

export interface SrpServer {
  rloc16: number;
  this_board?: boolean;
  state?: string;
  hosts?: number;
}

export interface TopologyResult {
  partial?: boolean;
  network?: TopologyNetwork | null;
  routers: TopologyRouter[];
  srp_hosts?: SrpHost[];
  srp_servers?: SrpServer[];
}

/** A running scan's progress; older firmware leaves out `children`, `info`, or `info.awake_left` and `info.done`. */
export interface TopologyProgress {
  routers?: number;
  queried?: number;
  children?: { total?: number; queried?: number };
  info?: {
    total?: number;
    answered?: number;
    sleepy_waiting?: number;
    wait_s?: number;
    awake_left?: number;
    done?: number;
  };
}

/** GET /device/topology: the scan state and the last result (no mesh traffic); `result` absent before a scan. */
export interface DeviceTopology {
  /** `idle`, `running`, `done` or `failed`. */
  state?: string;
  age_s?: number;
  /** Why a scan failed: `busy`, `no_memory` or `stopped`. */
  error?: string;
  progress?: TopologyProgress;
  result?: TopologyResult | null;
}

export interface DeviceRouting {
  method: 'pd' | 'ripng' | 'bgp' | 'off';
  omr: { mode: 'auto' | 'custom'; prefix: string | null };
  announce_ula: boolean;
  bgp?: {
    local_asn: number;
    router_id: string | null;
    hold_time: number;
    peers: { address: string; asn: number }[];
  };
  status?: {
    omr_prefix: string | null;
    own_omr_prefix: string | null;
    ula_prefix: string | null;
    announced: string[];
    /** null unless the stored method is bgp. */
    bgp: RoutingBgpStatus | null;
    /** null unless the stored method is ripng. */
    ripng: RoutingRipngStatus | null;
  };
}

export interface RoutingBgpStatus {
  router_id: string | null;
  /** Why no session runs: `no router id` or `no link-local address`. */
  blocked: string | null;
  peers: {
    address: string;
    /** `idle`, `connect`, `active`, `opensent`, `openconfirm` or `established`. */
    state: string;
    uptime_s: number;
    last_error: string | null;
    received_dropped: number;
  }[];
}

export interface RoutingRipngStatus {
  last_update_s_ago: number | null;
  updates_sent: number;
  requests_answered: number;
  responses_dropped: number;
}

export type UsbipState =
  | 'off'
  | 'blocked'
  | 'no_device'
  | 'unsupported'
  | 'exportable'
  | 'attached';

export interface UsbipDevice {
  busid: string;
  vid: string;
  pid: string;
  bcd_device?: string;
  class?: string;
  speed: string;
  manufacturer: string;
  product: string;
  serial: string;
  interfaces: number;
  endpoints: number;
}

export interface DeviceUsbip {
  enabled: boolean;
  active: boolean;
  pending_reboot: boolean;
  state: UsbipState | string;
  reason: string | null;
  port: number;
  interface: 'single' | 'mgmt' | 'thread_bb' | 'both' | 'none' | string;
  device: UsbipDevice | null;
  client: { addr: string; since: number } | null;
  counters: {
    sessions: number;
    refused: number;
    submits: number;
    completed: number;
    errors: number;
    unlinks: number;
    bytes_in: number;
    bytes_out: number;
    sessions_ended_overload: number;
  };
  memory: {
    inflight_bytes: number;
    inflight_peak: number;
    waiting_bytes: number;
    waiting_peak: number;
  };
  last_error: string | null;
}

export type LogLevel = 'off' | 'error' | 'warning' | 'info' | 'debug' | 'verbose';

export interface LoggingCounter {
  sent: number;
  dropped: number;
}

export interface DeviceLogging {
  max_level: string;
  channels: {
    uart: { level: string };
    jtag: { level: string; host: boolean };
    syslog: { level: string; target: string; state: string };
  };
  /** One level per tag; "*" is the default. */
  components: Record<string, string>;
  known_tags: string[];
  viewers: number;
  counters: {
    uart: LoggingCounter;
    jtag: LoggingCounter;
    syslog: LoggingCounter;
    live: LoggingCounter;
  };
}

/** GET /get_properties of the Thread web GUI (only while the border router runs). */
/** GET /device/thread: only the adjustment while OpenThread does not run; `partial` when its lock was not free. */
export interface DeviceThread {
  /** -16 to 16, stored on the board. */
  leader_weight_adjustment?: number;
  leader_weight?: number;
  leader_weight_base?: number;
  partial?: true;
  /** In a PUT reply: false when the change is stored but not applied yet, with the reason in `detail`. */
  applied?: boolean;
  detail?: string;
  /** In the reply to {become_leader: true}: "started". */
  become_leader?: string;
}

/** GET /node (Thread REST), as far as the UI reads it. */
export interface NodeInfo {
  state?: string;
  networkName?: string;
  leaderData?: { weighting?: number; leaderRouterId?: number; partitionId?: number };
}

/** One entry of GET /ipaddr. */
export interface IpAddr {
  address: string;
  prefixLength: number;
  /** `thread`, `slaac`, `dhcpv6`, `manual` or `unknown`. */
  origin: string;
  preferred: boolean;
}

/** One network of GET /available_network (the scan). */
export interface ScannedNetwork {
  /** The index POST /join_network takes; valid for the board's latest scan only. */
  id: number;
  /** Network name, from a beacon: any text. */
  nn: string;
  ch: number;
  /** PAN ID as `0x` and four hex digits. */
  pi: string;
  /** Extended PAN ID, 16 hex digits. */
  ep: string;
  /** RSSI in dBm. */
  ri: number;
  ha?: string;
  li?: number;
}

/** GET and PUT /device/console: the setting, and who holds the one session. */
export interface DeviceConsole {
  enabled: boolean;
  session: { peer: string; since_s: number } | null;
}

/** GET /node/commissioner/state (Thread REST). */
export type CommissionerState = 'disabled' | 'petitioning' | 'active';

/** `result` of POST /ping: the replies (at most 10) and the statistics. */
export interface PingResult {
  replies?: { from: string; seq: number; size: number; rtt: number; hlim: number }[];
  statistics?: {
    sent?: number;
    received?: number;
    loss_percent?: number;
    /** Only with replies, in ms. */
    rtt_min?: number;
    rtt_avg?: number;
    rtt_max?: number;
  };
}

export interface GetProperties {
  result?: Record<string, string>;
}

/** One entry of GET /device/thread/router_bans. */
export interface RouterBan {
  /** 16 lower-case hex digits. */
  ext_address: string;
  /** Only while the list is in force and the router table holds one for the address. */
  router_id?: number;
  /** Refusals since boot. */
  refused: number;
  /** Absent when never refused. */
  last_refused_s?: number;
}

/** GET /device/thread/router_bans. `partial` comes with no `active` and no `router_id`. */
export interface RouterBans {
  active?: boolean;
  /** When `active` is false: `not_leader`, `not_attached` or `not_running`. */
  reason?: string;
  partial?: boolean;
  capacity: number;
  bans: RouterBan[];
}

/** The answer of POST /device/thread/router_bans: the list plus the outcome of `release`. */
export type RouterBanReply = RouterBans & { released?: boolean; detail?: string };

/** What a credential may do; the login of the web UI is `admin`. */
export type TokenScope = 'admin' | 'thread' | 'zigbee' | 'read';

/** GET /auth/state, open to everyone. Older firmware has no such route (404). */
export interface AuthState {
  enabled: boolean;
  /** This browser is logged in. */
  authenticated: boolean;
  scope: TokenScope | null;
  /**
   * Why no password can be right although the login is on. With `password` a browser that is logged in already goes on
   * (`authenticated` is true then). Older firmware does not send it.
   */
  problem?: AuthProblem | null;
}

/** `storage`: the settings did not load, so the board stays locked; `password`: the stored one is damaged. */
export type AuthProblem = 'storage' | 'password';

/** One entry of GET /device/auth `tokens`; the secret is never in it. */
export interface ApiToken {
  id: string;
  name: string;
  scope: TokenScope;
  /** Unix time; null when the clock was not set. */
  created: number | null;
  /** Unix time; null when not used since the restart, and while the clock is not set. */
  last_used: number | null;
  /** Holds a connection open now. */
  connected: boolean;
}

/** GET /device/auth. */
export interface DeviceAuth {
  enabled: boolean;
  /** False: the board has no time yet, so no token's last use is known. */
  clock_set: boolean;
  tokens: ApiToken[];
  /** Browsers that are logged in. */
  sessions: number;
}

/** The answer of POST /device/auth/tokens: the only time the secret (`token`) is given out. */
export type NewToken = Pick<ApiToken, 'id' | 'name' | 'scope' | 'created'> & { token: string };

/** The bodies of PUT /device/auth: turn the login on, turn it off, change the password. */
export type AuthChange =
  | { enabled: true; password: string }
  | { enabled: false }
  | { password: string; current_password: string };
