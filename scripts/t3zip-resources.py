#!/usr/bin/env python3
"""One macOS snapshot of local T3 agent trees. No daemon or transcript access."""
import os
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

AGENTS = {"claude", "codex", "antigravity"}
HOSTS = {"T3 Zip", "T3 Code", "t3", "t3-code"}


def capture(*args):
    return subprocess.run(args, capture_output=True, text=True, errors="replace", timeout=12)


def processes():
    result = capture("ps", "-axo", "pid=,ppid=,pcpu=,rss=,comm=")
    result.check_returncode()
    rows = {}
    for line in result.stdout.splitlines():
        parts = line.split(None, 4)
        if len(parts) == 5 and parts[0].isdigit():
            pid, parent, cpu, rss, path = parts
            rows[int(pid)] = (int(parent), float(cpu), int(rss), os.path.basename(path))
    return rows


def ownership(rows):
    # Count every descendant once, even when agents launch nested commands.
    groups = defaultdict(list)
    for pid in rows:
        cursor, owner, seen = pid, None, set()
        while cursor in rows and cursor not in seen:
            seen.add(cursor)
            parent, _, _, name = rows[cursor]
            if name in AGENTS:
                owner = cursor
            if name in HOSTS:
                if owner is not None:
                    groups[owner].append(pid)
                break
            cursor = parent
    return groups


def locations(owners):
    if not owners:
        return {}
    result = capture("lsof", "-nP", "-a", "-p", ",".join(map(str, owners)), "-d", "cwd", "-Fpn")
    paths = {}
    pid = None
    for line in result.stdout.splitlines():
        if line.startswith("p") and line[1:].isdigit():
            pid = int(line[1:])
        if line.startswith("n/") and pid in owners:
            paths[pid] = Path(line[1:])
    return paths


def label(path, home):
    if not path or not path.is_relative_to(home):
        return "unknown"
    parts = path.relative_to(home).parts
    if not parts:
        return "home / shared"
    if parts[0] in {".t3", ".t3-zip"}:
        if len(parts) >= 3 and parts[1] == "worktrees":
            return parts[2] + " (worktree)"
        return "T3 scratch / shared"
    if parts[0] in {"Cleanup", "Projects"} and len(parts) > 1:
        return parts[1]
    return parts[0]


def main():
    rows = processes()
    groups = ownership(rows)
    paths = locations(groups)
    # Confirm the exact shim path without printing process arguments.
    proxies = set()
    python = [str(i) for ids in groups.values() for i in ids
              if rows[i][3].lower().startswith("python")]
    if python:
        args = capture("ps", "-p", ",".join(python), "-o", "pid=,args=")
        for line in args.stdout.splitlines():
            fields = line.split(None, 3)
            if len(fields) >= 3 and fields[0].isdigit() and fields[2].endswith("/.local/bin/lazy-mcp"):
                proxies.add(int(fields[0]))
    print("Local T3 providers and children. CPU 100% = one core. RSS counts shared pages more than once.")
    print("   PID  Provider        CPU %  RSS MiB  Procs  MCP native/Python  Provider folder")
    stats = []
    for root, ids in groups.items():
        cpu = sum(rows[i][1] for i in ids)
        rss = sum(rows[i][2] for i in ids) / 1024
        native = sum(rows[i][3] == "lazy-mcp-cache" for i in ids)
        helpers = f"{native}/{len(proxies.intersection(ids))}"
        folder = label(paths.get(root), Path.home())
        folder = "".join(c for c in folder if c.isprintable())
        stats.append((cpu, rss, root, len(ids), helpers, folder))
    for cpu, rss, pid, count, helpers, folder in sorted(stats, reverse=True):
        print(f"{pid:6}  {rows[pid][3]:13} {cpu:6.1f}  {rss:7.0f}  {count:5}  {helpers:>17}  {folder}")
    if not stats:
        print("No local Claude, Codex or Antigravity processes found under T3.")
    print("Shared providers may serve multiple projects. Detached jobs are outside these totals.")


if __name__ == "__main__":
    try:
        main()
    except (subprocess.SubprocessError, OSError) as exc:
        sys.exit(f"Resource snapshot unavailable ({type(exc).__name__})")
