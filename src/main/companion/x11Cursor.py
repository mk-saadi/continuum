"""Read pointer coordinates relative to the compact X11 window on demand."""
import ctypes as c
import sys

x11 = c.CDLL('libX11.so.6')
x11.XOpenDisplay.restype = c.c_void_p
display = c.c_void_p(x11.XOpenDisplay(None))
if not display:
    sys.exit(1)
window = c.c_ulong(int(sys.argv[1]))
root, child = c.c_ulong(), c.c_ulong()
rx, ry, x, y, mask = c.c_int(), c.c_int(), c.c_int(), c.c_int(), c.c_uint()
outputs = [c.byref(v) for v in (root, child, rx, ry, x, y, mask)]
for _ in sys.stdin:
    if not x11.XQueryPointer(display, window, *outputs):
        break
    print(x.value, y.value, flush=True)
