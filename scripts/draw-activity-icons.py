"""Paint the ship's twelve-pixel activity emblems into the runtime sprite sheet."""
import json
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[1] / "client/assets/sprites"
fx = json.loads((root / "manifest.json").read_text())["fx"]
palette = dict(k="#263642", w="#fff0c8", g="#edae49", b="#aa653a",
               r="#d54638", p="#ff8260", t="#258384", a="#79d9cb", n="#485486")
# Each dot is transparent. Motifs use the same visual vocabulary as the deck.
icons = {
    "thinking": """.....kk
....kggk
...kkkkkk
..kggggggk
.kgwkkkwwgk
.kgwkkwkwgk
.kgwwkrwwgk
.kgwrrwwwgk
..kgwwwggk
...kggggk
....kkkk""",
    "talking": """........kkk
.......kaak
......kaatk
.....kaattk
....kaattk
....katkk
...kttk
...kkk
..kbk..kkk
.kbk..kgggk
.kk..kwwwgk
....kkkkkkk""",
    "reading": """............
.kkkk..kkkk.
.kwwgkkgwwk.
.kwgwggwgwk.
.kwwwggwwwk.
.kwgwggwgwk.
.kwwwggwwwk.
.kwwgkkgwwk.
.kkkkbbkkkk.
.....kk.....""",
    "editing": """...kkkk
..kggggk
.kggwwwgk
..kkgggggk
....kkgbkk
.....kbk
....kbk
...kbk
..kbk
.kgbk
..kk""",
    "searching": """........kk
.......kgak
......kgaatk
.....kgbgatk
....kgbbggk
...kggbgkk
..kggbgk
.kbgkkk
.kggk
..kk""",
    "running": """....k..k
..k.kggk.k
..kkgbbgkk
...gbwwbg
.kkgbkkbgkk
..kgbkkbgk
...gbwwbg
..kkgbbgkk
..k.kggk.k
....k..k""",
    "mcp": """..kkkkkk
..krrrrkk
..krwwrrk
..krrwwrk
..krrrrkk
..kkkkkk
..kk.kkkkkk
..kk.katttk
..kk.ktaatk
..kk.ktttak
..kk.kkkkkk
..kk""",
    "subagent": """.....kk
....kwkk
...kwwkgk
..kwwwkggk
.kwwwwkgggk
.kkkkkkkkkk
.....bk
kkkkkkkkkkkk
.kbggggggbk
..kbbbbbbk
...kkkkkk""",
    "waiting": """..gg
..kkrrrrrkk
..kprrrrpk
..kprwwrk
..kprwwrrk
..kprrrrrrk
..kkkkkkkkkk
..bk
..bk
..bk
..bk
.kbbk""",
    "idle": """............
............
............
k..........k
bk........kb
.ktk....ktk
..kakkkkakk
...kaaaatk
....ktttk
.....kkk""",
}
size = fx["size"]
sheet = Image.new("RGBA", (size, size * len(fx["rows"])))
for i, activity in enumerate(fx["rows"]):
    tile = Image.new("RGBA", (12, 12))
    rows = icons[activity].splitlines()
    for y, row in enumerate(rows, (12 - len(rows)) // 2):
        for x, symbol in enumerate(row):
            if symbol != ".":
                tile.paste(palette[symbol], (x, y, x + 1, y + 1))
    sheet.paste(tile.resize((size, size), Image.Resampling.NEAREST), (0, i * size))
sheet.save(root / fx["file"])
