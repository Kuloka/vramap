#!/usr/bin/env python3
"""Draws the logo and writes rsrc_windows_amd64.syso, Go puts it into the Windows program as its icon.

The file is in the repository, run this only after a change of the logo."""
import pathlib, struct, zlib
root = pathlib.Path(__file__).resolve().parent.parent
BG, FG = (17, 18, 19), (236, 236, 236)


def curve(t):  # the same path as in ui/src/Glyph.tsx: M4 3C10 3 6 13 12 13
    p = [(4, 3), (10, 3), (6, 13), (12, 13)]
    k = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
    return sum(a * q[0] for a, q in zip(k, p)), sum(a * q[1] for a, q in zip(k, p))


line = [curve(i / 60) for i in range(61)]


def inside(x, y):
    if (1 <= x <= 5 and 1 <= y <= 5) or (11 <= x <= 15 and 11 <= y <= 15):
        return True
    return any((x - a) ** 2 + (y - b) ** 2 < .36 for a, b in line)


def png(size):
    n, rows = 4, []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            hit = sum(inside((x + (i + .5) / n) * 16 / size, (y + (j + .5) / n) * 16 / size) for i in range(n) for j in range(n)) / n / n
            row += bytes(round(b + (f - b) * hit) for b, f in zip(BG, FG)) + b"\xff"
        rows.append(bytes(row))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")


sizes = [16, 24, 32, 48, 64, 256]
images = [png(s) for s in sizes]
group = struct.pack("<HHH", 0, 1, len(sizes)) + b"".join(
    struct.pack("<BBBBHHIH", s % 256, s % 256, 0, 0, 1, 32, len(d), i + 1) for i, (s, d) in enumerate(zip(sizes, images)))

# The resource tree: type (3 icon, 14 icon group), then ID, then language, then a data entry.
tree = {3: {i + 1: d for i, d in enumerate(images)}, 14: {1: group}}
directory = lambda n: struct.pack("<IIHHHH", 0, 0, 0, 0, 0, n)
leaves = sum(len(v) for v in tree.values())
types_at, ids_at = 0, 16 + 8 * len(tree)
langs_at = ids_at + sum(16 + 8 * len(v) for v in tree.values())
entries_at = langs_at + 24 * leaves
data_at = entries_at + 16 * leaves
types, ids, langs, entries, data, relocations = directory(len(tree)), b"", b"", b"", b"", b""
leaf = 0
for t, items in tree.items():
    types += struct.pack("<II", t, 0x80000000 | ids_at + len(ids))
    ids += directory(len(items))
    for i, d in items.items():
        ids += struct.pack("<II", i, 0x80000000 | langs_at + 24 * leaf)
        langs += directory(1) + struct.pack("<II", 1033, entries_at + 16 * leaf)
        relocations += struct.pack("<IIH", entries_at + 16 * leaf, 0, 3)  # the linker adds the address of the section
        entries += struct.pack("<IIII", data_at + len(data), len(d), 0, 0)
        data += d + bytes(-len(d) % 8)
        leaf += 1
section = types + ids + langs + entries + data
at = 20 + 40
coff = struct.pack("<HHIIIHH", 0x8664, 1, 0, at + len(section) + len(relocations), 1, 0, 0)
coff += struct.pack("<8sIIIIIIHHI", b".rsrc", 0, 0, len(section), at, at + len(section), 0, leaf, 0, 0x40000040)
coff += section + relocations + struct.pack("<8sIhHBB", b".rsrc", 0, 1, 0, 3, 0) + struct.pack("<I", 4)
(root / "rsrc_windows_amd64.syso").write_bytes(coff)
print("rsrc_windows_amd64.syso", len(coff), "bytes")
# The same pictures for the desktop app.
at, head = 6 + 16 * len(sizes), struct.pack("<HHH", 0, 1, len(sizes))
for s, d in zip(sizes, images):
    head += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(d), at)
    at += len(d)
(root / "app/build/icon.ico").write_bytes(head + b"".join(images))
(root / "app/build/icon.png").write_bytes(png(512))
