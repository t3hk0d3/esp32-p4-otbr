//! `netcfg_dns.h`. The sizes, offsets and values asserted here are asserted for C in `netcfg/rust_layout.c`.

use core::ffi::{c_char, c_uint, c_void};
use core::mem::{offset_of, size_of};
use core::{ptr, slice};

use rust_core_logic::netcfg::dns::{self, Entry, Outcome, Section};

/// `netcfg_dns_entry_t`
#[repr(C)]
pub struct NetcfgDnsEntry {
    section: c_uint,
    rtype: u16,
    name: *const c_char,
    target: *const c_char,
    addr: *const u8,
    addr_len: usize,
}

const WORD: usize = size_of::<usize>();
const _: () = {
    assert!(size_of::<c_uint>() == 4);
    assert!(offset_of!(NetcfgDnsEntry, section) == 0);
    assert!(offset_of!(NetcfgDnsEntry, rtype) == 4);
    assert!(offset_of!(NetcfgDnsEntry, name) == 8);
    assert!(offset_of!(NetcfgDnsEntry, target) == 8 + WORD);
    assert!(offset_of!(NetcfgDnsEntry, addr) == 8 + 2 * WORD);
    assert!(offset_of!(NetcfgDnsEntry, addr_len) == 8 + 3 * WORD);
    assert!(size_of::<NetcfgDnsEntry>() == 8 + 4 * WORD);
};

/// `netcfg_dns_stats_t`
#[repr(C)]
pub struct NetcfgDnsStats {
    removed: [u16; 4],
    left_out: u16,
}

const _: () = {
    assert!(offset_of!(NetcfgDnsStats, removed) == 0);
    assert!(offset_of!(NetcfgDnsStats, left_out) == 8);
    assert!(size_of::<NetcfgDnsStats>() == 10);
};

/// `netcfg_dns_keep_fn`
type KeepFn = unsafe extern "C" fn(*const NetcfgDnsEntry, *mut c_void) -> bool;

/// `netcfg_dns_section_t`
const fn section_number(section: Section) -> c_uint {
    match section {
        Section::Question => 0,
        Section::Answer => 1,
        Section::Authority => 2,
        Section::Additional => 3,
    }
}

/// `netcfg_dns_result_t`
const fn result_number(outcome: Outcome) -> c_uint {
    match outcome {
        Outcome::Unchanged => 0,
        Outcome::Rewritten => 1,
        Outcome::Empty => 2,
        Outcome::Malformed => 3,
    }
}

/// # Safety
/// The contract of `netcfg_dns_filter` in netcfg_dns.h: `input` is readable for `in_len` bytes; `out` is initialised
/// memory, writable for `out_cap` bytes, and does not overlap `input`; `out_len` can be written; `stats` can be written or
/// is NULL. A NULL `input` or `out` counts as empty. `keep` stores no pointer of its entry and changes neither buffer.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn netcfg_dns_filter(
    input: *const u8,
    in_len: usize,
    out: *mut u8,
    out_cap: usize,
    out_len: *mut usize,
    keep: KeepFn,
    ctx: *mut c_void,
    stats: *mut NetcfgDnsStats,
) -> c_uint {
    let input: &[u8] = if input.is_null() {
        &[]
    } else {
        // SAFETY: readable for `in_len` bytes, and nothing writes to it during the call.
        unsafe { slice::from_raw_parts(input, in_len) }
    };
    let out: &mut [u8] = if out.is_null() {
        &mut []
    } else {
        // SAFETY: writable for `out_cap` bytes, and nothing else uses it during the call.
        unsafe { slice::from_raw_parts_mut(out, out_cap) }
    };

    let filtered = dns::filter(input, out, |entry: &Entry| {
        let entry = NetcfgDnsEntry {
            section: section_number(entry.section),
            rtype: entry.rtype,
            name: entry.name.as_ptr().cast(),
            target: entry
                .target
                .map_or(ptr::null(), |text| text.as_ptr().cast()),
            addr: entry.addr.map_or(ptr::null(), <[u8]>::as_ptr),
            addr_len: entry.addr.map_or(0, <[u8]>::len),
        };
        // SAFETY: the entry, its texts (each ends with a NUL) and its address live until the callback returns.
        unsafe { keep(&entry, ctx) }
    });

    if filtered.outcome == Outcome::Rewritten {
        // SAFETY: `out_len` can be written.
        unsafe { out_len.write(filtered.len) };
    }
    if !stats.is_null() {
        // SAFETY: not NULL, so it can be written.
        unsafe {
            stats.write(NetcfgDnsStats {
                removed: filtered.stats.removed,
                left_out: filtered.stats.left_out,
            });
        }
    }
    result_number(filtered.outcome)
}
