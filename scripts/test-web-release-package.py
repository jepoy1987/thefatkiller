"""Synthetic regression tests, with no app code, registry or hosted services."""
import importlib.util
import os
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("packager", Path(__file__).with_name("web-release-package.py"))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


def entry(name, typ=tarfile.REGTYPE, link=""):
    m = tarfile.TarInfo(name)
    m.type, m.linkname = typ, link
    return m


class PackageTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.source = self.base / "source"
        self.source.mkdir()
        self.file = self.source / "apps/web/.next/server/main.js"
        self.file.parent.mkdir(parents=True)
        self.file.write_bytes(b"synthetic immutable server")
        self.file.chmod(0o640)
        (self.source / "node_modules").mkdir()
        (self.source / "node_modules/local").symlink_to("../apps/web/.next/server/main.js")
        self.archive = self.base / "sealed.tar.gz"
        self.runtime = self.base / "runtime"
        p.pack(self.source, self.archive)

    def restored(self):
        p.restore(self.archive, self.runtime)
        return self.runtime / self.file.relative_to(self.source)

    def test_deterministic_bytes(self):
        second = self.base / "second"
        p.pack(self.source, second)
        self.assertEqual(self.archive.read_bytes(), second.read_bytes())

    def test_restore_and_exact_audit(self):
        actual = self.restored()
        self.assertEqual(actual.read_bytes(), self.file.read_bytes())
        self.assertNotEqual(actual.stat().st_ino, self.file.stat().st_ino)
        self.assertEqual(actual.stat().st_mode & 0o777, 0o640)
        self.assertEqual(p.audit(self.archive, self.runtime)["runtimeFiles"], 0)

    def test_cache_addition(self):
        self.restored()
        f = self.runtime / "apps/web/.next/server/route-cache/a"
        f.parent.mkdir()
        f.write_text("synthetic cache")
        self.assertEqual(p.audit(self.archive, self.runtime)["runtimeFiles"], 1)

    def test_signed_file_change(self):
        self.restored().write_text("changed")
        with self.assertRaises(ValueError):
            p.audit(self.archive, self.runtime)

    def test_signed_file_missing(self):
        self.restored().unlink()
        with self.assertRaises(ValueError):
            p.audit(self.archive, self.runtime)

    def test_mode_change(self):
        self.restored().chmod(0o644)
        with self.assertRaises(ValueError):
            p.audit(self.archive, self.runtime)

    def test_outside_cache(self):
        self.restored()
        (self.runtime / "apps/web/.next/server/injected.js").write_text("synthetic")
        with self.assertRaises(ValueError):
            p.audit(self.archive, self.runtime)

    def test_cache_link_rejected(self):
        self.restored()
        f = self.runtime / "apps/web/.next/server/route-cache"
        f.symlink_to(".")
        with self.assertRaises(ValueError):
            p.audit(self.archive, self.runtime)

    def test_link_repoint(self):
        self.restored()
        link = self.runtime / "node_modules/local"
        link.unlink()
        link.symlink_to("../apps/web/.next/server")
        with self.assertRaises(ValueError):
            p.audit(self.archive, self.runtime)

    def test_no_overwrite(self):
        self.runtime.mkdir()
        sentinel = self.runtime / "keep"
        sentinel.write_text("original")
        with self.assertRaises(FileExistsError):
            p.restore(self.archive, self.runtime)
        self.assertEqual(sentinel.read_text(), "original")

    def test_omit_build_cache(self):
        f = self.source / "apps/web/.next/cache/excluded"
        f.parent.mkdir()
        f.write_text("unsealed")
        a = self.base / "second"
        p.pack(self.source, a)
        self.assertEqual(self.archive.read_bytes(), a.read_bytes())

    def rejects(self, *members):
        with self.assertRaises(ValueError):
            p.validate(list(members))

    def test_traversal(self):
        self.rejects(entry("apps/../outside"))

    def test_absolute(self):
        self.rejects(entry("/apps"))

    def test_duplicate(self):
        self.rejects(entry("apps"), entry("apps"))

    def test_hardlink(self):
        self.rejects(entry("apps", tarfile.LNKTYPE, "packages"))

    def test_special(self):
        self.rejects(entry("apps", tarfile.FIFOTYPE))

    def test_absolute_symlink(self):
        self.rejects(entry("apps", tarfile.SYMTYPE, "/etc"))

    def test_escape_symlink(self):
        self.rejects(entry("apps", tarfile.SYMTYPE, "../outside"))

    def test_cycle(self):
        self.rejects(entry("apps", tarfile.SYMTYPE, "apps"))

    def test_link_parent(self):
        self.rejects(entry("apps", tarfile.SYMTYPE, "packages"),
                     entry("apps/file"), entry("packages", tarfile.DIRTYPE))

    def test_missing_parent(self):
        self.rejects(entry("apps/file"))

    def test_dotenv(self):
        self.rejects(entry("apps", tarfile.DIRTYPE), entry("apps/.env"))

    def test_mobile(self):
        self.rejects(entry("apps", tarfile.DIRTYPE), entry("apps/mobile", tarfile.DIRTYPE),
                     entry("apps/mobile/private"))

    def test_privileged_mode(self):
        m = entry("apps")
        m.mode = 0o4755
        self.rejects(m)


if __name__ == "__main__":
    unittest.main(verbosity=2)
