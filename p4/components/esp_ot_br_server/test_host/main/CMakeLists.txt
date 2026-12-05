idf_component_register(SRCS "test_br_guard.c" "test_web_route.c"
                       REQUIRES esp_ot_br_server unity
                       WHOLE_ARCHIVE)
