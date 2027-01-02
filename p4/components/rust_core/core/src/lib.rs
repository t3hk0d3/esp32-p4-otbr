//! Logic of the P4 firmware's C components, one module per component. It reaches no hardware, allocates nothing and
//! cannot panic; `ffi` gives it to C.
#![no_std]
#![forbid(unsafe_code)]

pub mod netcfg;
