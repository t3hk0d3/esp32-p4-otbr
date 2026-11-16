# Pure: the descriptor type and its check run unchanged in the host test.
idf_component_register(SRCS "board_desc.c"
                       INCLUDE_DIRS "include"
                       PRIV_REQUIRES esp_app_format log)
