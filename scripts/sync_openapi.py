#!/usr/bin/env python3
"""Copy openapi.json from firebim-api-server, or check that the copy matches its source.

    sync_openapi.py sync --ref main                      # from GitHub
    sync_openapi.py sync --ref feature/x --local ../firebim-api-server   # from a local clone
    sync_openapi.py check                                # CI: openapi.json matches the recorded commit

`sync` resolves the ref to a commit, writes that commit's openapi.json in canonical form
(format_openapi.py) and records the source in openapi-source.json. `check` downloads the spec of
the recorded commit from GitHub and fails unless openapi.json is its canonical form, so a
hand-edited or half-updated copy can't be merged. The commit must have been pushed.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

from format_openapi import canonical

ROOT = Path(__file__).resolve().parent.parent
SPEC = ROOT / "openapi.json"
SOURCE = ROOT / "openapi-source.json"
REPOSITORY = "FireBIM-org/firebim-api-server"
SHA = re.compile(r"^[0-9a-f]{40}$")


def git(*args: str, cwd: Path | None = None) -> str:
    return subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True).stdout


def resolve_remote(ref: str) -> str:
    if SHA.match(ref):
        return ref
    lines = git("ls-remote", f"https://github.com/{REPOSITORY}.git", ref, f"refs/tags/{ref}^{{}}").splitlines()
    # an annotated tag lists the tag object and, with ^{}, the commit it points to: prefer the commit
    commits = {name: sha for sha, name in (line.split("\t") for line in lines)}
    for name in (f"refs/tags/{ref}^{{}}", f"refs/heads/{ref}", f"refs/tags/{ref}"):
        if name in commits:
            return commits[name]
    sys.exit(f"{ref!r} is not a branch, tag or commit of {REPOSITORY}")


def remote_spec(commit: str) -> str:
    url = f"https://raw.githubusercontent.com/{REPOSITORY}/{commit}/openapi.json"
    try:
        with urllib.request.urlopen(url, timeout=30) as response:
            return response.read().decode("utf-8")
    except OSError as exc:
        sys.exit(f"Could not download {url}: {exc}. Has the commit been pushed?")


def sync(ref: str, local: Path | None) -> None:
    if local is not None:
        commit = git("rev-parse", "--verify", f"{ref}^{{commit}}", cwd=local).strip()
        text = git("show", f"{commit}:openapi.json", cwd=local)
    else:
        commit = resolve_remote(ref)
        text = remote_spec(commit)
    SPEC.write_text(canonical(text), encoding="utf-8")
    source = {"repository": REPOSITORY, "ref": ref, "commit": commit}
    SOURCE.write_text(json.dumps(source, indent=2) + "\n", encoding="utf-8")
    print(f"openapi.json from {REPOSITORY} {ref} ({commit[:12]})")


def check() -> int:
    source = json.loads(SOURCE.read_text(encoding="utf-8"))
    commit = source["commit"]
    expected = canonical(remote_spec(commit))
    if SPEC.read_text(encoding="utf-8") == expected:
        print(f"openapi.json matches {source['repository']} {source['ref']} ({commit[:12]})")
        return 0
    print(
        f"openapi.json does not match {source['repository']} at {commit[:12]} ({source['ref']}), "
        "as openapi-source.json says. Run `make sync-api REF=<ref>` instead of editing it.",
        file=sys.stderr,
    )
    return 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    sync_parser = commands.add_parser("sync", help="copy openapi.json from firebim-api-server")
    sync_parser.add_argument("--ref", required=True, help="branch, tag or commit of firebim-api-server")
    sync_parser.add_argument("--local", type=Path, help="read from this local clone instead of GitHub")
    commands.add_parser("check", help="check openapi.json against openapi-source.json")
    args = parser.parse_args()

    if args.command == "sync":
        sync(args.ref, args.local)
        return 0
    return check()


if __name__ == "__main__":
    raise SystemExit(main())
