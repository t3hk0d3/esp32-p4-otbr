// Network configuration: defaults, validation and the JSON forms (spec 5.13, VLAN roles design). No hardware, no lwIP:
// host-tested.
#include "netcfg_config.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "netcfg_priv.h"

#define FIELD_MODE "mode"
#define FIELD_VLANS "vlans"
#define FIELD_JSON "json"
#define FIELD_TREL "trel"
#define KEY_VLAN "vlan"
#define KEY_IPV4 "ipv4"
#define KEY_IPV6 "ipv6"
#define KEY_IPV6_MODE "mode"
#define KEY_IPV6_ADDR "addr"
#define KEY_ROLES "roles"
#define SECTION_SINGLE "single"
#define SECTION_MGMT "mgmt"
#define SECTION_THREAD_BB "thread_bb"
#define MODE_SINGLE "single"
#define MODE_SPLIT "split"
#define NAME_ONLY "eth"            /* the only VLAN */
#define NAME_OTHER "mgmt"          /* of two VLANs, the one without thread-backbone */
#define NAME_BACKBONE "thread_bb"  /* of two VLANs, the one with thread-backbone */
#define WHERE_ONLY "single"
#define WHERE_BOTH "both"
#define WHERE_NONE "none"
#define OCTETS 4
#define OCTET_MAX 255
#define BITS_PER_OCTET 8
#define MULTICAST_FIRST 224 /* first octet of the multicast and reserved ranges (224.0.0.0/3) */
#define LOOPBACK_FIRST 127
#define ADDR_TEXT_MAX 16
#define IP6_GROUPS 8
#define IP6_GROUP_DIGITS_MAX 4

/* Today's two modes as roles (the old shape's mapping, and the configs the stored text keeps in today's shape). */
#define ROLES_SPLIT_MGMT (NETCFG_ROLE_ADMIN | NETCFG_ROLE_RCP_PROXY | NETCFG_ROLE_USB_IP | NETCFG_ROLE_ZIGBEE)
#define ROLES_SPLIT_BACKBONE (NETCFG_ROLE_THREAD_MGMT | NETCFG_ROLE_THREAD_BACKBONE | NETCFG_ROLE_RCP_PROXY)

/* The field names one VLAN's errors use: static strings, one row per index, and today's names for the old shape. */
typedef struct {
    const char *entry, *vlan, *ipv4, *addr, *mask, *gw, *dns, *roles, *ipv6, *ipv6_mode, *ipv6_addr;
} vlan_fields_t;

#define VLAN_FIELDS(i)                                                                                                       \
    {                                                                                                                        \
        "vlans[" #i "]", "vlans[" #i "].vlan", "vlans[" #i "].ipv4", "vlans[" #i "].ipv4.addr", "vlans[" #i "].ipv4.mask",   \
        "vlans[" #i "].ipv4.gw", "vlans[" #i "].ipv4.dns", "vlans[" #i "].roles", "vlans[" #i "].ipv6",                      \
        "vlans[" #i "].ipv6.mode", "vlans[" #i "].ipv6.addr"                                                                 \
    }

_Static_assert(NETCFG_VLANS_MAX == 2, "one VLAN_FIELDS row per VLAN");
static const vlan_fields_t s_fields[NETCFG_VLANS_MAX] = {VLAN_FIELDS(0), VLAN_FIELDS(1)};
static const vlan_fields_t s_old_fields = {
    .entry = NULL, .vlan = "vlan", .ipv4 = "ipv4", .addr = "ipv4.addr", .mask = "ipv4.mask", .gw = "ipv4.gw", .dns = "ipv4.dns",
    .roles = NULL, .ipv6 = "ipv6", .ipv6_mode = NULL, .ipv6_addr = NULL, /* the old shape has no IPv6 setting */
};
#define VLAN_PREFIX "vlans["

/* The roles in matrix order, with their wire names. */
static const struct {
    netcfg_roles_t role;
    const char *name;
} s_roles[] = {
    {NETCFG_ROLE_ADMIN, "admin"},
    {NETCFG_ROLE_THREAD_MGMT, "thread-mgmt"},
    {NETCFG_ROLE_THREAD_BACKBONE, "thread-backbone"},
    {NETCFG_ROLE_RCP_PROXY, "rcp-proxy"},
    {NETCFG_ROLE_USB_IP, "usb-ip"},
    {NETCFG_ROLE_ZIGBEE, "zigbee"},
};
#define ROLE_COUNT (sizeof(s_roles) / sizeof(s_roles[0]))

/* ---- IPv4 helpers: host-order 32-bit values, independent of the byte order of esp_ip4_addr_t ---- */

static uint32_t to_host(esp_ip4_addr_t a)
{
    const uint8_t *b = (const uint8_t *)&a.addr;

    return ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3];
}

static esp_ip4_addr_t from_host(uint32_t v)
{
    esp_ip4_addr_t a;
    uint8_t *b = (uint8_t *)&a.addr;

    b[0] = (uint8_t)(v >> 24);
    b[1] = (uint8_t)(v >> 16);
    b[2] = (uint8_t)(v >> 8);
    b[3] = (uint8_t)v;
    return a;
}

