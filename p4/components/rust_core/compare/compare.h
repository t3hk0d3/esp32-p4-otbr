#pragma once

// Comparison of a module's old C version with its Rust version on the same generated input (run.sh).

#include <stddef.h>
#include <stdint.h>

#define COMPARE_INPUT_MAX 4096

typedef struct {
    uint64_t state;
} compare_random_t;

uint32_t compare_random(compare_random_t *random);

typedef enum {
    COMPARE_VALID, // both versions agree and accept the input
    COMPARE_MALFORMED, // both agree and refuse it
    COMPARE_DIFFERENT,
} compare_result_t;

// Defined by each module in <module>/module.c.
typedef struct {
    const char *name;
    // Writes one input of at most `cap` bytes and returns its length.
    size_t (*generate)(compare_random_t *random, uint8_t *out, size_t cap);
    // Runs both versions; `salt` varies what is not in the input (an output size, a callback's answers).
    compare_result_t (*run)(const uint8_t *in, size_t len, uint32_t salt);
    void (*report)(void); // prints what the inputs reached; may be NULL
} compare_module_t;

extern const compare_module_t compare_module;
