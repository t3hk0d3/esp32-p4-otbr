//! The C entry points of `rust_core_logic`, one module per C header.
#![no_std]

use rust_core_logic as _;

/// Needed to link. `check_archive.sh` fails the build when the P4 library can reach it.
#[panic_handler]
fn panic(_info: &core::panic::PanicInfo) -> ! {
    unsafe extern "C" {
        safe fn abort() -> !;
    }
    abort()
}