static bool mask_contiguous(uint32_t mask)
{
    const uint32_t inverted = ~mask;

    return mask != 0 && (inverted & (inverted + 1)) == 0;
}

static bool usable_unicast(uint32_t a)
{
    const uint32_t first = a >> 24;

    return a != 0 && first < MULTICAST_FIRST && first != LOOPBACK_FIRST;
}

/* Strict dotted quad: four decimal fields 0..255, no sign, no spaces, no leading zeros. */
static bool parse_ipv4(const char *text, uint32_t *out)
{
    uint32_t value = 0;

    for (int octet = 0; octet < OCTETS; octet++) {
        if (*text < '0' || *text > '9') {
            return false;
        }
        const char *start = text;
        uint32_t n = 0;

        while (*text >= '0' && *text <= '9' && text - start < 4) {
            n = n * 10 + (uint32_t)(*text - '0');
            text++;
        }
        if (n > OCTET_MAX || (text - start > 1 && *start == '0')) {
            return false;
        }
        value = (value << BITS_PER_OCTET) | n;
        if (octet < OCTETS - 1) {
            if (*text != '.') {
                return false;
            }
            text++;
        }
    }
    *out = value;
    return *text == '\0';
}

static void format_ipv4(uint32_t v, char *buf, size_t cap)
{
    snprintf(buf, cap, "%u.%u.%u.%u", (unsigned)(v >> 24), (unsigned)((v >> 16) & OCTET_MAX), (unsigned)((v >> 8) & OCTET_MAX),
             (unsigned)(v & OCTET_MAX));
}

/* ---- IPv6 address text ---- */

static int hex_value(char c)
{
    if (c >= '0' && c <= '9') {
        return c - '0';
    }
    if (c >= 'a' && c <= 'f') {
        return c - 'a' + 10;
    }
    return c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
}

bool netcfg_ip6_addr_parse(const char *text, esp_ip6_addr_t *out)
{
    uint16_t groups[IP6_GROUPS];
    int count = 0;
    int gap = -1; /* number of groups before "::", -1 without one */

    if (!text || !out) {
        return false;
    }
    if (text[0] == ':') {
        if (text[1] != ':') {
            return false;
        }
        gap = 0;
        text += 2;
    }
    while (*text != '\0') {
        unsigned value = 0;
        int digits = 0;

        while (digits < IP6_GROUP_DIGITS_MAX && hex_value(*text) >= 0) {
            value = (value << 4) | (unsigned)hex_value(*text);
            text++;
            digits++;
        }
        if (digits == 0 || count == IP6_GROUPS) {
            return false;
        }
        groups[count++] = (uint16_t)value;
        if (*text == '\0') {
            break;
        }
        if (*text != ':') { /* also a fifth digit */
            return false;
        }
        text++;
        if (*text == ':') {
            if (gap >= 0) {
                return false;
            }
            gap = count;
            text++;
        } else if (*text == '\0') {
            return false;
        }
    }
    const int zeros = IP6_GROUPS - count;

    if (gap < 0 ? zeros != 0 : zeros == 0) {
        return false;
    }
    uint8_t *bytes = (uint8_t *)out->addr;

    memset(out, 0, sizeof(*out));
    for (int i = 0; i < count; i++) {
        const int at = gap >= 0 && i >= gap ? i + zeros : i;

        bytes[2 * at] = (uint8_t)(groups[i] >> 8);
        bytes[2 * at + 1] = (uint8_t)groups[i];
    }
    return true;
}

void netcfg_ip6_addr_text(const esp_ip6_addr_t *addr, char buf[NETCFG_IP6_TEXT_MAX])
{
    const uint8_t *bytes = (const uint8_t *)addr->addr;
    uint16_t groups[IP6_GROUPS];
    int run = -1, run_len = 1; /* the longest run of zero groups, the first on a tie; one zero group alone stays */
    size_t len = 0;

    for (int i = 0, zeros = 0; i < IP6_GROUPS; i++) {
        groups[i] = (uint16_t)((bytes[2 * i] << 8) | bytes[2 * i + 1]);
        zeros = groups[i] == 0 ? zeros + 1 : 0;
        if (zeros > run_len) {
            run_len = zeros;
            run = i + 1 - zeros;
        }
    }
    for (int i = 0; i < IP6_GROUPS; i++) {
        if (i == run) {
            len += (size_t)snprintf(buf + len, NETCFG_IP6_TEXT_MAX - len, "::");
            i += run_len - 1;
            continue;
        }
        const char *separator = i == 0 || (run >= 0 && i == run + run_len) ? "" : ":";

        len += (size_t)snprintf(buf + len, NETCFG_IP6_TEXT_MAX - len, "%s%x", separator, groups[i]);
    }
}

const char *netcfg_ip6_mode_name(netcfg_ip6_mode_t mode)
{
    switch (mode) {
    case NETCFG_IP6_SLAAC:
        return "slaac";
    case NETCFG_IP6_STATIC:
        return "static";
    case NETCFG_IP6_OFF:
        return "off";
    default:
        return NULL;
    }
}

