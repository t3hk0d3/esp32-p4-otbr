// The comparison driver: <program> <inputs> <seed>. The same seed gives the same inputs.
#include "compare.h"

#include <stdio.h>
#include <stdlib.h>

// xorshift64*: fast, and a seed of any size gives its own sequence once it is spread below.
uint32_t compare_random(compare_random_t *random)
{
    random->state ^= random->state >> 12;
    random->state ^= random->state << 25;
    random->state ^= random->state >> 27;
    return (uint32_t)((random->state * 0x2545f4914f6cdd1dull) >> 32);
}

int main(int argc, char **argv)
{
    static uint8_t buf[COMPARE_INPUT_MAX];
    const unsigned long long inputs = argc == 3 ? strtoull(argv[1], NULL, 10) : 0;
    const unsigned long long seed = argc == 3 ? strtoull(argv[2], NULL, 10) : 0;
    compare_random_t random = {.state = (seed + 1) * 0x9e3779b97f4a7c15ull};
    unsigned long long valid = 0;

    if (inputs == 0) {
        fprintf(stderr, "usage: %s <inputs> <seed>\n", argv[0]);
        return 2;
    }
    for (unsigned long long i = 0; i < inputs; i++) {
        const size_t len = compare_module.generate(&random, buf, sizeof(buf));
        const uint32_t salt = compare_random(&random);
        uint8_t *in = malloc(len ? len : 1); // of the exact size: the sanitizer sees a read behind it

        for (size_t k = 0; k < len; k++) {
            in[k] = buf[k];
        }
        const compare_result_t result = compare_module.run(in, len, salt);

        free(in);
        if (result == COMPARE_DIFFERENT) {
            printf("%s: DIFFERENT, seed %llu, input number %llu, salt %u, %zu bytes\ninput: ", compare_module.name, seed, i,
                   (unsigned)salt, len);
            for (size_t k = 0; k < len; k++) {
                printf("%02x", buf[k]);
            }
            printf("\n");
            return 1;
        }
        valid += result == COMPARE_VALID;
    }
    printf("%s: seed %llu, no difference, %llu valid, %llu malformed\n", compare_module.name, seed, valid, inputs - valid);
    if (compare_module.report) {
        compare_module.report();
    }
    if (valid < inputs - valid) {
        printf("%s: less than half of the inputs are valid, the run does not count\n", compare_module.name);
        return 1;
    }
    return 0;
}
