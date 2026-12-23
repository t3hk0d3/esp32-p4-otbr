idf_component_register(SRCS "test_scope.c" "test_creds.c"
                       REQUIRES auth unity
                       PRIV_REQUIRES mbedtls
                       WHOLE_ARCHIVE)
