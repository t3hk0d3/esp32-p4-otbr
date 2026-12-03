# Run `npm ci` in DIR when package-lock.json is newer than node_modules/.package-lock.json (or that file is missing).
if(NOT EXISTS "${DIR}/node_modules/.package-lock.json"
   OR "${DIR}/package-lock.json" IS_NEWER_THAN "${DIR}/node_modules/.package-lock.json")
    execute_process(COMMAND npm ci WORKING_DIRECTORY "${DIR}" RESULT_VARIABLE rc)
    if(NOT rc EQUAL 0)
        message(FATAL_ERROR "npm ci failed in ${DIR}")
    endif()
endif()
