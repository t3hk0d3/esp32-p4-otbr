# versions.txt is read for the board's radio chip (RADIO_SHORT): radio_board.h lives outside this component.
set(radio_board_dir "${CMAKE_CURRENT_LIST_DIR}/../../../common/radio_board")

if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the core and the check state: the HTTP client needs esp_http_client (fake ops there).
    idf_component_register(SRCS "self_update_core.c" "self_update.c"
                           INCLUDE_DIRS "include" ".")
    target_include_directories(${COMPONENT_LIB} PRIVATE "${radio_board_dir}")
    return()
endif()

idf_component_register(SRCS "self_update_core.c" "self_update.c" "self_update_http.c"
                       INCLUDE_DIRS "include" "."
                       REQUIRES esp_http_client
                       PRIV_REQUIRES mbedtls esp_common esp_timer)
target_include_directories(${COMPONENT_LIB} PRIVATE "${radio_board_dir}")
