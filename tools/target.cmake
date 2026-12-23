# Turns the CMake variables OTBR_BOARD_ID, OTBR_CHIP_ID, OTBR_RADIO_CHIP and OTBR_USB_FULL_SPEED into C macros for all
# components: the ids and the radio chip as string macros, OTBR_RADIO_CHIP_ESP32C6=1 or OTBR_RADIO_CHIP_ESP32C5=1 for
# the radio chip, and OTBR_USB_FULL_SPEED as 0 or 1. Include from p4's top-level CMakeLists.txt after IDF's
# project.cmake and before project().
# tools/build_all.sh passes all four on every run (from tools/targets.py), and so does the Makefile through it; the
# configure step fails without them, so a build never carries an unnamed target.
foreach(_target_var OTBR_BOARD_ID OTBR_CHIP_ID OTBR_RADIO_CHIP OTBR_USB_FULL_SPEED)
    if("${${_target_var}}" STREQUAL "")
        message(FATAL_ERROR "target.cmake: ${_target_var} is not set; build with make build or tools/build_all.sh")
    endif()
endforeach()
foreach(_target_var OTBR_BOARD_ID OTBR_CHIP_ID OTBR_RADIO_CHIP)
    idf_build_set_property(COMPILE_DEFINITIONS "${_target_var}=\"${${_target_var}}\"" APPEND)
endforeach()
if("${OTBR_RADIO_CHIP}" STREQUAL "esp32c6")
    idf_build_set_property(COMPILE_DEFINITIONS "OTBR_RADIO_CHIP_ESP32C6=1" APPEND)
elseif("${OTBR_RADIO_CHIP}" STREQUAL "esp32c5")
    idf_build_set_property(COMPILE_DEFINITIONS "OTBR_RADIO_CHIP_ESP32C5=1" APPEND)
else()
    message(FATAL_ERROR "target.cmake: OTBR_RADIO_CHIP '${OTBR_RADIO_CHIP}' is neither esp32c6 nor esp32c5")
endif()
idf_build_set_property(COMPILE_DEFINITIONS "OTBR_USB_FULL_SPEED=${OTBR_USB_FULL_SPEED}" APPEND)
