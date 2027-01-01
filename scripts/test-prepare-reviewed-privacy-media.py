#!/usr/bin/env python3
"""Synthetic-only unit tests; no network or hosted access."""
import hashlib
import importlib.util
import io
from pathlib import Path
import unittest
from PIL import Image, PngImagePlugin

spec = importlib.util.spec_from_file_location("prepare_media", Path(__file__).with_name("prepare-reviewed-privacy-media.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ReviewedMediaTests(unittest.TestCase):
    def test_metadata_stripped_and_pixels_preserved(self):
        metadata = PngImagePlugin.PngInfo()
        metadata.add_text("Comment", "SYNTHETIC THIRD PARTY TEXT")
        raw = io.BytesIO()
        Image.new("RGB", (8, 8), (12, 34, 56)).save(raw, format="PNG", pnginfo=metadata)
        source = raw.getvalue()
        output = module.prepare(source, hashlib.sha256(source).hexdigest())
        self.assertIn(b"SYNTHETIC THIRD PARTY TEXT", source)
        self.assertNotIn(b"SYNTHETIC THIRD PARTY TEXT", output)
        with Image.open(io.BytesIO(output)) as image:
            self.assertEqual(image.getpixel((0, 0)), (12, 34, 56))
            self.assertEqual(image.info, {})

    def test_wrong_hash_and_nonimage(self):
        raw = b"synthetic nonimage"
        with self.assertRaises(ValueError):
            module.prepare(raw, "0" * 64)
        with self.assertRaises(OSError):
            module.prepare(raw, hashlib.sha256(raw).hexdigest())

    def test_animation_rejected(self):
        raw = io.BytesIO()
        Image.new("RGB", (2, 2), "red").save(raw, format="PNG", save_all=True, append_images=[Image.new("RGB", (2, 2), "blue")], duration=100)
        source = raw.getvalue()
        with self.assertRaises(ValueError):
            module.prepare(source, hashlib.sha256(source).hexdigest())

    def test_oversize_dimensions(self):
        raw = io.BytesIO()
        Image.new("RGB", (2049, 1)).save(raw, format="PNG")
        source = raw.getvalue()
        with self.assertRaises(ValueError):
            module.prepare(source, hashlib.sha256(source).hexdigest())

if __name__ == "__main__":
    unittest.main(verbosity=2)
