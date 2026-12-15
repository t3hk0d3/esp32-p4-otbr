# Fails the build when the web build left no ui/index.html: the web image is the whole UI, and tools/pack_web.py would
# stage an empty one without complaint. Run with -DDIR=<web/dist> as a build step before the pack step.
if(NOT EXISTS "${DIR}/ui/index.html")
    message(FATAL_ERROR "The web build produced no ${DIR}/ui/index.html: the web image would be empty. "
        "Run 'npm run build' in p4/web and read its errors.")
endif()
