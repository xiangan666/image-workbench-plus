"""Rebuild the original, offline logo as a 160×160 RGB PNG (stdlib only)."""
from pathlib import Path
import math
import struct
import zlib

SIZE = 160
ROOT = Path(__file__).resolve().parents[1]

def chunk(tag, payload):
    return struct.pack('>I', len(payload)) + tag + payload + struct.pack('>I', zlib.crc32(tag + payload))

def rgba(x, y):
    x -= 80
    y -= 80
    r = math.hypot(x, y)
    t = min(1, max(0, (y + 80) / SIZE))
    base = (round(21 + 13*t), round(46 + 25*t), round(37 + 18*t))
    if math.hypot(x - 34, y + 34) <= 5:
        return (250, 214, 148)
    if r <= 21:
        return (246, min(211, 144 + round(1.43 * (21-y))), min(154, 97 + round(0.9 * (21-y))))
    if abs(r - 36) < 1.1 or abs(r - 52) < 0.7 or (abs(x + y) < 1.2 and r < 51):
        return (229, 191, 128)
    if min(abs((x + 10) % 20), abs((y + 10) % 20)) < 0.85:
        return tuple(a + 15 for a in base)
    return base

raw = bytearray()
for y in range(SIZE):
    raw.append(0)
    for x in range(SIZE):
        samples = [rgba(x+dx, y+dy) for dx in (0.25, 0.75) for dy in (0.25, 0.75)]
        raw.extend(round(sum(r[i] for r in samples) / len(samples)) for i in range(3))
header = struct.pack('>IIBBBBB', SIZE, SIZE, 8, 2, 0, 0, 0)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(raw, level=9)) + chunk(b'IEND', b'')
(ROOT / 'resources/logo.png').write_bytes(png)
