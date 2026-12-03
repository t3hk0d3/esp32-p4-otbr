idf_component_register(SRCS "test_usb_port.c" "test_watch.c"
                       REQUIRES usb_port unity log nvs_flash
                       WHOLE_ARCHIVE)
