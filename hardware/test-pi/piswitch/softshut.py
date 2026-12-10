#!/usr/bin/env python3
"""Pi Switch soft shutdown/reboot using libgpiod edge events (0% CPU while idle).

GPIO4  (board pin 7)  in : rising edge = soft button pressed
GPIO17 (board pin 11) out: held high while running, driven low just before poweroff

After the press, the pin is sampled every 20 ms for ~2 s. Short press (released
before the last 300 ms of the window) -> poweroff. Still held (high at any point in
the last 300 ms, so a worn switch that flickers does not count as released) -> reboot.
Each decision and a sample trace are appended to /var/log/piswitch.log.
Set PISWITCH_DRY_RUN=1 to log the decision instead of acting.
"""
import os
import sys
import time
from subprocess import call

import gpiod
from gpiod.line import Direction, Edge, Value

CHIP = "/dev/gpiochip0"
IN_PIN, OUT_PIN = 4, 17
DRY = os.environ.get("PISWITCH_DRY_RUN") == "1"
LOG = "/var/log/piswitch.log"
WINDOW_S, STEP_S, TAIL_S = 2.0, 0.02, 0.3


def log(msg):
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + msg
    print(line, flush=True)
    try:
        with open(LOG, "a") as f:
            f.write(line + "\n")
    except OSError:
        pass


req = gpiod.request_lines(
    CHIP,
    consumer="piswitch",
    config={
        IN_PIN: gpiod.LineSettings(direction=Direction.INPUT, edge_detection=Edge.RISING),
        OUT_PIN: gpiod.LineSettings(direction=Direction.OUTPUT, output_value=Value.ACTIVE),
    },
)


def high():
    return req.get_value(IN_PIN) == Value.ACTIVE


while not high():
    if req.wait_edge_events(None):  # blocks in the kernel, no polling
        req.read_edge_events()
        time.sleep(0.1)

samples = []
t0 = time.time()
while time.time() - t0 < WINDOW_S:
    samples.append(high())
    time.sleep(STEP_S)

tail = samples[-int(TAIL_S / STEP_S):]
trace = "".join("1" if s else "0" for s in samples[::5])  # one char per 100 ms
held = any(tail)
action = ["reboot"] if held else ["poweroff"]
log(f"press seen; trace(100ms)={trace} high_in_last_{int(TAIL_S*1000)}ms={held} -> {action[0]}{' (dry run)' if DRY else ''}")
if DRY:
    sys.exit(0)
if not held:
    req.set_value(OUT_PIN, Value.INACTIVE)
call(action, shell=False)
