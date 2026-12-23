# The radio base image from a radio_updater build, for the projects that carry it (p4: ROM recovery; radio_installer:
# the first install through ESP-Hosted). Both must see the same images and the same version, hence one place.
#
# radio_updater_stage(<radio chip> <stage dir> <version out var>)
#   Stages the radio_updater build of <radio chip> (p4: its board's OTBR_RADIO_CHIP; radio_installer: its own
#   IDF_TARGET), whose build dir comes from tools/targets.py radio-build. Fails the configure step when that build does
#   not exist (tools/build_all.sh builds it first). Copies its bootloader, partition table and app
#   (<short>_updater.bin) to <stage dir>/c6_bootloader.bin, c6_partition_table.bin and c6_updater.bin (the names the
#   embedding code links against, whatever the chip), and sets <version out var> to the updater's project_version (the
#   content-addressed base version, tools/base_version.cmake). configure_file() registers each source as a configure
#   dependency, so a rebuilt updater re-runs CMake.
include(${CMAKE_CURRENT_LIST_DIR}/radio_chip.cmake)

function(radio_updater_stage radio_chip stage_dir version_var)
    radio_chip_build(radio_updater "${radio_chip}" build short)
    set(inputs
        "${build}/bootloader/bootloader.bin"
        "${build}/partition_table/partition-table.bin"
        "${build}/${short}_updater.bin"
        "${build}/project_description.json")
    foreach(input IN LISTS inputs)
        if(NOT EXISTS "${input}")
            # Also make CMake re-check once the file appears.
            set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${input}")
            message(FATAL_ERROR "Missing ${radio_chip} radio_updater build output: ${input}\n"
                                "Build the radio projects first: run make build (tools/build_all.sh)")
        endif()
    endforeach()
    configure_file("${build}/bootloader/bootloader.bin" "${stage_dir}/c6_bootloader.bin" COPYONLY)
    configure_file("${build}/partition_table/partition-table.bin" "${stage_dir}/c6_partition_table.bin" COPYONLY)
    configure_file("${build}/${short}_updater.bin" "${stage_dir}/c6_updater.bin" COPYONLY)
    file(READ "${build}/project_description.json" description)
    string(JSON version GET "${description}" project_version)
    set(${version_var} "${version}" PARENT_SCOPE)
endfunction()
