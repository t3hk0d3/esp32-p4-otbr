if(IDF_TARGET STREQUAL "linux")
    # Host tests cover the pure files: configuration, policy, confirm-or-revert state machine, VLAN frame demux, multicast group
    # table, DNS packet filter (in rust_core), IPv6 rules (modes, static address, DNS slots).
    idf_component_register(SRCS "config.c" "policy.c" "trial.c" "vlan_frame.c" "isolation.c" "mdns_rules.c" "mcast_table.c" "rust_layout.c" "ip6_rules.c"
                           INCLUDE_DIRS "include" "."
                           REQUIRES esp_netif
                           PRIV_REQUIRES rust_core)
    return()
endif()

idf_component_register(SRCS "config.c" "policy.c" "trial.c" "vlan_frame.c" "isolation.c" "mdns_rules.c" "mcast_table.c" "rust_layout.c" "netcfg.c" "ifaces.c" "vlan_glue.c" "ip6_hooks.c" "mdns_filter.c" "mdns_tx_filter.c" "mcast_glue.c"
                              "console.c" "ip6_rules.c" "dns_glue.c"
                       INCLUDE_DIRS "include"
                       PRIV_INCLUDE_DIRS "."
                       REQUIRES esp_eth esp_netif esp_http_server
                       PRIV_REQUIRES board_cores mdns nvs_flash esp_timer esp_event esp_system lwip console log reboot_gate rust_core)

# --wrap=udp_recv puts mdns_filter.c in front of the receive callback of the mDNS library (own announcements, spec 5.13); -u pulls
# its archive member in, nothing else references it.
# --wrap=mdns_priv_netif_get_other_interface and --wrap=mdns_priv_pcb_set_duplicate (mdns_filter.c) keep the library from
# switching a VLAN off as a duplicate of the other one.
# --wrap=mdns_priv_if_write puts mdns_tx_filter.c in front of the mDNS library's send function (records per VLAN), -u as above.
# --wrap=esp_netif_get_dns_info keeps an advertised DNS server a fallback for lookups of Thread devices (dns_glue.c).
# The prebuilt libopenthread_br.a defines lwip_hook_ip6_input and lwip_hook_ip6_route; ip6_hooks.c chains them (spec 5.13).
# INTERFACE link options reach the final link; idf_build_set_property(LINK_OPTIONS) after project() would not.
target_link_libraries(${COMPONENT_LIB} INTERFACE "-Wl,--wrap=lwip_hook_ip6_input" "-Wl,--wrap=lwip_hook_ip6_route" "-Wl,--wrap=udp_recv" "-Wl,-u,__wrap_udp_recv"
                      "-Wl,--wrap=mdns_priv_netif_get_other_interface" "-Wl,--wrap=mdns_priv_pcb_set_duplicate"
                      "-Wl,--wrap=mdns_priv_if_write" "-Wl,-u,__wrap_mdns_priv_if_write" "-Wl,--wrap=esp_netif_get_dns_info")
