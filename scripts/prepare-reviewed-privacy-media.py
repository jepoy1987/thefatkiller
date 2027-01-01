#!/usr/bin/env python3
"""Offline operator utility. Requires separately reviewed installed Pillow.
Does not read Storage, access a network, stage bytes, or identify people.
The operator must approve the visible derivative before staging its exact hash.
"""
import argparse
import hashlib
import io
import os
from pathlib import Path
from PIL import Image, ImageOps

def prepare(source: bytes, expected: str) -> bytes:
    if not source or len(source) > 8 * 1024 * 1024:
        raise ValueError("Source exceeds reviewed byte limit")
    if hashlib.sha256(source).hexdigest() != expected:
        raise ValueError("Source digest mismatch")
    with Image.open(io.BytesIO(source)) as opened:
        if opened.format not in ("JPEG", "PNG", "WEBP") or getattr(opened, "n_frames", 1) != 1:
            raise ValueError("Unsupported image or animation")
        if not (1 <= opened.width <= 2048 and 1 <= opened.height <= 2048):
            raise ValueError("Image exceeds reviewed dimensions")
        oriented = ImageOps.exif_transpose(opened)
        # New RGB canvas; never copy ancillary metadata or source file bytes.
        rgb = oriented.convert("RGB")
        clean = Image.new("RGB", rgb.size)
        clean.paste(rgb)
        buf = io.BytesIO()
        clean.save(buf, format="PNG", optimize=True)
    output = buf.getvalue()
    if len(output) > 1024 * 1024:
        raise ValueError("Reviewed derivative exceeds 1 MiB")
    return output

def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("source", type=Path)
    ap.add_argument("destination", type=Path)
    ap.add_argument("--source-sha256", required=True)
    args = ap.parse_args()
    with args.source.open("rb") as src:
        raw = src.read(8 * 1024 * 1024 + 1)
    output = prepare(raw, args.source_sha256)
    fd = os.open(args.destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as dst:
        dst.write(output)
    print(f"Derivative SHA-256: {hashlib.sha256(output).hexdigest()}. Review visible pixels before staging.")

if __name__ == "__main__":
    main()
