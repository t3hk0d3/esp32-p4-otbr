# Derived from ESP-IDF v6.1.1 examples/openthread/ot_rcp (IDF_VERSION v6.1.1).
# Changes against the example: SPI host link and pins from common/radio_board, custom 4 MB
# partition table, project versioning (PROJECT_VER becomes the app descriptor version).
cmake_minimum_required(VERSION 3.22)

set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../common/radio_board")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/version.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/test_build.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/radio_chip.cmake)
# The app name is the radio's short name plus the role (c6_rcp, c5_rcp); it fails for a target that is not a radio chip.
radio_chip_build(radio_rcp "${IDF_TARGET}" _ radio_short)
# "Trim" the build. Include the minimal set of components, main, and anything it depends on.
idf_build_set_property(MINIMAL_BUILD ON)
project(${radio_short}_rcp)

