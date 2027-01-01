"""Local fail-closed orchestration fixtures; actual kernel probes are separate."""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch, Mock

spec = importlib.util.spec_from_file_location("boundary", Path(__file__).with_name("web-runtime-boundary.py"))
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)


class BoundaryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name).resolve()
        self.root = self.base / "release"
        self.pkg = self.base / "package"
        self.root.mkdir(mode=0o700)
        self.pkg.mkdir(mode=0o700)
        for rel in b.CACHES:
            (self.root / rel).mkdir(parents=True)
        self.args = argparse.Namespace(root=str(self.root), state=str(self.base / "state"),
            node=str(self.base / "node"), pnpm=str(self.base / "pnpm"),
            package=str(self.pkg), proof=str(self.base / "proof"), build_pub=str(self.base / "pub"),
            build_pin="a"*64, package_pin="b"*64)

    def audit(self, files=0):
        return Mock(stdout=json.dumps({"sealedVerified": True, "sealedEntries": 1, "runtimeFiles": files}))

    def test_private_dir(self):
        b.private_dir(self.root)
        self.root.chmod(0o755)
        with self.assertRaises(ValueError):
            b.private_dir(self.root)

    def test_linked_dir(self):
        link = self.base / "link"
        link.symlink_to(self.root)
        with self.assertRaises(ValueError):
            b.private_dir(link)

    def test_overlap(self):
        self.args.state = str(self.root / "state")
        with self.assertRaises(ValueError):
            b.run(self.args)

    def test_package_root_overlap(self):
        self.args.package = str(self.root)
        with self.assertRaises(ValueError):
            b.run(self.args)

    def test_parent_namespace_refused(self):
        with patch.object(b.os, "readlink", return_value="same"), patch.object(b.socket, "socket") as sock:
            with self.assertRaises(RuntimeError):
                b.loopback_only("same")
            sock.assert_not_called()

    def test_extra_interface_refused(self):
        with patch.object(b.os, "readlink", return_value="different"), patch.object(b, "interfaces", return_value=["lo", "eth0"]), patch.object(b.socket, "socket") as sock:
            with self.assertRaises(RuntimeError):
                b.loopback_only("parent")
            sock.assert_not_called()

    def test_build_proof_failed_no_launch(self):
        with patch.object(b, "call", side_effect=subprocess.CalledProcessError(1, "verify")) as call:
            with self.assertRaises(subprocess.CalledProcessError):
                b.run(self.args)
            self.assertEqual(call.call_count, 1)
            self.assertFalse(Path(self.args.state).exists())

    def test_package_audit_failed_no_launch(self):
        with patch.object(b, "call") as call, patch.object(b.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "audit")):
            with self.assertRaises(subprocess.CalledProcessError):
                b.run(self.args)
            self.assertEqual(call.call_count, 1)
            self.assertFalse(Path(self.args.state).exists())

    def test_previous_runtime_files_no_launch(self):
        with patch.object(b, "call") as call, patch.object(b.subprocess, "run", return_value=self.audit(1)):
            with self.assertRaises(RuntimeError):
                b.run(self.args)
            self.assertEqual(call.call_count, 1)
            self.assertFalse(Path(self.args.state).exists())

    def test_existing_state_no_overwrite(self):
        state = Path(self.args.state)
        state.mkdir()
        (state / "keep").write_text("original")
        with patch.object(b, "call") as call, patch.object(b.subprocess, "run", return_value=self.audit()):
            with self.assertRaises(FileExistsError):
                b.run(self.args)
            self.assertEqual(call.call_count,1)
        self.assertEqual((state / "keep").read_text(),"original")

    def test_nonempty_mountpoint_no_launch(self):
        (self.root / b.CACHES[0] / "previous").write_text("cache")
        with patch.object(b, "call") as call, patch.object(b.subprocess, "run", return_value=self.audit()):
            with self.assertRaises(ValueError):
                b.run(self.args)
            self.assertEqual(call.call_count,1)

    def test_namespace_failure_no_fallback_and_recheck(self):
        with patch.object(b, "call", side_effect=[None, subprocess.CalledProcessError(1,"unshare"), None]) as call, patch.object(b.subprocess, "run", return_value=self.audit()) as audit:
            with self.assertRaises(subprocess.CalledProcessError):
                b.run(self.args)
            self.assertEqual(call.call_count,3)
            self.assertEqual(audit.call_count,2)
            self.assertIn("/usr/bin/unshare",call.call_args_list[1].args[0])

    def test_inside_builds_readonly_root_and_no_host_root(self):
        with patch.object(b, "loopback_only") as loop, patch.object(b, "call") as call:
            b.inside(self.root, Path(self.args.state), Path(self.args.node), "parent")
            loop.assert_called_once_with("parent")
            cmd=call.call_args.args[0]
            self.assertIn("--disable-userns",cmd)
            self.assertIn("--clearenv",cmd)
            self.assertIn("--cap-drop",cmd)
            self.assertIn("--remount-ro",cmd)
            self.assertEqual(cmd[cmd.index("--remount-ro")+1],"/")
            self.assertEqual(cmd.count("--bind"),4)
            self.assertNotIn("--ro-bind-try",cmd)
            self.assertNotIn("/home",cmd)
            self.assertNotIn("/workspace",cmd)


if __name__ == "__main__":
    unittest.main(verbosity=2)
