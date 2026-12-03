idf_component_register(SRCS "../../test_host/main/test_json.c" "../../test_host/main/test_query.c" "../../test_host/main/test_long_op.c" "../../test_host/main/test_errors.c" "../../test_host/main/test_status.c" "../../test_host/main/test_limits.c" "../../test_host/main/test_names.c" "../../test_host/main/test_topology.c" "../../test_host/main/test_thread.c" "../../test_host/main/test_console_json.c" "../../test_host/main/test_channels_json.c" "../../test_host/main/test_zigbee_json.c" "../../test_host/main/test_update.c" "../../test_host/main/test_logging_json.c" "../../test_host/main/test_time_json.c" "../../test_host/main/test_usbip_json.c" "../../test_host/main/test_usb_json.c"
                       REQUIRES device_api rcp_sync unity espressif__cjson netnames radio_mux rcp_proxy zigbee self_update logging timesync usbip usb_port
                       WHOLE_ARCHIVE)
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../../br_core/include"
                           "${CMAKE_CURRENT_LIST_DIR}/../../../esp_br_http_ota/include"
                           "${CMAKE_CURRENT_LIST_DIR}/../../../routing")
