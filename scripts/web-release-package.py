"""Local synthetic release archive; no package installation or network I/O."""
import argparse
import gzip
import hashlib
import os
import pathlib
import shutil
import stat
import tarfile

ROOTS = ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json",
         "turbo.json", "vercel.json", "apps", "packages", "node_modules")
CACHE = tuple(f"apps/{app}/.next/{suffix}" for app in ("web", "website")
              for suffix in ("cache", "diagnostics", "trace"))
RUNTIME = tuple(f"apps/{app}/.next/{suffix}" for app in ("web", "website")
                for suffix in ("cache", "server/route-cache"))
MAX_FILES = 150000
MAX_BYTES = 4 * 1024**3


def below(name, roots):
    return any(name == root or name.startswith(root + "/") for root in roots)


def name_ok(name):
    parts = name.split("/")
    if (not name or name.startswith("/") or "\\" in name or any(
            p in ("", ".", "..", ".git", ".npmrc") or p.startswith(".env")
            for p in parts) or parts[0] not in ROOTS
            or (below(name, ("apps/mobile",)) and name not in
                ("apps/mobile", "apps/mobile/package.json"))):
        raise ValueError("Disallowed archive path")
    return parts


def scan(root, omit=()):
    def walk(directory):
        for child in sorted(directory.iterdir()):
            name = child.relative_to(root).as_posix()
            if below(name, omit):
                continue
            name_ok(name)
            st = child.lstat()
            if stat.S_ISLNK(st.st_mode):
                yield name, child, "link"
            elif stat.S_ISDIR(st.st_mode):
                yield name, child, "dir"
                yield from walk(child)
            elif stat.S_ISREG(st.st_mode):
                yield name, child, "file"
            else:
                raise ValueError("Nonregular file")
    yield from walk(root)


def validate(members):
    if not members or len(members) > MAX_FILES:
        raise ValueError("Archive entry limit")
    by_name = {}
    total = 0
    for m in members:
        parts = name_ok(m.name)
        if m.name in by_name or m.mode & ~0o777 or not (m.isfile() or m.isdir() or m.issym()):
            raise ValueError("Duplicate, privileged, or unsupported archive member")
        if m.size < 0 or (not m.isfile() and m.size != 0):
            raise ValueError("Invalid member size")
        total += m.size
        if total > MAX_BYTES:
            raise ValueError("Archive byte limit")
        if m.issym() and (not m.linkname or m.linkname.startswith("/") or "\\" in m.linkname):
            raise ValueError("Unsafe link")
        by_name[m.name] = m
    for name, m in by_name.items():
        parts = name.split("/")
        for i in range(1, len(parts)):
            parent = by_name.get("/".join(parts[:i]))
            if parent is None or not parent.isdir():
                raise ValueError("Missing directory or linked ancestor")
        if m.issym():
            # Resolve all relative link chains against the manifest, never disk.
            pending = parts[:-1] + m.linkname.split("/")
            resolved = []
            hops = 0
            while pending:
                p = pending.pop(0)
                if p in ("", "."):
                    continue
                if p == "..":
                    if not resolved:
                        raise ValueError("Escaping symlink")
                    resolved.pop()
                    continue
                resolved.append(p)
                target = by_name.get("/".join(resolved))
                if target is None:
                    raise ValueError("Missing link target")
                if target.issym():
                    hops += 1
                    if hops > 100:
                        raise ValueError("Cyclic symlink")
                    resolved.pop()
                    pending = target.linkname.split("/") + pending
                elif pending and not target.isdir():
                    raise ValueError("Link traverses non-directory")
            if not resolved:
                raise ValueError("Link to archive root")
    return by_name


def pack(root, output):
    entries = list(scan(root, CACHE))
    members = []
    for name, p, kind in entries:
        st = p.lstat()
        m = tarfile.TarInfo(name)
        m.mode = stat.S_IMODE(st.st_mode) & 0o777
        m.mtime = m.uid = m.gid = 0
        if kind == "link":
            m.type, m.linkname = tarfile.SYMTYPE, os.readlink(p)
        elif kind == "dir":
            m.type = tarfile.DIRTYPE
        else:
            m.size = st.st_size
        members.append(m)
    validate(members)
    with output.open("xb") as raw, gzip.GzipFile(filename="", fileobj=raw, mtime=0, compresslevel=6) as gz, tarfile.open(fileobj=gz, mode="w|", format=tarfile.PAX_FORMAT) as tar:
        for (_, p, kind), m in zip(entries, members):
            if kind == "file":
                with p.open("rb") as f:
                    tar.addfile(m, f)
            else:
                tar.addfile(m)
    output.chmod(0o400)
    return len(members)


def restore(archive, dest):
    # Destination must not exist; no shared inode, symlink or overwrite.
    dest.mkdir(mode=0o700)
    try:
        with tarfile.open(archive, "r:gz") as tar:
            members = tar.getmembers()
            validate(members)
            for m in members:
                if m.isdir():
                    (dest / m.name).mkdir(mode=0o700, parents=True, exist_ok=True)
            for m in members:
                if m.isfile():
                    with tar.extractfile(m) as src, (dest / m.name).open("xb") as out:
                        shutil.copyfileobj(src, out)
                    (dest / m.name).chmod(m.mode)
            for m in members:
                if m.issym():
                    (dest / m.name).symlink_to(m.linkname)
            for m in reversed(members):
                if m.isdir():
                    (dest / m.name).chmod(m.mode)
    except BaseException:
        shutil.rmtree(dest)
        raise
    return len(members)


def sha(stream):
    h = hashlib.sha256()
    while chunk := stream.read(1024 * 1024):
        h.update(chunk)
    return h.digest()


def audit(archive, root):
    entries = {name: (p, kind) for name, p, kind in scan(root)}
    added = []
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        validate(members)
        for m in members:
            if m.name not in entries:
                raise ValueError("Missing sealed member")
            p, kind = entries.pop(m.name)
            expected = "file" if m.isfile() else "dir" if m.isdir() else "link"
            if kind != expected or (kind != "link" and stat.S_IMODE(p.lstat().st_mode) != m.mode):
                raise ValueError("Sealed type or mode changed")
            if kind == "file":
                with p.open("rb") as actual, tar.extractfile(m) as original:
                    if p.stat().st_size != m.size or sha(actual) != sha(original):
                        raise ValueError("Sealed bytes changed")
            if kind == "link" and os.readlink(p) != m.linkname:
                raise ValueError("Sealed link changed")
        for name, (_, kind) in entries.items():
            if not below(name, RUNTIME) or kind not in ("dir", "file"):
                raise ValueError("Unexpected runtime addition")
            if kind == "file":
                added.append(name)
    return {"sealedEntries": len(members), "runtimeFiles": len(added)}


if __name__ == "__main__":
    import json
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("pack", "restore", "audit"))
    parser.add_argument("first", type=pathlib.Path)
    parser.add_argument("second", type=pathlib.Path)
    args = parser.parse_args()
    print(json.dumps({"pack": pack, "restore": restore, "audit": audit}[args.command](args.first, args.second)))
