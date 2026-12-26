if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the pure helpers only (JSON, query parsing, operation arbiter, error mapping).
    idf_component_register(SRCS "json_out.c" "json_err.c" "query.c" "long_op.c" "limits.c" "status_json.c" "names_json.c" "thread_json.c" "console_json.c" "topology.c" "channels_json.c" "zigbee_json.c" "update_json.c" "logging_json.c" "time_json.c" "usbip_json.c" "usb_json.c" "pins_json.c" "router_bans_json.c" "auth_json.c"
                           INCLUDE_DIRS "include" "."
                           PRIV_INCLUDE_DIRS "${CMAKE_CURRENT_LIST_DIR}/../br_core/include" "${CMAKE_CURRENT_LIST_DIR}/../esp_br_http_ota/include"
                           PRIV_REQUIRES auth log mbedtls rcp_sync netnames br_core espressif__cjson routing self_update # routing: routing_types.h (status_json.c)
                                         radio_mux rcp_proxy # channels_json.c
                                         board_header # pins_json.c
                                         zigbee # zigbee_json.c
                                         logging timesync # logging_json.c, time_json.c
                                         usbip usb_port) # usbip_json.c, usb_json.c (the pure sources only on linux)
    return()
endif()

idf_component_register(SRCS "device_api.c" "console_ws.c" "logs_ws.c" "diag_handler.c" "json_out.c" "json_err.c" "query.c" "long_op.c" "limits.c" "status_json.c" "names_json.c" "thread_json.c" "console_json.c" "topology.c" "channels_json.c" "zigbee_json.c" "update_json.c" "logging_json.c" "time_json.c" "usbip_json.c" "usb_json.c" "pins_json.c" "router_bans_json.c" "auth_json.c" "auth_handlers.c"
                       INCLUDE_DIRS "include"
                       PRIV_INCLUDE_DIRS "."
                       REQUIRES esp_http_server
                       PRIV_REQUIRES auth board_cores board_header br_core builtin_rcp mbedtls mesh_scan netcfg netnames ot_console radio_mux rcp_proxy rcp_sync reboot_gate routing zigbee sniffer diag metrics esp_br_http_ota esp_http_client self_update logging timesync usbip usb_port
                                     esp_netif esp_timer esp_partition radio_board app_update esp_app_format esp_system esp_driver_gpio lwip openthread log)
# board.h (test builds only: the C6 reset pin) lives in main, which depends on this component; include it by path.
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../main")

