# The firmware's own Rust code (STYLEGUIDE.md, "Rust"): tools/build.sh builds it with cargo into <build>/rust_core, and a
# C component that hands work to it names rust_core in PRIV_REQUIRES. This component requires no other one.
# The C headers whose functions the library defines; check_archive.sh refuses any other export. Paths from here.
set(RUST_CORE_HEADERS "../netcfg/include/netcfg_dns.h")

idf_component_register()

set(rust_core_out "${CMAKE_BINARY_DIR}/rust_core")
set(rust_core_lib "${rust_core_out}/librust_core.a")
set(rust_core_archive_steps "${CMAKE_CURRENT_LIST_DIR}/../../../tools/rust_archive.sh")
set(rust_core_pin "${CMAKE_CURRENT_LIST_DIR}/../../rust-toolchain.toml")
list(TRANSFORM RUST_CORE_HEADERS PREPEND "${CMAKE_CURRENT_LIST_DIR}/")

# Re-checked on every build: a new or removed source file reconfigures.
file(GLOB_RECURSE rust_core_inputs CONFIGURE_DEPENDS
     "${CMAKE_CURRENT_LIST_DIR}/core/*.rs" "${CMAKE_CURRENT_LIST_DIR}/core/Cargo.toml"
     "${CMAKE_CURRENT_LIST_DIR}/ffi/*.rs" "${CMAKE_CURRENT_LIST_DIR}/ffi/Cargo.toml")

file(MAKE_DIRECTORY "${rust_core_out}")
add_custom_command(
    OUTPUT "${rust_core_lib}"
    COMMAND "${CMAKE_CURRENT_LIST_DIR}/tools/build.sh" "${rust_core_out}" "${IDF_TARGET}" ${RUST_CORE_HEADERS}
    DEPENDS ${rust_core_inputs} "${CMAKE_CURRENT_LIST_DIR}/Cargo.toml" "${CMAKE_CURRENT_LIST_DIR}/Cargo.lock"
            "${CMAKE_CURRENT_LIST_DIR}/tools/build.sh" "${CMAKE_CURRENT_LIST_DIR}/tools/check_archive.sh"
            "${rust_core_archive_steps}" "${rust_core_pin}" ${RUST_CORE_HEADERS} "${CMAKE_CURRENT_LIST_FILE}"
    COMMENT "Building rust_core (${IDF_TARGET})"
    VERBATIM)
add_custom_target(rust_core_staticlib DEPENDS "${rust_core_lib}")

add_prebuilt_library(rust_core_archive "${rust_core_lib}")
add_dependencies(rust_core_archive rust_core_staticlib)
add_dependencies(${COMPONENT_LIB} rust_core_staticlib)
target_link_libraries(${COMPONENT_LIB} INTERFACE rust_core_archive)
