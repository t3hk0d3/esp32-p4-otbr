idf_component_register(SRCS "test_frame.c" "test_rpc.c" "test_session.c"
                       REQUIRES radio_hosted radio_board unity
                       WHOLE_ARCHIVE)
