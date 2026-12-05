"""Rebuild the ship's original pixel sprites with Pillow."""
import json
import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / "client/assets/sprites"
MANIFEST = ROOT / "manifest.json"
manifest = json.loads(MANIFEST.read_text())
ink, wood, brass, light = "#322f36", "#875636", "#c79b51", "#f1d28b"
palettes = [
    ("#9c423c", "#eeac7b", "#603c35"), ("#985e3e", "#bb805f", "#342b32"),
    ("#8a4847", "#d09b76", "#775239"), ("#ab5442", "#f1c198", "#45343a"),
    ("#307479", "#ce916d", "#483b36"), ("#467687", "#ebbd94", "#424047"),
    ("#326f68", "#a97050", "#382d31"), ("#526f9e", "#dca57b", "#785941"),
]


def sailor(index, row, frame):
    coat, skin, hair = palettes[index]
    img = Image.new("RGBA", (32, 32))
    d = ImageDraw.Draw(img)
    side, back = row in (1, 2), row in (3, 5)
    sleep = row == 6 and frame == 3
    bob = int(row < 4 and frame % 2 == 1)
    stride = (0, 1, 0, -1)[frame] if row < 4 else 0

    def rect(x, y, w, h, color):
        d.rectangle((x, y + bob, x+w-1, y+bob+h-1), fill=color)

    for x, advance in [(10, stride), (17, -stride)]:
        rect(x, 24, 5, 5 + advance - bob, ink)
        rect(x+1, 24, 3, 3, "#465362")
        rect(x-1, 28 + advance - bob, 6, 2, "#3f3537")
    d.polygon([(8, 17+bob), (12, 16+bob), (21, 16+bob), (24, 19+bob),
               (23, 26+bob), (9, 26+bob)], ink)
    rect(10, 18, 12, 7, coat)
    if not back:
        rect(14, 18, 4, 6, "#efe3c5")
        rect(14, 20, 4, 1, coat)
        rect(14, 22, 4, 1, coat)
    rect(10, 24, 12, 2, "#594735")
    rect(15, 24, 3, 2, brass)
    for x, lift in [(7, 0), (22, int(row in (4, 5) and frame % 2))]:
        rect(x, 19-lift, 3, 5, ink)
        rect(x, 19-lift, 3, 2, coat)
        rect(x, 22-lift, 3, 2, skin)
    rect(8, 7, 17, 10, ink)
    rect(9, 8, 15, 9, hair)
    if not back:
        rect(9 if side else 11, 10, 10 if side else 12, 7, skin)
        rect(10 if side else 13, 16, 7, 2, skin)
        rect(11 if side else 13, 12, 2, 2 if not sleep else 1, ink)
        if not side:
            rect(19, 12, 2, 2 if not sleep else 1, ink)
        rect(14, 16, 4, 1, hair)
        rect(22, 14, 2, 2, light)
    if index % 2 == 0:
        contour = [(3, 4), (9, 6), (12, 3), (14, 2), (19, 2), (22, 5), (28, 4),
                   (27, 8), (22, 10), (9, 10), (5, 8)]
        d.polygon([(x,y+bob) for x,y in contour], fill=ink)
        for x,y,w in [(5,6,3),(8,7,4),(12,8,9),(21,7,4),(25,6,2)]:
            rect(x,y,w,1,brass)
        if not back:
            rect(15, 4, 3, 2, "#f5ecd4")
            rect(16, 6, 1, 1, "#f5ecd4")
    else:
        rect(10, 4, 12, 5, ink)
        rect(11, 4, 10, 1, coat)
        rect(9, 6, 14, 4, coat)
        rect(9, 9, 15, 2, "#e3a863")
        rect(23, 8, 3, 2, coat)
        rect(24,10,2,3,coat)
    if row == 2:
        img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if sleep:
        img = img.rotate(70, Image.Resampling.NEAREST, center=(16, 18))
    return img


for i, character in enumerate(manifest["character"]["list"]):
    sheet = Image.new("RGBA", (128,224))
    for row in range(7):
        for frame in range(4):
            sheet.paste(sailor(i,row,frame), (frame*32,row*32))
    sheet.resize((512,896), Image.Resampling.NEAREST).save(ROOT / character["file"])

def prop(name, size, paint):
    im = Image.new("RGBA", size)
    paint(ImageDraw.Draw(im))
    img = im.resize((size[0]*4,size[1]*4), Image.Resampling.NEAREST)
    path = f"props/{name}.png"
    img.save(ROOT / path)
    return name, {"file": path, "w": img.width, "h": img.height, "flat": False}


def flag(d):
    d.rectangle((5,2,7,24), fill=wood, outline=ink)
    d.rectangle((3,24,10,26), fill=brass, outline=ink)
    d.polygon([(7,3),(17,1),(25,4),(25,15),(17,12),(7,14)],fill="#292f39",outline=ink)
    d.rectangle((12,5,18,9),fill="#f2e4ca")
    d.point([(13,7),(17,7)],fill=ink)
    d.rectangle((14,10,16,11),fill="#f2e4ca")