/* ---- defaults, validation ---- */

static void vlan_defaults(netcfg_vlan_cfg_t *vlan)
{
    memset(vlan, 0, sizeof(*vlan));
    vlan->vlan = NETCFG_VLAN_UNTAGGED;
    vlan->dhcp = true;
}

void netcfg_defaults(netcfg_config_t *out)
{
    memset(out, 0, sizeof(*out));
    for (size_t i = 0; i < NETCFG_VLANS_MAX; i++) {
        vlan_defaults(&out->vlans[i]);
    }
    out->vlans[0].roles = NETCFG_ROLES_ALL;
    out->count = 1;
    out->trel = true;
}

static esp_err_t fail(const char **bad_field, const char *field)
{
    if (bad_field) {
        *bad_field = field;
    }
    return ESP_ERR_INVALID_ARG;
}

static esp_err_t validate_ipv4(const netcfg_vlan_cfg_t *vlan, const vlan_fields_t *fields, const char **bad_field)
{
    if (vlan->dhcp) {
        return ESP_OK;
    }
    const uint32_t addr = to_host(vlan->addr);
    const uint32_t mask = to_host(vlan->mask);

    if (!usable_unicast(addr)) {
        return fail(bad_field, fields->addr);
    }
    if (!mask_contiguous(mask) || mask == UINT32_MAX) {
        return fail(bad_field, fields->mask);
    }
    const uint32_t host_bits = ~mask;

    if ((addr & host_bits) == 0 || (addr & host_bits) == host_bits) { /* network or broadcast address */
        return fail(bad_field, fields->addr);
    }
    const uint32_t gw = to_host(vlan->gw);

    if (gw != 0 && (!usable_unicast(gw) || gw == addr || (gw & mask) != (addr & mask) || (gw & host_bits) == 0 ||
                    (gw & host_bits) == host_bits)) {
        return fail(bad_field, fields->gw);
    }
    const uint32_t dns = to_host(vlan->dns);

    if (dns != 0 && !usable_unicast(dns)) {
        return fail(bad_field, fields->dns);
    }
    return ESP_OK;
}

// A static address is global (2000::/3) or unique-local (fc00::/7) unicast with a non-zero interface ID.
static bool usable_ip6(const esp_ip6_addr_t *addr)
{
    static const uint8_t no_interface_id[8];
    const uint8_t *b = (const uint8_t *)addr->addr;

    return ((b[0] & 0xe0) == 0x20 || (b[0] & 0xfe) == 0xfc) && memcmp(b + 8, no_interface_id, sizeof(no_interface_id)) != 0;
}

static esp_err_t validate_ip6(const netcfg_vlan_cfg_t *vlan, const vlan_fields_t *fields, const char **bad_field)
{
    const netcfg_ip6_mode_t mode = vlan->ip6.mode;

    if (!netcfg_ip6_mode_name(mode) || (mode != NETCFG_IP6_SLAAC && (vlan->roles & NETCFG_ROLE_THREAD_BACKBONE))) {
        return fail(bad_field, fields->ipv6_mode);
    }
    if (mode == NETCFG_IP6_STATIC && !usable_ip6(&vlan->ip6.addr)) {
        return fail(bad_field, fields->ipv6_addr);
    }
    return ESP_OK;
}

// One VLAN on its own; `only` says it is the only VLAN of the config, which then carries every role.
static esp_err_t validate_vlan(const netcfg_vlan_cfg_t *vlan, const vlan_fields_t *fields, bool only, const char **bad_field)
{
    if (vlan->vlan > NETCFG_VLAN_MAX) {
        return fail(bad_field, fields->vlan);
    }
    const esp_err_t err = validate_ipv4(vlan, fields, bad_field);

    if (err != ESP_OK) {
        return err;
    }
    if (vlan->roles == 0 || (vlan->roles & (netcfg_roles_t)~NETCFG_ROLES_ALL) != 0 || (only && vlan->roles != NETCFG_ROLES_ALL)) {
        return fail(bad_field, fields->roles);
    }
    return validate_ip6(vlan, fields, bad_field);
}

static bool same_subnet(const netcfg_vlan_cfg_t *a, const netcfg_vlan_cfg_t *b)
{
    const uint32_t mask = to_host(a->mask) & to_host(b->mask); /* the shorter prefix */

    return (to_host(a->addr) & mask) == (to_host(b->addr) & mask);
}

static size_t count_with(const netcfg_config_t *cfg, netcfg_roles_t role)
{
    size_t n = 0;

    for (size_t i = 0; i < cfg->count; i++) {
        n += (cfg->vlans[i].roles & role) != 0;
    }
    return n;
}

