# Monitoring

Two ways to watch the board: the **Board** page for a quick look, and [Prometheus metrics](metrics.md) for history and
alerts.

## Board page

**Board** (at the top of the menu) refreshes every 5 seconds:

<img src="images/diagnostics.png" width="640" alt="Board page: Board status OK with uptime, last reset and Reboot; Load of both cores over 1, 10 and 60 s; Memory with internal RAM and PSRAM free, lowest free and largest free block; Chip temperature; the Tasks table; OpenThread lock statistics since boot and over the last 60 s">

- **Board status:** the board's state, uptime, the reason for the last reset, and **Reboot** (it asks first).
- **Load:** CPU load of both cores over the last 1, 10 and 60 seconds.
- **Memory:** free internal RAM and PSRAM, the lowest they have been since boot, and the largest free block. Internal
  RAM falling steadily over days points at a leak; please report it.
- **Chip temperature:** the chip's own temperature, not the room's: it reads above room temperature and rises with
  load. It shows `-` when the sensor can't be read. The Overview's Board panel shows it too.
- **Tasks:** every task's state, core, priority, CPU share and how close it came to running out of stack.
- **OpenThread lock:** how long parts of the firmware wait for, and hold, the Thread stack. Long waits explain slow
  REST answers.

API: `GET /device/diag` ([HTTP API](api.md#device-api)). Details of the figures:
[Internals](reference/internals.md#diagnostics).
