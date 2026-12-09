idf_component_register(SRCS "../../test_host/main/test_attach.c" "../../test_host/main/test_core.c" "../../test_host/main/test_detect.c" "../../test_host/main/test_hdlc.c" "../../test_host/main/test_pool.c" "../../test_host/main/test_spi.c"
                            "../../test_host/main/test_proxy_settings.c" "../../test_host/main/test_spinel_uint.c" "../../test_host/main/test_recovery.c"
                            "../../test_host/main/test_registry.c" "../../test_host/main/test_orch.c" "../../test_host/main/test_usb_slots.c" "../../test_host/main/test_uart.c"
                       REQUIRES radio_mux unity
                       WHOLE_ARCHIVE)
