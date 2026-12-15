cmake_minimum_required(VERSION 3.22)

set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../common/rcp_sync_proto" "${CMAKE_CURRENT_LIST_DIR}/../common/radio_board"
                         "${CMAKE_CURRENT_LIST_DIR}/../common/board_cores"
                         # esp_ot_br_server includes protocol_examples_common.h. Taken from the IDF tree here, not as a
                         # manifest path dependency: dependencies.lock would record that path relative to this machine.
                         "$ENV{IDF_PATH}/examples/common_components/protocol_examples_common")
include($ENV{IDF_PATH}/tools/cmake/project.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/version.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/test_build.cmake)
# OTBR_BOARD_ID and OTBR_CHIP_ID (the firmware target) as C macros; make build and tools/build_all.sh pass them.
include(${CMAKE_CURRENT_LIST_DIR}/../tools/target.cmake)
# OpenThread reaches its radio through the radio mux: a generated copy of IDF's openthread component (EXTRA_COMPONENT_DIRS).
include(${CMAKE_CURRENT_LIST_DIR}/../tools/ot_radio_port.cmake)
# P4 v3.x L1 D-cache livelock (ESP-IDF issue 19369): a generated copy of IDF's hal with round-robin L1 D-cache arbitration.
include(${CMAKE_CURRENT_LIST_DIR}/../tools/cache_arbitration_patch.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/radio_updater_images.cmake)
# Trim the build to main and what it depends on; later tasks add components to main's REQUIRES.
idf_build_set_property(MINIMAL_BUILD ON)
project(p4)

# --- C6 images carried by the P4 (spec 4.2, 5.1, 5.5) ---
# The C6 projects are built first by tools/build_all.sh. Their outputs are staged into the P4
# build tree at configure time; configure_file() registers each source as a configure dependency,
# so a rebuilt C6 image re-runs CMake and refreshes everything below.
# C6 base image: embedded in the P4 app (see main/radio_base_image.h).
set(c6_stage "${CMAKE_BINARY_DIR}/c6_images")
# The base image of the board's radio chip (OTBR_RADIO_CHIP, from tools/target.cmake).
radio_updater_stage("${OTBR_RADIO_CHIP}" "${c6_stage}" radio_updater_version)
set(c6_version_file "${c6_stage}/radio_base_version.txt")
set(c6_version_old "")
if(EXISTS "${c6_version_file}")
    file(READ "${c6_version_file}" c6_version_old)
endif()
if(NOT c6_version_old STREQUAL radio_updater_version)  # leave the file alone when unchanged
    file(WRITE "${c6_version_file}" "${radio_updater_version}")
endif()

# The RCP firmware is not part of the P4 image (R14): it is pushed to the C6 on request. The web UI -> web_0.
# The web UI (p4/web, built by Vite into dist/ui) is staged gzipped by tools/pack_web.py; the web server sends the .gz
# files with Content-Encoding: gzip. The image holds ui/... and nothing else.
set(web_app_dir "${CMAKE_CURRENT_LIST_DIR}/web")
set(web_stage "${CMAKE_BINARY_DIR}/web_ui")
idf_build_get_property(python PYTHON)

set(node_major 0)  # a missing node leaves it 0; execute_process looks node up on PATH on every configure
execute_process(COMMAND node -p "process.versions.node.split('.')[0]"
    OUTPUT_VARIABLE node_major OUTPUT_STRIP_TRAILING_WHITESPACE ERROR_QUIET)
if(NOT node_major MATCHES "^[0-9]+$" OR node_major LESS 22)
    message(FATAL_ERROR "Node 22 is required to build the web UI (p4/web)")
endif()

# npm ci only when the lockfile is newer than the installed tree, then the Vite build into web/dist/ui.
add_custom_target(web_app
    COMMAND ${CMAKE_COMMAND} -DDIR=${web_app_dir} -P "${CMAKE_CURRENT_LIST_DIR}/web/npm_ci_if_stale.cmake"
    COMMAND npm run build
    WORKING_DIRECTORY "${web_app_dir}"
    COMMENT "Building the web UI (p4/web)"
    VERBATIM)
# The web image is the whole UI: stop before packing when the build left no ui/index.html.
add_custom_target(web_ui
    COMMAND ${CMAKE_COMMAND} -DDIR=${web_app_dir}/dist -P "${CMAKE_CURRENT_LIST_DIR}/web/require_ui_index.cmake"
    COMMAND ${python} "${CMAKE_CURRENT_LIST_DIR}/../tools/pack_web.py" "${web_app_dir}/dist" "${web_stage}"
    COMMENT "Packing the web UI"
    VERBATIM)
add_dependencies(web_ui web_app)
spiffs_create_partition_image(web_0 "${web_stage}" FLASH_IN_PROJECT)
add_dependencies(spiffs_web_0_bin web_ui)