esp_err_t netcfg_validate(const netcfg_config_t *cfg, const char **bad_field)
{
    if (cfg->count < 1 || cfg->count > NETCFG_VLANS_MAX) {
        return fail(bad_field, FIELD_VLANS);
    }
    for (size_t i = 0; i < cfg->count; i++) {
        const esp_err_t err = validate_vlan(&cfg->vlans[i], &s_fields[i], cfg->count == 1, bad_field);

        if (err != ESP_OK) {
            return err;
        }
    }
    // Pairs: the later VLAN of a pair is named.
    for (size_t i = 1; i < cfg->count; i++) {
        const netcfg_vlan_cfg_t *b = &cfg->vlans[i];

        for (size_t j = 0; j < i; j++) {
            const netcfg_vlan_cfg_t *a = &cfg->vlans[j];

            if (a->vlan == b->vlan) { /* also covers two untagged VLANs */
                return fail(bad_field, s_fields[i].vlan);
            }
            if (!a->dhcp && !b->dhcp && same_subnet(a, b)) {
                return fail(bad_field, s_fields[i].addr);
            }
        }
    }
    if (count_with(cfg, NETCFG_ROLE_THREAD_BACKBONE) != 1 || count_with(cfg, NETCFG_ROLE_ADMIN) == 0) {
        return fail(bad_field, FIELD_VLANS);
    }
    return ESP_OK;
}

static bool vlan_equal(const netcfg_vlan_cfg_t *a, const netcfg_vlan_cfg_t *b)
{
    if (a->vlan != b->vlan || a->dhcp != b->dhcp || a->roles != b->roles || a->ip6.mode != b->ip6.mode) {
        return false;
    }
    if (a->ip6.mode == NETCFG_IP6_STATIC && memcmp(a->ip6.addr.addr, b->ip6.addr.addr, sizeof(a->ip6.addr.addr)) != 0) {
        return false;
    }
    return a->dhcp || (a->addr.addr == b->addr.addr && a->mask.addr == b->mask.addr && a->gw.addr == b->gw.addr &&
                       a->dns.addr == b->dns.addr);
}

// The VLANs only, as a set: the same count, and each VLAN of `a` matched by its own VLAN of `b`.
static bool vlans_equal(const netcfg_config_t *a, const netcfg_config_t *b)
{
    bool used[NETCFG_VLANS_MAX] = {false};

    if (a->count != b->count || a->count > NETCFG_VLANS_MAX) {
        return false;
    }
    for (size_t i = 0; i < a->count; i++) {
        size_t j = 0;

        while (j < b->count && (used[j] || !vlan_equal(&a->vlans[i], &b->vlans[j]))) {
            j++;
        }
        if (j == b->count) {
            return false;
        }
        used[j] = true;
    }
    return true;
}

bool netcfg_equal(const netcfg_config_t *a, const netcfg_config_t *b)
{
    return a->trel == b->trel && vlans_equal(a, b);
}

bool netcfg_diff_only_trel(const netcfg_config_t *a, const netcfg_config_t *b)
{
    return a->trel != b->trel && vlans_equal(a, b);
}

/* ---- names ---- */

int netcfg_backbone_index(const netcfg_config_t *cfg)
{
    for (size_t i = 0; i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        if (cfg->vlans[i].roles & NETCFG_ROLE_THREAD_BACKBONE) {
            return (int)i;
        }
    }
    return -1;
}

void netcfg_pick_vlans(const netcfg_config_t *cfg, int *backbone, int *other, int *admin)
{
    const int bb = netcfg_backbone_index(cfg);
    const int oth = cfg->count == 2 && bb >= 0 ? 1 - bb : -1;
    int adm = -1;

    if (oth >= 0 && (cfg->vlans[oth].roles & NETCFG_ROLE_ADMIN)) {
        adm = oth;
    }
    for (size_t i = 0; adm < 0 && i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        if (cfg->vlans[i].roles & NETCFG_ROLE_ADMIN) {
            adm = (int)i;
        }
    }
    *backbone = bb;
    *other = oth;
    *admin = adm;
}

const char *netcfg_vlan_name(const netcfg_config_t *cfg, size_t index)
{
    if (index >= cfg->count || index >= NETCFG_VLANS_MAX) {
        return NULL;
    }
    if (cfg->count == 1) {
        return NAME_ONLY;
    }
    return (cfg->vlans[index].roles & NETCFG_ROLE_THREAD_BACKBONE) ? NAME_BACKBONE : NAME_OTHER;
}

const char *netcfg_role_iface_name(const netcfg_config_t *cfg, netcfg_roles_t role)
{
    bool on_backbone = false, on_other = false;

    for (size_t i = 0; i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        const netcfg_roles_t roles = cfg->vlans[i].roles;

        if ((roles & role) == 0) {
            continue;
        }
        if (cfg->count == 1) {
            return WHERE_ONLY;
        }
        if (roles & NETCFG_ROLE_THREAD_BACKBONE) {
            on_backbone = true;
        } else {
            on_other = true;
        }
    }
    if (on_backbone && on_other) {
        return WHERE_BOTH;
    }
    return on_backbone ? NAME_BACKBONE : on_other ? NAME_OTHER : WHERE_NONE;
}

const char *netcfg_role_name(netcfg_roles_t one_role)
{
    for (size_t i = 0; i < ROLE_COUNT; i++) {
        if (s_roles[i].role == one_role) {
            return s_roles[i].name;
        }
    }
    return NULL;
}

