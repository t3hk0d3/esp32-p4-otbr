# c6_installer: the one-time C6 app for a factory board. The P4 sends it through the factory ESP-Hosted OTA (radio_hosted);
# the stock bootloader starts it, it writes our bootloader, partition table and updater (embedded below, from the
# c6_updater build), then restarts into the updater. The RCP is uploaded afterwards as usual.
cmake_minimum_required(VERSION 3.22)

set(EXTRA_COMPONENT_DIRS "${CMAKE_CURRENT_LIST_DIR}/../common/radio_board")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/test_build.cmake)
include(${CMAKE_CURRENT_LIST_DIR}/../tools/radio_updater_images.cmake)

# The base image this installer writes (the radio_updater build of its own target), staged where main/CMakeLists.txt
# embeds it. Its version is the installer's: the P4 sends the installer only when that equals its own embedded base
# version.
radio_updater_stage("${IDF_TARGET}" "${CMAKE_BINARY_DIR}/c6_images" PROJECT_VER)

# The app name is the radio's short name plus the role (c6_installer, c5_installer): P4 firmware in the field
# recognises the installer by the project name c6_installer.
radio_chip_build(radio_installer "${IDF_TARGET}" _ radio_short)
idf_build_set_property(MINIMAL_BUILD ON)
project(${radio_short}_installer)
