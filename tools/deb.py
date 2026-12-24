#!/usr/bin/env python3
"""Packs dist/vramap-linux-* into .deb files for Debian, Ubuntu and Mint. Usage: tools/deb.py 0.3.0"""
import gzip, io, pathlib, sys, tarfile
root = pathlib.Path(__file__).resolve().parent.parent
version = sys.argv[1].replace("-", "~")  # 0.3.0~dev is older than 0.3.0
if not version[0].isdigit():
    version = "0~" + version


def tar(files):
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w", format=tarfile.GNU_FORMAT) as t:
        done = set()
        for name, data, mode in files:
            parts = name.split("/")
            for d in ["./" + "/".join(parts[:i]) for i in range(1, len(parts))]:
                if d not in done:
                    done.add(d)
                    i = tarfile.TarInfo(d); i.type = tarfile.DIRTYPE; i.mode = 0o755; i.uname = i.gname = "root"
                    t.addfile(i)
            i = tarfile.TarInfo("./" + name); i.size = len(data); i.mode = mode; i.uname = i.gname = "root"
            t.addfile(i, io.BytesIO(data))
    return gzip.compress(out.getvalue(), 9, mtime=0)


text = lambda p: (root / p).read_bytes().replace(b"\r\n", b"\n")
for arch in ("amd64", "arm64"):
    files = [("usr/bin/vramap", (root / "dist" / f"vramap-linux-{arch}").read_bytes(), 0o755),
             ("usr/share/applications/vramap.desktop", text("tools/vramap.desktop"), 0o644),
             ("usr/share/icons/hicolor/scalable/apps/vramap.svg", text("tools/vramap.svg"), 0o644),
             ("usr/share/doc/vramap/copyright", text("LICENSE"), 0o644)]
    control = f"""Package: vramap
Version: {version}
Architecture: {arch}
Maintainer: Kuloka <kuloka@users.noreply.github.com>
Section: utils
Priority: optional
Installed-Size: {sum(len(f[1]) for f in files) // 1024}
Recommends: xdg-utils
Suggests: chromium | google-chrome-stable | microsoft-edge-stable, openssh-client
Description: Live board of an AI server
 Shows the CPU, memory, model and GPUs of a home AI server as cards joined by lines.
"""
    deb = b"!<arch>\n"
    for name, data in (("debian-binary", b"2.0\n"), ("control.tar.gz", tar([("control", control.encode(), 0o644)])), ("data.tar.gz", tar(files))):
        deb += f"{name:<16}{0:<12}{0:<6}{0:<6}{'100644':<8}{len(data):<10}`\n".encode() + data + b"\n" * (len(data) % 2)
    (root / "dist" / f"vramap-linux-{arch}.deb").write_bytes(deb)
