if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the pure source.
    idf_component_register(SRCS "reboot_gate_core.c"
                           INCLUDE_DIRS "include")
    return()
endif()

idf_component_register(SRCS "reboot_gate.c" "reboot_gate_core.c"
                       INCLUDE_DIRS "include"
                       PRIV_REQUIRES app_update esp_timer esp_system log)
