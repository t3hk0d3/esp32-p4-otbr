idf_component_register(SRCS "../../test_host/main/test_rcp_sync.c" "../../test_host/main/test_recovery.c" "../../test_host/main/test_rom_plan.c" "../../test_host/main/test_log_ring.c" "../../test_host/main/test_log_limiter.c" "../../test_host/main/test_uart_handoff.c" "../../test_host/main/test_radio_facts.c"
                       REQUIRES rcp_sync rcp_sync_proto unity
                       WHOLE_ARCHIVE)
target_include_directories(${COMPONENT_LIB} PRIVATE "${CMAKE_CURRENT_LIST_DIR}/../../../../../common/radio_board")
