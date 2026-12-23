if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the pure decisions.
    idf_component_register(SRCS "builtin_rcp_core.c"
                           INCLUDE_DIRS "include"
                           REQUIRES radio_mux rcp_sync radio_board)
    return()
endif()

idf_component_register(SRCS "builtin_rcp_core.c" "builtin_rcp.c" "radio.c"
                       INCLUDE_DIRS "include"
                       REQUIRES radio_mux rcp_sync radio_board radio_hosted
                       PRIV_REQUIRES esp_driver_gpio freertos log nvs_flash)
# The C6 pins (board.h) live in main; included by path, as rcp_sync and radio_mux do.
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../main")
