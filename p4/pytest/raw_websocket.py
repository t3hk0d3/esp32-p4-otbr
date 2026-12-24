"""A WebSocket handshake on a plain socket, for tests that a WebSocket library would get in the way of."""


def upgrade_headers():
    return {
        "Connection": "Upgrade",
        "Upgrade": "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
    }


def upgrade(sock, path, host="board", headers=None):
    """Ask for the upgrade; return the head of the answer and what came after it. The head is short or empty when the
    board closed the connection first."""
    lines = [f"GET {path} HTTP/1.1", f"Host: {host}"]
    lines += [f"{k}: {v}" for k, v in {**upgrade_headers(), **(headers or {})}.items()]
    sock.sendall(("\r\n".join(lines) + "\r\n\r\n").encode())
    data = b""
    while b"\r\n\r\n" not in data and (chunk := sock.recv(1024)):
        data += chunk
    head, _, rest = data.partition(b"\r\n\r\n")
    return head, rest
