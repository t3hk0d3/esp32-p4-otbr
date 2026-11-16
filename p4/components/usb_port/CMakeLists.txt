if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the pure source.
    idf_component_register(SRCS "usb_port_core.c"
                           INCLUDE_DIRS "include"
                           PRIV_REQUIRES log nvs_flash)
    return()
endif()

# usb_port.h names usb_host_config_t, so espressif__usb is public. esp_hal_usb gives the DWC LL (usb_port.c).
idf_component_register(SRCS "usb_port_core.c" "usb_port.c"
                       INCLUDE_DIRS "include"
                       REQUIRES espressif__usb
                       PRIV_REQUIRES esp_hal_usb freertos log nvs_flash soc)
