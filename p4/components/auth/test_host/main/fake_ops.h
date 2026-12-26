#pragma once

#include "auth_priv.h"

/* The board in memory: NVS blobs, clocks a test sets, and a random generator that counts. */

#define FAKE_BLOB_MAX 1024

typedef struct {
    bool present;
    size_t len;
    uint8_t data[FAKE_BLOB_MAX];
} fake_blob_t;

typedef struct {
    fake_blob_t blob[3];  /**< by auth_blob_t */
    int saves;            /**< calls, failed ones included */
    int erases;           /**< calls, failed ones included */
    esp_err_t load_err;   /**< not ESP_OK: every load fails with it */
    esp_err_t save_err;   /**< not ESP_OK: every save fails with it */
    esp_err_t erase_err;  /**< not ESP_OK: every erase fails with it */
    esp_err_t save_err_of[3];  /**< by auth_blob_t: the same for one blob */
    esp_err_t erase_err_of[3]; /**< by auth_blob_t: the same for one blob */
    esp_err_t load_err_of[3];  /**< by auth_blob_t: the same for one blob, whose data the buffer still gets */
    uint64_t mono_ms;
    int64_t wall_s;       /**< -1: not set */
    uint32_t randoms;     /**< calls; each gives other bytes */
    bool full_until_erased; /**< saves fail until the next erase, as with no room for a second copy */
    esp_err_t random_err; /**< not ESP_OK: there are no random bytes */
} fake_t;

extern fake_t fake;
extern const auth_ops_t fake_ops;

/** Empty NVS, no faults, both clocks at the start (the wall clock not set). */
void fake_reset(void);

/** The clocks as they are set. */
auth_now_t fake_now(void);

/** Moves the monotonic clock, and the wall clock when it is set. */
void fake_advance_s(uint32_t seconds);
