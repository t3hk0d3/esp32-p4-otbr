/*
 * The open WebSockets and captures, each with the id of the credential that opened it. What a credential is, and
 * whether it is still valid, is the caller's to know.
 */
#include <string.h>
#include "auth_priv.h"

/* AUTH_CONN_REQUEST marks a free entry: plain requests are not tracked. */
typedef struct {
    auth_conn_t conn;
    int fd;
    auth_cred_id_t cred; /* none: opened while the login was off, with no credential that would allow it */
    bool ended;
} conn_t;

static conn_t s_conns[AUTH_CONNS_MAX];

static conn_t *find_conn(int fd)
{
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_conns[i].conn != AUTH_CONN_REQUEST && s_conns[i].fd == fd) {
            return &s_conns[i];
        }
    }
    return NULL;
}

void auth_conns_reset(void)
{
    memset(s_conns, 0, sizeof(s_conns));
}

bool auth_conns_track(int fd, auth_conn_t conn, auth_cred_id_t cred)
{
    if (conn == AUTH_CONN_REQUEST) {
        return true;
    }
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_conns[i].conn == AUTH_CONN_REQUEST) {
            s_conns[i] = (conn_t) {
                .conn = conn, .fd = fd, .cred = cred
            };
            return true;
        }
    }
    return false;
}

void auth_conns_forget(int fd)
{
    conn_t *c = find_conn(fd);

    if (c != NULL) {
        memset(c, 0, sizeof(*c));
    }
}

void auth_conns_end(auth_cred_id_t cred)
{
    // "None" comes from a session table that dropped nothing, and must not match the open ones.
    if (cred == AUTH_CRED_ID_NONE) {
        return;
    }
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_conns[i].cred == cred) {
            s_conns[i].ended = true;
        }
    }
}

void auth_conns_end_except(const auth_cred_id_t *keep, size_t count)
{
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        bool kept = false;

        for (size_t k = 0; k < count; k++) {
            kept = kept || (keep[k] != AUTH_CRED_ID_NONE && s_conns[i].cred == keep[k]);
        }
        if (!kept) {
            s_conns[i].ended = true;
        }
    }
}

bool auth_conns_has(auth_cred_id_t cred)
{
    for (int i = 0; i < AUTH_CONNS_MAX; i++) {
        if (s_conns[i].conn != AUTH_CONN_REQUEST && s_conns[i].cred == cred && !s_conns[i].ended) {
            return true;
        }
    }
    return false;
}

bool auth_conns_alive(int fd)
{
    const conn_t *c = find_conn(fd);

    return c != NULL && !c->ended;
}

size_t auth_conns_take_ended_websockets(int *fds, size_t max)
{
    size_t n = 0;

    for (int i = 0; i < AUTH_CONNS_MAX && n < max; i++) {
        conn_t *c = &s_conns[i];

        if (c->conn == AUTH_CONN_WEBSOCKET && c->ended) {
            fds[n++] = c->fd;
            memset(c, 0, sizeof(*c));
        }
    }
    return n;
}

void auth_conns_return_ended_websocket(int fd)
{
    if (auth_conns_track(fd, AUTH_CONN_WEBSOCKET, AUTH_CRED_ID_NONE)) {
        find_conn(fd)->ended = true;
    }
}
