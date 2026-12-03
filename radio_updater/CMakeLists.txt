cmake_minimum_required(VERSION 3.16)

set(EXTRA_COMPONENT_DIRS
    "${CMAKE_CURRENT_LIST_DIR}/../common/rcp_sync_proto"
    "${CMAKE_CURRENT_LIST_DIR}/../common/radio_board")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/base_version.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/test_build.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/radio_chip.cmake)
# The app name is the radio's short name plus the role (c6_updater, c5_updater); it fails for a target that is not a
# radio chip.
radio_chip_build(radio_updater "${IDF_TARGET}" _ radio_short)
project(${radio_short}_updater)