/* ---- JSON in ---- */

static esp_err_t parse_addr_field(const cJSON *ipv4, const char *key, bool required, const char *field, uint32_t *out,
                                  const char **bad_field)
{
    const cJSON *item = cJSON_GetObjectItemCaseSensitive(ipv4, key);

    if (!item) {
        *out = 0;
        return required ? fail(bad_field, field) : ESP_OK;
    }
    if (!cJSON_IsString(item) || !parse_ipv4(item->valuestring, out)) {
        return fail(bad_field, field);
    }
    return ESP_OK;
}

// "vlan" and "ipv4" of a VLAN entry or of an old-shape section; the roles are left to the caller.
static esp_err_t parse_iface(const cJSON *section, const vlan_fields_t *fields, netcfg_vlan_cfg_t *out, const char **bad_field)
{
    vlan_defaults(out);
    const cJSON *vlan = cJSON_GetObjectItemCaseSensitive(section, KEY_VLAN);

    // Required: a missing key must not silently mean "untagged" (a typo would drop the VLAN).
    if (!cJSON_IsNumber(vlan) || vlan->valuedouble < 0 || vlan->valuedouble > NETCFG_VLAN_MAX ||
            vlan->valuedouble != (double)(int)vlan->valuedouble) {
        return fail(bad_field, fields->vlan);
    }
    out->vlan = (uint16_t)vlan->valueint;
    const cJSON *ipv4 = cJSON_GetObjectItemCaseSensitive(section, KEY_IPV4);
    const cJSON *dhcp = cJSON_IsObject(ipv4) ? cJSON_GetObjectItemCaseSensitive(ipv4, "dhcp") : NULL;

    if (!cJSON_IsBool(dhcp)) {
        return fail(bad_field, fields->ipv4);
    }
    out->dhcp = cJSON_IsTrue(dhcp);
    if (out->dhcp) {
        return ESP_OK;
    }
    uint32_t addr, mask, gw, dns;
    esp_err_t err = parse_addr_field(ipv4, "addr", true, fields->addr, &addr, bad_field);

    if (err == ESP_OK) {
        err = parse_addr_field(ipv4, "mask", true, fields->mask, &mask, bad_field);
    }
    if (err == ESP_OK) {
        err = parse_addr_field(ipv4, "gw", false, fields->gw, &gw, bad_field);
    }
    if (err == ESP_OK) {
        err = parse_addr_field(ipv4, "dns", false, fields->dns, &dns, bad_field);
    }
    if (err != ESP_OK) {
        return err;
    }
    out->addr = from_host(addr);
    out->mask = from_host(mask);
    out->gw = from_host(gw);
    out->dns = from_host(dns);
    return ESP_OK;
}

static netcfg_roles_t role_by_name(const char *name)
{
    for (size_t i = 0; i < ROLE_COUNT; i++) {
        if (strcmp(s_roles[i].name, name) == 0) {
            return s_roles[i].role;
        }
    }
    return 0;
}

// "roles": an array of distinct wire names, case as written; an empty array parses (netcfg_validate refuses it).
static esp_err_t parse_roles(const cJSON *entry, const vlan_fields_t *fields, netcfg_roles_t *out, const char **bad_field)
{
    const cJSON *roles = cJSON_GetObjectItemCaseSensitive(entry, KEY_ROLES);
    const cJSON *item;

    *out = 0;
    if (!cJSON_IsArray(roles)) {
        return fail(bad_field, fields->roles);
    }
    cJSON_ArrayForEach(item, roles) {
        const netcfg_roles_t role = cJSON_IsString(item) ? role_by_name(item->valuestring) : 0;

        if (role == 0 || (*out & role) != 0) {
            return fail(bad_field, fields->roles);
        }
        *out |= role;
    }
    return ESP_OK;
}

// True when every key of `object` is one of the `count` in `keys`.
static bool only_keys(const cJSON *object, const char *const *keys, size_t count)
{
    const cJSON *item;

    cJSON_ArrayForEach(item, object) {
        size_t i = 0;

        while (i < count && strcmp(item->string, keys[i]) != 0) {
            i++;
        }
        if (i == count) {
            return false;
        }
    }
    return true;
}

static bool ip6_mode_by_name(const cJSON *name, netcfg_ip6_mode_t *out)
{
    for (netcfg_ip6_mode_t mode = NETCFG_IP6_SLAAC; cJSON_IsString(name) && netcfg_ip6_mode_name(mode); mode++) {
        if (strcmp(netcfg_ip6_mode_name(mode), name->valuestring) == 0) {
            *out = mode;
            return true;
        }
    }
    return false;
}

