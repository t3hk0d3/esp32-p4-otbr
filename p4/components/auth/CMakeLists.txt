# The core files and the NVS store are host-tested; the rest needs the board and is added for the target only.
set(srcs "scope.c" "creds.c" "sessions.c" "throttle.c" "tokens.c" "conns.c" "core.c" "store.c" "store_nvs.c" "random.c" "kdf.c")

if(IDF_TARGET STREQUAL "linux")
    idf_component_register(SRCS ${srcs}
                           INCLUDE_DIRS "include" "."
                           REQUIRES http_parser
                           PRIV_REQUIRES mbedtls nvs_flash)
    return()
endif()

idf_component_register(SRCS ${srcs} "gate.c" "console.c" "kdf_engine.c"
                       INCLUDE_DIRS "include"
                       PRIV_INCLUDE_DIRS "."
                       REQUIRES http_parser esp_http_server
                       PRIV_REQUIRES mbedtls nvs_flash board_cores bootloader_support console esp_hw_support esp_timer freertos lwip timesync)
