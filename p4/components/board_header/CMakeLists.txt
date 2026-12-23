# Pure: the header pin tables are plain data, so the same sources build on the target and in the host test.
idf_component_register(SRCS "board_header.c" "boards.c"
                       INCLUDE_DIRS "include")