// "ipv6" of a VLAN entry, optional: without it `out` stays slaac. Which VLAN may have which mode, and which addresses
// static takes, are netcfg_validate's rules.
static esp_err_t parse_ip6(const cJSON *entry, const vlan_fields_t *fields, netcfg_ip6_cfg_t *out, const char **bad_field)
{
    static const char *const keys[] = {KEY_IPV6_MODE, KEY_IPV6_ADDR};
    const cJSON *ipv6 = cJSON_GetObjectItemCaseSensitive(entry, KEY_IPV6);

    if (!ipv6) {
        return ESP_OK;
    }
    const cJSON *mode = cJSON_IsObject(ipv6) ? cJSON_GetObjectItemCaseSensitive(ipv6, KEY_IPV6_MODE) : NULL;

    if (!mode || !only_keys(ipv6, keys, sizeof(keys) / sizeof(keys[0]))) {
        return fail(bad_field, fields->ipv6);
    }
    if (!ip6_mode_by_name(mode, &out->mode)) {
        return fail(bad_field, fields->ipv6_mode);
    }
    const cJSON *addr = cJSON_GetObjectItemCaseSensitive(ipv6, KEY_IPV6_ADDR);
    const bool wanted = out->mode == NETCFG_IP6_STATIC;

    if (wanted ? !cJSON_IsString(addr) || !netcfg_ip6_addr_parse(addr->valuestring, &out->addr) : addr != NULL) {
        return fail(bad_field, fields->ipv6_addr);
    }
    return ESP_OK;
}

static esp_err_t parse_entry(const cJSON *entry, const vlan_fields_t *fields, netcfg_vlan_cfg_t *out, const char **bad_field)
{
    static const char *const keys[] = {KEY_VLAN, KEY_IPV4, KEY_IPV6, KEY_ROLES};

    if (!cJSON_IsObject(entry) || !only_keys(entry, keys, sizeof(keys) / sizeof(keys[0]))) {
        return fail(bad_field, fields->entry);
    }
    esp_err_t err = parse_iface(entry, fields, out, bad_field);

    if (err == ESP_OK) {
        err = parse_ip6(entry, fields, &out->ip6, bad_field);
    }
    return err == ESP_OK ? parse_roles(entry, fields, &out->roles, bad_field) : err;
}

static esp_err_t parse_new_shape(const cJSON *vlans, netcfg_config_t *out, const char **bad_field)
{
    const int count = cJSON_IsArray(vlans) ? cJSON_GetArraySize(vlans) : 0;
    const cJSON *entry;
    size_t i = 0;

    if (count < 1 || count > NETCFG_VLANS_MAX) {
        return fail(bad_field, FIELD_VLANS);
    }
    cJSON_ArrayForEach(entry, vlans) {
        const esp_err_t err = parse_entry(entry, &s_fields[i], &out->vlans[i], bad_field);

        if (err != ESP_OK) {
            return err;
        }
        i++;
    }
    out->count = (size_t)count;
    return ESP_OK;
}

static esp_err_t parse_section(const cJSON *root, const char *name, netcfg_vlan_cfg_t *out, netcfg_roles_t roles,
                               const char **bad_field)
{
    const cJSON *section = cJSON_GetObjectItemCaseSensitive(root, name);

    if (!cJSON_IsObject(section)) {
        return fail(bad_field, name);
    }
    if (cJSON_GetObjectItemCaseSensitive(section, KEY_IPV6)) { /* refused, not ignored: the old shape cannot set it */
        return fail(bad_field, s_old_fields.ipv6);
    }
    const esp_err_t err = parse_iface(section, &s_old_fields, out, bad_field);

    out->roles = roles;
    return err;
}

// Today's shape, mapped: single is one VLAN with every role; split is mgmt, then thread_bb, with today's split roles.
static esp_err_t parse_old_shape(const cJSON *root, const cJSON *mode, netcfg_config_t *out, const char **bad_field)
{
    if (cJSON_IsString(mode) && strcmp(mode->valuestring, MODE_SINGLE) == 0) {
        out->count = 1;
        return parse_section(root, SECTION_SINGLE, &out->vlans[0], NETCFG_ROLES_ALL, bad_field);
    }
    if (cJSON_IsString(mode) && strcmp(mode->valuestring, MODE_SPLIT) == 0) {
        out->count = 2;
        const esp_err_t err = parse_section(root, SECTION_MGMT, &out->vlans[0], ROLES_SPLIT_MGMT, bad_field);

        return err == ESP_OK ? parse_section(root, SECTION_THREAD_BB, &out->vlans[1], ROLES_SPLIT_BACKBONE, bad_field) : err;
    }
    return fail(bad_field, FIELD_MODE);
}

static esp_err_t parse_trel(const cJSON *root, bool *out, const char **bad_field)
{
    const cJSON *trel = cJSON_GetObjectItemCaseSensitive(root, FIELD_TREL);

    if (!trel) {
        return ESP_OK; /* keeps the value the caller put in *out */
    }
    if (!cJSON_IsBool(trel)) {
        return fail(bad_field, FIELD_TREL);
    }
    *out = cJSON_IsTrue(trel);
    return ESP_OK;
}

// A rule broken by an old-shape config reports today's name: "vlans[1].ipv4.addr" -> "ipv4.addr" (a static suffix).
static void to_old_field(const char **bad_field)
{
    if (!bad_field || !*bad_field || strncmp(*bad_field, VLAN_PREFIX, strlen(VLAN_PREFIX)) != 0) {
        return;
    }
    const char *rest = strstr(*bad_field, "].");

    if (rest) {
        *bad_field = rest + 2;
    }
}

