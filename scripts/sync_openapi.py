#!/usr/bin/env python3
"""Copy openapi.json from firebim-api-server, or check that the copy matches its source.

    sync_openapi.py sync --ref main                      # from GitHub
    sync_openapi.py sync --ref feature/x --local ../firebim-api-server   # from a local clone
    sync_openapi.py check                                # CI: openapi.json matches the recorded commit

`sync` resolves the ref to a commit, writes that commit's openapi.json in canonical form
(format_openapi.py) and records the source in openapi-source.json. `check` downloads the spec of
the recorded commit from GitHub and fails unless openapi.json is its canonical form, so a
hand-edited or half-updated copy can't be merged. The commit must have been pushed.

`check` also validates the record itself: the repository must be firebim-api-server, the commit
a full SHA (a branch name would make the check follow a moving target), and the commit must be on
the recorded ref: the ref itself for a tag or a commit, the branch's head or an earlier commit of
it for a branch. A branch that no longer exists, for example after its pull request was merged,
fails the check: sync again from the branch the work went into.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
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


REMOTE = f"https://github.com/{REPOSITORY}.git"


def lookup_remote(ref: str) -> tuple[str, str] | None:
    """(kind, commit) of a branch, tag or commit of the API repository, or None if there is no such ref."""
    if SHA.match(ref):
        return "commit", ref
    lines = git("ls-remote", REMOTE, ref, f"refs/tags/{ref}^{{}}").splitlines()
    # an annotated tag lists the tag object and, with ^{}, the commit it points to: prefer the commit
    commits = {name: sha for sha, name in (line.split("\t") for line in lines)}
    for name, kind in ((f"refs/tags/{ref}^{{}}", "tag"), (f"refs/heads/{ref}", "branch"), (f"refs/tags/{ref}", "tag")):
        if name in commits:
            return kind, commits[name]
    return None


def resolve_remote(ref: str) -> str:
    found = lookup_remote(ref)
    if found is None:
        sys.exit(f"{ref!r} is not a branch, tag or commit of {REPOSITORY}")
    return found[1]


def branch_contains(branch: str, commit: str) -> bool:
    """Whether `commit` is the head of `branch` in the API repository or an earlier commit of it."""
    with tempfile.TemporaryDirectory() as directory:
        repo = Path(directory)
        git("init", "-q", "--bare", cwd=repo)
        # commits only (no trees or files): enough to walk the branch's history
        git("fetch", "-q", "--filter=tree:0", "--no-tags", REMOTE, f"refs/heads/{branch}", cwd=repo)
        result = subprocess.run(
            ["git", "merge-base", "--is-ancestor", commit, "FETCH_HEAD"], cwd=repo, capture_output=True, text=True
        )
        return result.returncode == 0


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


def source_problem(source: dict) -> str | None:
    """Why openapi-source.json cannot be trusted, or None."""
    repository, ref, commit = source.get("repository"), source.get("ref"), source.get("commit")
    if repository != REPOSITORY:
        return f"its repository is {repository!r}, not {REPOSITORY}"
    if not isinstance(commit, str) or not SHA.match(commit):
        return f"its commit {commit!r} is not a full commit SHA"
    if not isinstance(ref, str) or not ref:
        return "it names no ref"
    found = lookup_remote(ref)
    if found is None:
        return f"{ref!r} is no longer a branch, tag or commit of {REPOSITORY}"
    kind, head = found
    if kind == "branch":
        if head != commit and not branch_contains(ref, commit):
            return f"commit {commit[:12]} is not on branch {ref} (its head is {head[:12]})"
    elif kind == "commit" and head != commit:
        return f"its ref and its commit name different commits ({head[:12]}, {commit[:12]})"
    elif head != commit:
        return f"tag {ref} is commit {head[:12]}, not {commit[:12]}"
    return None


def check() -> int:
    source = json.loads(SOURCE.read_text(encoding="utf-8"))
    problem = source_problem(source)
    if problem is not None:
        print(
            f"openapi-source.json is not a valid record: {problem}. Run `make sync-api REF=<ref>`.",
            file=sys.stderr,
        )
        return 1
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
