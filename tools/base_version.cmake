# Sets PROJECT_VER for the frozen C6 updater (the "C6 base image") to base-<8 hex>, content-addressed:
# a SHA-1 over exactly the inputs that define the base image, so it does not depend on the build time, the git
# commit or the dirty state. The P4 embeds the same string as radio_base_version.txt; the updater reports it in
# HELLO (esp_app_desc_t.version), and a different string makes the P4 run the ROM recovery (rewrites the C6
# bootloader and partition table), so it must change only when the base image really changes.
# Inputs: the radio chip (IDF_TARGET), radio_updater/main/*, common/rcp_sync_proto/*, common/radio_board/* (without
# host tests and build output) except the other chips' facts headers, radio_updater/sdkconfig.defaults and the chip's
# sdkconfig.defaults.<IDF_TARGET> when it exists, and the IDF minor release recorded in IDF_VERSION. Each radio chip has
# its own base version (spec 3.7): of the facts headers common/radio_board/radio_<chip>.h only the chip's own is an
# input, so editing the C5's facts never changes the C6 base, and the reverse.
# Of IDF_VERSION only v<major>.<minor> counts: it must read v<major>.<minor>[.<patch>], and the manifest holds the
# SHA-1 of the line "v<major>.<minor>" under the file's name, so an IDF patch release keeps the base version.
# Deliberately only tracked inputs: a local menuconfig edit of the generated sdkconfig does not change the version.
# Include from radio_updater/CMakeLists.txt before project(). Every input is a configure dependency.
set(_bv_root "${CMAKE_CURRENT_LIST_DIR}/..")
if("${IDF_TARGET}" STREQUAL "")
    message(FATAL_ERROR "base_version.cmake: IDF_TARGET (the radio chip) is not set")
endif()

set(_bv_files "")
foreach(_bv_dir IN ITEMS radio_updater/main common/rcp_sync_proto common/radio_board)
    file(GLOB_RECURSE _bv_found CONFIGURE_DEPENDS RELATIVE "${_bv_root}" "${_bv_root}/${_bv_dir}/*")
    list(APPEND _bv_files ${_bv_found})
endforeach()
# Another chip's facts header never reaches this chip's updater (radio_board.h includes exactly one): not an input.
list(FILTER _bv_files EXCLUDE REGEX "^common/radio_board/radio_esp32[^/]*\\.h$")
list(APPEND _bv_files radio_updater/CMakeLists.txt radio_updater/sdkconfig.defaults IDF_VERSION)
# The chip's own facts header (radio_board.h fails the build without it, so it is not checked here).
file(GLOB _bv_found CONFIGURE_DEPENDS RELATIVE "${_bv_root}" "${_bv_root}/common/radio_board/radio_${IDF_TARGET}.h")
list(APPEND _bv_files ${_bv_found})
# The chip's own defaults, globbed so that adding the file later re-runs CMake (only that exact name: another chip's
# defaults are not an input).
file(GLOB _bv_found CONFIGURE_DEPENDS RELATIVE "${_bv_root}" "${_bv_root}/radio_updater/sdkconfig.defaults.${IDF_TARGET}")
list(APPEND _bv_files ${_bv_found})
# Editor and OS junk in the input directories is not an input.
list(FILTER _bv_files EXCLUDE REGEX "(\\.swp|\\.swo|~|\\.bak|\\.tmp|\\.DS_Store|\\.orig)$|(^|/)(\\.#|#)[^/]*$")
list(FILTER _bv_files EXCLUDE REGEX "(^|/)(test_host|build|managed_components|__pycache__)/")
list(SORT _bv_files)
list(REMOVE_DUPLICATES _bv_files)

set(_bv_manifest "radio_chip ${IDF_TARGET}\n")
foreach(_bv_file IN LISTS _bv_files)
    if(_bv_file STREQUAL "IDF_VERSION")
        file(READ "${_bv_root}/${_bv_file}" _bv_idf)
        if(NOT _bv_idf MATCHES "^(v[0-9]+\\.[0-9]+)(\\.[0-9]+)?[\r\n]*$")
            message(FATAL_ERROR "base_version.cmake: IDF_VERSION is not v<major>.<minor>[.<patch>]: ${_bv_idf}")
        endif()
        string(SHA1 _bv_sha "${CMAKE_MATCH_1}\n")
    else()
        file(SHA1 "${_bv_root}/${_bv_file}" _bv_sha)
    endif()
    string(APPEND _bv_manifest "${_bv_file} ${_bv_sha}\n")
    # configure_file() registers the input as a configure dependency without clashing with the entries that ESP-IDF
    # adds for its own files (CMakeLists.txt, the partition table); the copy itself is never used.
    configure_file("${_bv_root}/${_bv_file}" "${CMAKE_BINARY_DIR}/base_version_inputs/${_bv_file}" COPYONLY)
endforeach()
string(SHA1 _bv_digest "${_bv_manifest}")
string(SUBSTRING "${_bv_digest}" 0 8 _bv_short)
set(PROJECT_VER "base-${_bv_short}")