esp_err_t netcfg_from_json(const char *json, netcfg_config_t *out, const char **bad_field)
{
    return netcfg_from_json_over(json, NULL, out, bad_field);
}

esp_err_t netcfg_from_json_over(const char *json, const netcfg_config_t *base, netcfg_config_t *out, const char **bad_field)
{
    const bool trel_default = base ? base->trel : true;

    netcfg_defaults(out);
    out->trel = trel_default;
    if (!json || strnlen(json, NETCFG_JSON_MAX + 1) > NETCFG_JSON_MAX) {
        return fail(bad_field, FIELD_JSON);
    }
    cJSON *root = cJSON_ParseWithOpts(json, NULL, true); /* trailing text is an error */

    if (!cJSON_IsObject(root)) {
        cJSON_Delete(root);
        return fail(bad_field, FIELD_JSON);
    }
    const cJSON *mode = cJSON_GetObjectItemCaseSensitive(root, FIELD_MODE);
    const cJSON *vlans = cJSON_GetObjectItemCaseSensitive(root, FIELD_VLANS);
    const bool old_shape = mode && !vlans;
    esp_err_t err;

    if (cJSON_GetObjectItemCaseSensitive(root, KEY_IPV6)) { /* one level too high: it would have no effect */
        err = fail(bad_field, KEY_IPV6);
    } else if (old_shape) {
        err = parse_old_shape(root, mode, out, bad_field);
    } else if (vlans && !mode) {
        err = parse_new_shape(vlans, out, bad_field);
    } else { /* both, or neither */
        err = fail(bad_field, FIELD_VLANS);
    }
    if (err == ESP_OK) {
        err = parse_trel(root, &out->trel, bad_field);
    }
    cJSON_Delete(root);
    if (err != ESP_OK) {
        return err;
    }
    err = netcfg_validate(out, bad_field);
    if (err != ESP_OK && old_shape) {
        to_old_field(bad_field);
    }
    return err;
}

/* ---- JSON out ---- */

// {"vlan": .., "ipv4": {..}}: an old-shape section, and the start of a new-shape entry.
static cJSON *iface_to_cjson(const netcfg_vlan_cfg_t *vlan)
{
    cJSON *section = cJSON_CreateObject();
    cJSON *ipv4 = cJSON_CreateObject();
    char text[ADDR_TEXT_MAX];

    if (!section || !ipv4) {
        cJSON_Delete(section);
        cJSON_Delete(ipv4);
        return NULL;
    }
    cJSON_AddNumberToObject(section, KEY_VLAN, vlan->vlan);
    cJSON_AddBoolToObject(ipv4, "dhcp", vlan->dhcp);
    if (!vlan->dhcp) {
        format_ipv4(to_host(vlan->addr), text, sizeof(text));
        cJSON_AddStringToObject(ipv4, "addr", text);
        format_ipv4(to_host(vlan->mask), text, sizeof(text));
        cJSON_AddStringToObject(ipv4, "mask", text);
        format_ipv4(to_host(vlan->gw), text, sizeof(text));
        cJSON_AddStringToObject(ipv4, "gw", text);
        format_ipv4(to_host(vlan->dns), text, sizeof(text));
        cJSON_AddStringToObject(ipv4, "dns", text);
    }
    cJSON_AddItemToObject(section, KEY_IPV4, ipv4);
    return section;
}

cJSON *netcfg_roles_to_cjson(netcfg_roles_t roles)
{
    cJSON *list = cJSON_CreateArray();
    bool ok = list != NULL;

    for (size_t i = 0; ok && i < ROLE_COUNT; i++) { /* matrix order */
        if (roles & s_roles[i].role) {
            ok = cJSON_AddItemToArray(list, cJSON_CreateString(s_roles[i].name));
        }
    }
    if (!ok) {
        cJSON_Delete(list);
        return NULL;
    }
    return list;
}

static bool add_ip6(cJSON *entry, const netcfg_ip6_cfg_t *ip6)
{
    cJSON *ipv6 = cJSON_AddObjectToObject(entry, KEY_IPV6);
    const char *mode = netcfg_ip6_mode_name(ip6->mode);

    if (!ipv6 || !mode || !cJSON_AddStringToObject(ipv6, KEY_IPV6_MODE, mode)) {
        return false;
    }
    if (ip6->mode != NETCFG_IP6_STATIC) {
        return true;
    }
    char text[NETCFG_IP6_TEXT_MAX];

    netcfg_ip6_addr_text(&ip6->addr, text);
    return cJSON_AddStringToObject(ipv6, KEY_IPV6_ADDR, text) != NULL;
}

