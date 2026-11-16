idf_component_register(SRCS "../../test_host/main/test_frame.c" "../../test_host/main/test_rpc.c" "../../test_host/main/test_session.c"
                       REQUIRES radio_hosted radio_board unity
                       WHOLE_ARCHIVE)
