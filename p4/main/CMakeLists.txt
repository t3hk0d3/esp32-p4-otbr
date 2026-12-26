set(srcs "app_main.c" "board_desc_app.c" "console.c" "eth.c" "storage.c")
if(OTBR_TEST_BUILD)
    list(APPEND srcs "test_cmds.c")
endif()

idf_component_register(SRCS ${srcs}
                       INCLUDE_DIRS "."
                       REQUIRES esp_eth esp_netif esp_event nvs_flash spiffs app_update console espcoredump esp_timer esp_partition logging
                       PRIV_REQUIRES auth board_cores board_desc builtin_rcp netcfg radio_console netnames radio_board esp_ot_br_server esp_br_http_ota rcp_sync br_core sniffer device_api diag metrics mesh_scan routing openthread ot_console radio_mux rcp_proxy reboot_gate supervisor self_update timesync vfs zigbee usbip
                       EMBED_FILES "${CMAKE_BINARY_DIR}/c6_images/c6_bootloader.bin"
                                   "${CMAKE_BINARY_DIR}/c6_images/c6_partition_table.bin"
                                   "${CMAKE_BINARY_DIR}/c6_images/c6_updater.bin"
                                   "${CMAKE_BINARY_DIR}/c6_images/radio_base_version.txt")
# board_desc_app sits in .rodata_custom_desc, which the linker script does not KEEP: keep it by name (ESP-IDF's app
# image format docs, "Adding a Custom Structure to an Application").
target_link_libraries(${COMPONENT_LIB} INTERFACE "-u board_desc_app")
