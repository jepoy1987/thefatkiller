"""Linux-only, local synthetic rehearsal. No fallback to an unsandboxed runtime."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import socket
import stat
import struct
import subprocess
import sys

HERE = Path(__file__).resolve().parent
CACHES = tuple(f"apps/{app}/.next/{suffix}" for app in ("web", "website")
               for suffix in ("cache", "server/route-cache"))
HARNESS = ("web-runtime-probe.mjs", "web-release-smoke.mjs",
           "web-security-headers-smoke.mjs")


def private_dir(p):
    s = p.lstat()
    if p.resolve() != p or not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077:
        raise ValueError("Expected canonical private owner-only directory")


def interfaces():
    return [line.split(":")[0].strip() for line in Path("/proc/net/dev").read_text().splitlines()[2:] if ":" in line]


def call(args):
    result = subprocess.run([str(a) for a in args], check=True, close_fds=True,
                            env={"PATH": "/usr/bin:/bin", "PYTHONDONTWRITEBYTECODE": "1"})
    return result


def loopback_only(parent_net):
    if os.readlink("/proc/self/ns/net") == parent_net or interfaces() != ["lo"]:
        raise RuntimeError("Expected a newly isolated loopback-only network namespace")
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        flags = fcntl.ioctl(s, 0x8913, struct.pack("16sh", b"lo", 0))
        # Enable loopback only inside the freshly created namespace.
        fcntl.ioctl(s, 0x8914, struct.pack("16sh", b"lo", struct.unpack("16sh", flags[:18])[1] | 1))
    with socket.socket() as listener, socket.socket() as client:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        client.settimeout(2)
        client.connect(listener.getsockname())
        conn, _ = listener.accept()
        conn.close()
    if interfaces() != ["lo"]:
        raise RuntimeError("Unexpected network interface")


def inside(root, state, node, parent_net):
    loopback_only(parent_net)
    # Do not bind host root, home, workspace, /run, host /proc or credentials.
    cmd = ["/usr/bin/bwrap", "--unshare-user", "--unshare-pid", "--unshare-ipc",
           "--unshare-uts", "--disable-userns", "--uid", "1000", "--gid", "1000",
           "--cap-drop", "ALL", "--new-session", "--die-with-parent",
           "--clearenv", "--ro-bind", str(root), "/release",
           "--ro-bind", str(node), "/runtime/node",
           "--ro-bind", "/usr/lib", "/usr/lib", "--ro-bind", "/lib", "/lib",
           "--ro-bind", "/lib64", "/lib64", "--proc", "/proc", "--dev", "/dev",
           "--tmpfs", "/tmp", "--dir", "/tmp/home", "--chdir", "/release",
           "--setenv", "HOME", "/tmp/home", "--setenv", "TMPDIR", "/tmp",
           "--setenv", "PATH", "/runtime", "--setenv", "CI", "1",
           "--setenv", "NEXT_TELEMETRY_DISABLED", "1", "--setenv", "NODE_ENV", "production"]
    for i, rel in enumerate(CACHES):
        cmd += ["--bind", str(state / f"cache-{i}"), "/release/" + rel]
    for name in HARNESS:
        cmd += ["--ro-bind", str(HERE / name), "/harness/" + name]
    cmd += ["--remount-ro", "/", "--", "/runtime/node", "/harness/web-runtime-probe.mjs"]
    call(cmd)


def run(args):
    root, state, node, pnpm, pkg, proof, pub = (Path(getattr(args, k)) for k in
        ("root", "state", "node", "pnpm", "package", "proof", "build_pub"))
    if not all(p.is_absolute() and p.resolve() == p for p in (root, state, node, pnpm, pkg, proof, pub)):
        raise ValueError("Paths must be absolute and canonical")
    private_dir(root)
    private_dir(state.parent)
    private_dir(pkg)
    if state == root or state.is_relative_to(root) or root.is_relative_to(state) or state.is_relative_to(pkg) or pkg.is_relative_to(state) or root.is_relative_to(pkg) or pkg.is_relative_to(root):
        raise ValueError("Release, sealed package and runtime state must be separate")
    if shutil.which("unshare") != "/usr/bin/unshare" or not Path("/usr/bin/bwrap").is_file():
        raise RuntimeError("Required isolation tools unavailable")
    pkg_script = HERE / "web-release-package.mjs"
    proof_script = HERE / "web-release-provenance.mjs"
    def verify():
        call([node, proof_script, "verify", root, pnpm, proof, pub, args.build_pin])
        result = subprocess.run([str(x) for x in (node, pkg_script, "audit", pkg, args.package_pin,
                                proof, pnpm, pub, args.build_pin, root)],
                                check=True, close_fds=True, capture_output=True, text=True,
                                env={"PATH": "/usr/bin:/bin"})
        data = json.loads(result.stdout)
        if not data["sealedVerified"] or data["runtimeFiles"] != 0:
            raise RuntimeError("Release not pristine")
        print(json.dumps({"pristine": True, **data}), flush=True)
    # Never start an unverified or previously served working tree.
    verify()
    state.mkdir(mode=0o700)
    for i, rel in enumerate(CACHES):
        target = root / rel
        if target.resolve() != target or (target.exists() and (not target.is_dir() or any(target.iterdir()))):
            raise ValueError("Cache mountpoint must be empty and unlinked")
        target.mkdir(mode=0o700, exist_ok=True)
        (state / f"cache-{i}").mkdir(mode=0o700)
    parent_net = os.readlink("/proc/self/ns/net")
    try:
        call(["/usr/bin/unshare", "--user", "--map-root-user", "--net", "--",
              sys.executable, HERE / Path(__file__).name, "inside", root, state, node, parent_net])
    finally:
        # Verify pristine mounted source and original package even if workload fails.
        verify()
    counts = []
    for i, rel in enumerate(CACHES):
        directory = state / f"cache-{i}"
        count = 0
        for folder, dirs, files in os.walk(directory, followlinks=False):
            for name in dirs + files:
                p = Path(folder) / name
                mode = p.lstat().st_mode
                if not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                    raise RuntimeError("Nonregular external cache entry")
                count += int(stat.S_ISREG(mode))
        counts.append({"mount": rel, "files": count})
    print(json.dumps({"runtimeBoundaryPassed": True, "externalCaches": counts}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="mode", required=True)
    outer = sub.add_parser("run")
    for name in ("root", "state", "node", "pnpm", "package", "proof", "build_pub", "build_pin", "package_pin"):
        outer.add_argument(name)
    inner = sub.add_parser("inside")
    for name in ("root", "state", "node", "parent_net"):
        inner.add_argument(name)
    args = parser.parse_args()
    if args.mode == "run":
        run(args)
    else:
        inside(Path(args.root), Path(args.state), Path(args.node), args.parent_net)
