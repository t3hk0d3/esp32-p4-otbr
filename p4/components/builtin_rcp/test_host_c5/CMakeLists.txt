cmake_minimum_required(VERSION 3.16)

set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/.." "${CMAKE_CURRENT_LIST_DIR}/../../radio_mux"
                         "${CMAKE_CURRENT_LIST_DIR}/../../rcp_sync"
                         "${CMAKE_CURRENT_LIST_DIR}/../../../../common/rcp_sync_proto")
list(APPEND EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../../../../common/radio_board")
list(APPEND EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../../board_header")
set(COMPONENTS main)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../../../../tools/version.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../../../../tools/test_build.cmake)
idf_build_set_property(COMPILE_DEFINITIONS "OTBR_RADIO_CHIP_ESP32C5=1" APPEND)
project(test_builtin_rcp_c5)
