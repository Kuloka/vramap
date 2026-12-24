"""Makes a GIF from numbered frames and their times. Used by gifs.mjs."""
import json, pathlib, sys
from PIL import Image
folder, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
times = json.loads((folder / "times.json").read_text())
frames = [Image.open(p).convert("RGB") for p in sorted(folder.glob("*.png"))]
# One palette for all frames: otherwise the dark background flickers from frame to frame.
some = frames[:: max(1, len(frames) // 8)][:9]
sheet = Image.new("RGB", (some[0].width, some[0].height * len(some) + 160))
# Thin lines are few pixels, so the card colors get their own place in the palette.
for i, c in enumerate(["#4f9fe6", "#3dbb9a", "#d97fae", "#ececec"]):
    for j in range(4):
        r = [int(int(c[k:k + 2], 16) * (1 - j * .22) + 17 * j * .22) for k in (1, 3, 5)]
        sheet.paste(tuple(r), (i * 220, sheet.height - 160 + j * 40, i * 220 + 220, sheet.height - 120 + j * 40))
for i, f in enumerate(some):
    sheet.paste(f, (0, i * f.height))
palette = sheet.quantize(200, method=Image.Quantize.MEDIANCUT)
small = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
wait = [max(20, round((b - a) / 10) * 10) for a, b in zip(times, times[1:])]
wait[-1] = 1500
small[0].save(out, save_all=True, append_images=small[1:], duration=wait, loop=0, optimize=False)
frames[-1].save(out.with_suffix(".png"), optimize=True)  # for people who asked for less motion
print(out.name, len(frames), "frames", round(sum(wait) / 1000, 1), "s", out.stat().st_size // 1024, "KB")
