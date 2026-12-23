if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the pure source.
    idf_component_register(SRCS "supervisor_core.c"
                           INCLUDE_DIRS "include")
    return()
endif()

idf_component_register(SRCS "supervisor.c" "supervisor_core.c"
                       INCLUDE_DIRS "include"
                       PRIV_REQUIRES board_cores br_core esp_ot_br_server esp_http_server openthread esp_system freertos log
                                     lwip esp_timer)
