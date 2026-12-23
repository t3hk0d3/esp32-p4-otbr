# Where a radio project is built for a radio chip, from tools/targets.py radio-build (nothing else spells those paths).
# Include after ESP-IDF's project.cmake (it uses the PYTHON build property).
#
# radio_chip_build(<project> <radio chip> <build dir out var> <short name out var>)
#   Sets <build dir out var> to the absolute build dir of <project> (radio_rcp, radio_updater, radio_installer) for
#   <radio chip> and <short name out var> to the chip's short name (c6, c5). Fails the configure step for a radio chip
#   that is not in the registry's radios, which also catches a radio project configured without -DIDF_TARGET (ESP-IDF
#   then picks esp32): build it with make build or tools/build_all.sh.
set(_radio_chip_root "${CMAKE_CURRENT_LIST_DIR}/..")

function(radio_chip_build project radio_chip dir_var short_var)
    idf_build_get_property(python PYTHON)
    execute_process(
        COMMAND "${python}" "${_radio_chip_root}/tools/targets.py" radio-build "${project}" "${radio_chip}"
        RESULT_VARIABLE result
        OUTPUT_VARIABLE info
        ERROR_VARIABLE error)
    if(NOT result EQUAL 0)
        message(FATAL_ERROR "radio_chip.cmake: no ${project} build for radio chip '${radio_chip}': ${error}"
                            "Build the radio projects with make build (tools/build_all.sh), which passes -DIDF_TARGET")
    endif()
    string(REGEX MATCH "(^|\n)build_dir=([^\n]*)" _ "${info}")
    set(build_dir "${CMAKE_MATCH_2}")
    string(REGEX MATCH "(^|\n)short=([^\n]*)" _ "${info}")
    set(${dir_var} "${_radio_chip_root}/${build_dir}" PARENT_SCOPE)
    set(${short_var} "${CMAKE_MATCH_2}" PARENT_SCOPE)
endfunction()