def bell(d):
    d.rectangle((1,7,4,23),fill=wood,outline=ink)
    d.rectangle((23,7,26,23),fill=wood,outline=ink)
    d.rectangle((1,4,26,7),fill=brass,outline=ink)
    d.rectangle((12,7,15,10),fill=ink)
    d.polygon([(11,10),(16,10),(18,13),(18,16),(20,18),(20,20),(7,20),(7,18),(9,16),(9,13)],fill=brass,outline=ink)
    d.rectangle((10,14,11,17),fill=light)
    d.rectangle((12,21,15,22),fill=wood)


def wheel(d):
    cx,cy=16,12
    d.rectangle((14,12,18,27),fill=wood,outline=ink)
    for i in range(8):
        a=i*math.pi/4
        end=(round(cx+13*math.cos(a)),round(cy+11*math.sin(a)))
        d.line([(cx,cy),end],fill=ink,width=3)
        d.line([(cx,cy),end],fill=brass,width=1)
    d.ellipse((6,4,26,20),outline=ink,width=4)
    d.ellipse((7,5,25,19),outline="#bc8144",width=2)
    d.ellipse((13,9,19,15),fill=brass,outline=ink)
    d.rectangle((9,26,23,28),fill=wood,outline=ink)


def capstan(d):
    d.ellipse((3,14,26,24),fill=wood,outline=ink)
    d.rectangle((6,10,23,17),fill=wood,outline=ink)
    for y in (10,12,14,16):
        d.arc((5,y-2,24,y+4),0,180,fill=brass,width=2)
    d.ellipse((5,5,24,12),fill=wood,outline=ink)
    d.line((1,4,28,15),fill=ink,width=3); d.line((1,3,28,14),fill=brass)
    d.line((2,16,27,2),fill=ink,width=3); d.line((2,15,27,1),fill=light)
    d.ellipse((11,5,17,10),fill=brass,outline=ink)


def bench(d):
    for x in (4,48): d.rectangle((x,14,x+4,25),fill=wood,outline=ink)
    d.rectangle((1,7,54,17),fill=wood,outline=ink)
    d.rectangle((2,8,53,10),fill="#cd9960")
    d.line((6,12,20,9), fill="#c6d3c6", width=3)
    d.line((21,9,26,8), fill=ink, width=2)
    d.line((32,13,35,6),fill=ink,width=2)
    d.rectangle((32,4,39,7),fill="#61717a",outline=ink)
    d.rectangle((42,10,49,12),fill=brass)


def shelf(d):
    d.rectangle((1,5,54,24),fill=wood,outline=ink)
    d.rectangle((3,7,52,19),fill="#654939")
    for i,x in enumerate(range(5,48,5)):
        color=("#dbbc8d","#6b9b93","#aa7562")[i%3]
        d.rectangle((x,8+i%2,x+3,18),fill=color)
        d.line((x,14,x+3,14),fill=brass)
    d.rectangle((2,20,53,21),fill=brass)
    d.rectangle((3,23,5,26),fill=ink); d.rectangle((50,23,52,26),fill=ink)


def hammock(d):
    d.line((1,3,11,10),fill=wood,width=2); d.line((27,11,38,2),fill=wood,width=2)
    d.polygon([(3,4),(12,8),(24,10),(35,5),(31,12),(25,15),(15,15),(9,12)],fill="#668789",outline=ink)
    d.line([(6,6),(13,10),(23,12),(32,8)],fill="#a5c0ac",width=2)
    for x in (1,37): d.rectangle((x,2,x+1,17),fill=wood)


def barrel(d):
    d.rounded_rectangle((2,3,15,19),radius=3,fill=wood,outline=ink)
    for x in (5,10,13): d.line((x,6,x,17),fill="#ad794c")
    for y in (7,15): d.rectangle((2,y,15,y+1),fill="#48565b")
    d.ellipse((2,1,15,7),fill="#b68555",outline=ink)
    d.line((6,3,12,3),fill=brass)


def coil(d):
    for i in range(3):
        d.ellipse((1+i*2,4+i*2,18-i*2,16-i*2),outline=wood,width=2)
        d.arc((1+i*2,3+i*2,18-i*2,15-i*2),185,340,fill=light)
    d.line([(16,13),(18,15),(21,15)],fill=brass,width=2)


manifest["props"] = dict(prop(*p) for p in [
    ("signalMast",(28,28),flag), ("bell",(28,25),bell), ("capstan",(30,26),capstan),
    ("workbench",(56,28),bench), ("chartShelf",(56,28),shelf), ("helmWheel",(32,30),wheel),
    ("hammock",(40,18),hammock), ("barrel",(18,21),barrel), ("coil",(22,18),coil),
])
manifest["textures"] = {}
manifest["generator"] = "scripts/draw-ship-art.py"
MANIFEST.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n")
