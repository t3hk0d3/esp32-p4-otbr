idf_component_register(SRCS "test_scope.c" "test_creds.c" "test_sessions.c" "test_throttle.c" "fake_ops.c"
                       REQUIRES auth unity
                       PRIV_REQUIRES mbedtls
                       WHOLE_ARCHIVE)
