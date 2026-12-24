idf_component_register(SRCS "test_json.c" "test_query.c" "test_long_op.c" "test_errors.c" "test_status.c" "test_limits.c" "test_names.c" "test_topology.c" "test_thread.c" "test_console_json.c" "test_channels_json.c" "test_zigbee_json.c" "test_update.c" "test_logging_json.c" "test_time_json.c" "test_usbip_json.c" "test_usb_json.c" "test_pins_json.c" "test_router_bans_json.c" "test_auth_json.c"
                       REQUIRES device_api rcp_sync unity espressif__cjson netnames board_header radio_mux rcp_proxy zigbee self_update logging timesync usbip usb_port auth
                       WHOLE_ARCHIVE)
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../../br_core/include"
                           "${CMAKE_CURRENT_LIST_DIR}/../../../esp_br_http_ota/include"
                           "${CMAKE_CURRENT_LIST_DIR}/../../../routing" "${CMAKE_CURRENT_LIST_DIR}/../../../board_header")
