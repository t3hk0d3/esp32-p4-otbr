idf_component_register(SRCS "test_scope.c" "test_creds.c" "test_sessions.c" "test_throttle.c" "test_core.c"
                            "test_store_nvs.c" "test_random.c" "test_kdf.c" "fake_ops.c"
                       REQUIRES auth unity
                       PRIV_REQUIRES mbedtls nvs_flash esp_partition
                       WHOLE_ARCHIVE)
# test_sessions.c makes the hashing fail; test_core.c counts the password checks and acts while one runs.
target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=auth_sha256" "-Wl,--wrap=auth_password_verify"
                      "-Wl,--wrap=auth_password_derive")
