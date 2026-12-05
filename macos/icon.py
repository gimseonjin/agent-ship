"""Render the ship's signal flag into the macOS iconset."""
import math
import pathlib
import struct
import sys
import zlib

PALETTE = {
    ".": (0, 0, 0, 0), "o": (10, 39, 50, 255), "s": (20, 66, 76, 255),
    "b": (34, 92, 98, 255), "w": (247, 221, 169, 255), "c": (235, 110, 68, 255),
    "d": (87, 47, 38, 255), "g": (217, 164, 92, 255),
}
GRID = [["."] * 64 for _ in range(64)]
for y in range(4, 60):
    for x in range(4, 60):
        dx = max(0, 16 - x, x - 47)
        dy = max(0, 16 - y, y - 47)
        if dx * dx + dy * dy <= 144:
            GRID[y][x] = "s" if y < 44 else "o"

def polygon(points, color):
    for y in range(64):
        crosses = []
        for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1]):
            if min(y1, y2) <= y + .5 < max(y1, y2):
                crosses.append(x1 + (x2 - x1) * (y + .5 - y1) / (y2 - y1))
        crosses.sort()
        for left, right in zip(crosses[::2], crosses[1::2]):
            for x in range(math.ceil(left), math.ceil(right)):
                GRID[y][x] = color

polygon([(30,12),(33,12),(33,44),(30,44)],"g")
polygon([(33,13),(40,13),(43,16),(49,16),(45,20),(40,19),(37,17),(33,17)],"c")
polygon([(29,19),(29,39),(13,39),(18,34),(23,27)],"w")
polygon([(34,21),(46,24),(46,30),(50,36),(34,34)],"c")
polygon([(12,41),(49,41),(53,38),(48,47),(42,50),(22,50),(17,47)],"g")
polygon([(16,44),(49,44),(45,48),(22,48)],"d")
polygon([(11,52),(20,50),(32,52),(43,50),(54,50),(49,54),(36,54),(27,55),(19,53),(11,54)],"b")

def png(size):
    pixels = b"".join(b"\0" + b"".join(bytes(PALETTE[GRID[y*64//size][x*64//size]]) for x in range(size)) for y in range(size))
    def chunk(name, payload):
        return struct.pack(">I", len(payload)) + name + payload + struct.pack(">I", zlib.crc32(name + payload))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR",struct.pack(">IIBBBBB",size,size,8,6,0,0,0)) + chunk(b"IDAT",zlib.compress(pixels)) + chunk(b"IEND",b"")

dst = pathlib.Path(sys.argv[1])
dst.mkdir(exist_ok=True)
for side in (16,32,128,256,512):
    for scale, suffix in [(1,""),(2,"@2x")]:
        (dst/f"icon_{side}x{side}{suffix}.png").write_bytes(png(side*scale))