// A new-shape entry. `stored` leaves "ipv6" out of a slaac VLAN; API output always has it.
static cJSON *vlan_to_cjson(const netcfg_vlan_cfg_t *vlan, bool stored)
{
    cJSON *entry = iface_to_cjson(vlan);

    if (entry && !(stored && vlan->ip6.mode == NETCFG_IP6_SLAAC) && !add_ip6(entry, &vlan->ip6)) {
        cJSON_Delete(entry);
        return NULL;
    }
    cJSON *roles = entry ? netcfg_roles_to_cjson(vlan->roles) : NULL;

    if (!roles || !cJSON_AddItemToObject(entry, KEY_ROLES, roles)) {
        cJSON_Delete(roles);
        cJSON_Delete(entry);
        return NULL;
    }
    return entry;
}

// The new shape; `stored` as in vlan_to_cjson.
static cJSON *new_shape_to_cjson(const netcfg_config_t *cfg, bool stored)
{
    cJSON *root = cJSON_CreateObject();
    cJSON *vlans = root ? cJSON_AddArrayToObject(root, FIELD_VLANS) : NULL;
    bool ok = vlans != NULL;

    for (size_t i = 0; ok && i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        cJSON *entry = vlan_to_cjson(&cfg->vlans[i], stored);

        ok = entry && cJSON_AddItemToArray(vlans, entry);
        if (entry && !ok) {
            cJSON_Delete(entry);
        }
    }
    ok = ok && cJSON_AddBoolToObject(root, FIELD_TREL, cfg->trel) != NULL;
    if (!ok) {
        cJSON_Delete(root);
        return NULL;
    }
    return root;
}

cJSON *netcfg_dns_servers_cjson(const char servers[NETCFG_DNS_SLOTS][NETCFG_IP6_TEXT_MAX])
{
    cJSON *list = cJSON_CreateArray();
    bool ok = list != NULL;

    for (size_t i = 0; ok && i < NETCFG_DNS_SLOTS; i++) {
        cJSON *entry = servers[i][0] ? cJSON_CreateString(servers[i]) : cJSON_CreateNull();

        ok = cJSON_AddItemToArray(list, entry);
    }
    if (!ok) {
        cJSON_Delete(list);
        return NULL;
    }
    return list;
}

cJSON *netcfg_config_to_cjson(const netcfg_config_t *cfg)
{
    return new_shape_to_cjson(cfg, false);
}

// Today's writer: {"mode":"single","single":{..},"trel":..} or {"mode":"split","mgmt":{..},"thread_bb":{..},"trel":..}.
// `mgmt` is NULL for single mode.
static cJSON *old_shape_to_cjson(const netcfg_vlan_cfg_t *single_or_bb, const netcfg_vlan_cfg_t *mgmt, bool trel)
{
    cJSON *root = cJSON_CreateObject();
    bool ok = root != NULL;

    if (!ok) {
        return NULL;
    }
    ok = cJSON_AddStringToObject(root, FIELD_MODE, mgmt ? MODE_SPLIT : MODE_SINGLE) != NULL;
    if (!mgmt) {
        ok = ok && cJSON_AddItemToObject(root, SECTION_SINGLE, iface_to_cjson(single_or_bb));
    } else {
        ok = ok && cJSON_AddItemToObject(root, SECTION_MGMT, iface_to_cjson(mgmt)) &&
             cJSON_AddItemToObject(root, SECTION_THREAD_BB, iface_to_cjson(single_or_bb));
    }
    ok = ok && cJSON_AddBoolToObject(root, FIELD_TREL, trel) != NULL;
    if (!ok) {
        cJSON_Delete(root);
        return NULL;
    }
    return root;
}

static char *print(cJSON *root)
{
    char *text = root ? cJSON_PrintUnformatted(root) : NULL;

    cJSON_Delete(root);
    return text;
}

char *netcfg_to_json(const netcfg_config_t *cfg)
{
    return print(netcfg_config_to_cjson(cfg));
}

static const netcfg_vlan_cfg_t *vlan_with_roles(const netcfg_config_t *cfg, netcfg_roles_t roles)
{
    for (size_t i = 0; i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        if (cfg->vlans[i].roles == roles) {
            return &cfg->vlans[i];
        }
    }
    return NULL;
}

static bool all_slaac(const netcfg_config_t *cfg)
{
    for (size_t i = 0; i < cfg->count && i < NETCFG_VLANS_MAX; i++) {
        if (cfg->vlans[i].ip6.mode != NETCFG_IP6_SLAAC) {
            return false;
        }
    }
    return true;
}

char *netcfg_to_stored_json(const netcfg_config_t *cfg)
{
    const bool today = all_slaac(cfg); /* today's shape has no place for an IPv6 mode */

    if (today && cfg->count == 1 && cfg->vlans[0].roles == NETCFG_ROLES_ALL) {
        return print(old_shape_to_cjson(&cfg->vlans[0], NULL, cfg->trel));
    }
    const netcfg_vlan_cfg_t *mgmt = vlan_with_roles(cfg, ROLES_SPLIT_MGMT);
    const netcfg_vlan_cfg_t *backbone = vlan_with_roles(cfg, ROLES_SPLIT_BACKBONE);

    if (today && cfg->count == 2 && mgmt && backbone) {
        return print(old_shape_to_cjson(backbone, mgmt, cfg->trel));
    }
    return print(new_shape_to_cjson(cfg, true));
}
