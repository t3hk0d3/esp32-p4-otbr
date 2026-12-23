# The core files are pure and host-tested; what needs the board is added for the target only.
set(core_srcs "scope.c" "creds.c" "sessions.c" "throttle.c" "tokens.c" "conns.c" "core.c")

if(IDF_TARGET STREQUAL "linux")
    idf_component_register(SRCS ${core_srcs}
                           INCLUDE_DIRS "include" "."
                           REQUIRES http_parser
                           PRIV_REQUIRES mbedtls)
    return()
endif()

idf_component_register(SRCS ${core_srcs}
                       INCLUDE_DIRS "include"
                       PRIV_INCLUDE_DIRS "."
                       REQUIRES http_parser
                       PRIV_REQUIRES mbedtls)
