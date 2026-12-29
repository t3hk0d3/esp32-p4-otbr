idf_component_register(SRCS "../../test_host/main/test_mode_fsm.c" "../../test_host/main/test_leader.c" "../../test_host/main/test_trel_peers.c" "../../test_host/main/test_vendor_info.c" "../../test_host/main/test_otbr_probe.c" "../../test_host/main/test_ot_log_map.c" "../../test_host/main/test_router_ban.c" "../../test_host/main/test_trel_gate.c"
                       REQUIRES br_core radio_mux unity
                       WHOLE_ARCHIVE)
