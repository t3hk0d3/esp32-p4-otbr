idf_component_register(SRCS "test_board_header.c"
                       REQUIRES board_header unity
                       WHOLE_ARCHIVE)
# The invariant test reads the firmware's board.h to find every P4_PIN_* it defines.
target_compile_definitions(${COMPONENT_LIB} PRIVATE
                           BOARD_H_PATH="${CMAKE_CURRENT_LIST_DIR}/../../../../main/board.h")
