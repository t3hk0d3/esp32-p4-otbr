cmake_minimum_required(VERSION 3.16)

set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/.." "${CMAKE_CURRENT_LIST_DIR}/../../diag"
                         "${CMAKE_CURRENT_LIST_DIR}/../../routing" "${CMAKE_CURRENT_LIST_DIR}/../../zigbee"
                         "${CMAKE_CURRENT_LIST_DIR}/../../self_update" # device_api (update_json.c)
                         "${CMAKE_CURRENT_LIST_DIR}/../../logging" # device_api (logging_json.c)
                         "${CMAKE_CURRENT_LIST_DIR}/../../timesync" # device_api (time_json.c)
                         "${CMAKE_CURRENT_LIST_DIR}/../../usbip" # device_api (usbip_json.c)
                         "${CMAKE_CURRENT_LIST_DIR}/../../usb_port" # device_api (usb_json.c)
                         "${CMAKE_CURRENT_LIST_DIR}/../../device_api" "${CMAKE_CURRENT_LIST_DIR}/../../br_core"
                         "${CMAKE_CURRENT_LIST_DIR}/../../rcp_sync"
                         "${CMAKE_CURRENT_LIST_DIR}/../../netnames" "${CMAKE_CURRENT_LIST_DIR}/../../netcfg"
                         "${CMAKE_CURRENT_LIST_DIR}/../../radio_mux" "${CMAKE_CURRENT_LIST_DIR}/../../rcp_proxy"
                         "${CMAKE_CURRENT_LIST_DIR}/../../auth" # device_api (auth_json.c)
                         "${CMAKE_CURRENT_LIST_DIR}/../../../../common/rcp_sync_proto")
list(APPEND EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../../../../common/radio_board")
list(APPEND EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../../board_header")
list(APPEND EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../../rust_core") # netcfg
set(COMPONENTS main)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../../../../tools/version.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../../../../tools/test_build.cmake)
idf_build_set_property(COMPILE_DEFINITIONS "OTBR_RADIO_CHIP_ESP32C6=1" APPEND)
project(test_metrics)
