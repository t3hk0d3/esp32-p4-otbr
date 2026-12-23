idf_component_register(SRCS "test_board_desc.c"
                       REQUIRES board_desc unity log esp_app_format
                       WHOLE_ARCHIVE)
