#!/usr/bin/env python3
"""Field-level diff of web/data/entries.js between two git revisions.

The export is a single minified line, so a normal diff is unreadable. This
parses both revisions and reports what actually changed per entry, ignoring
the generated_at timestamp (dataVersion only hashes entry identities, so it
does not move for description edits).

    python3 tools/diff_entries.py                # HEAD vs working tree
    python3 tools/diff_entries.py 1ac4371 HEAD   # between two commits
    python3 tools/diff_entries.py HEAD WORKTREE  # explicit working tree
"""
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "web", "data", "entries.js")


def load(spec):
    if spec.upper() == "WORKTREE":
        with open(DATA, encoding="utf-8") as fh:
            text = fh.read()
    else:
        out = subprocess.run(["git", "show", f"{spec}:web/data/entries.js"],
                             cwd=ROOT, capture_output=True, text=True)
        if out.returncode != 0:
            sys.exit(f"cannot read web/data/entries.js at {spec}: "
                     f"{out.stderr.strip()}")
        text = out.stdout
    return json.loads(text[text.index("{"):text.rindex("}") + 1])


def main():
    a_spec = sys.argv[1] if len(sys.argv) > 1 else "HEAD"
    b_spec = sys.argv[2] if len(sys.argv) > 2 else "WORKTREE"
    a, b = load(a_spec), load(b_spec)
    if a.get("generated_at") != b.get("generated_at"):
        print(f"generated_at: {a.get('generated_at')} -> {b.get('generated_at')}")
    for key in ("dataVersion", "counts", "sources"):
        if a.get(key) != b.get(key):
            print(f"{key} changed")
    ea = {(e["f"], e["n"]): e for e in a["entries"]}
    eb = {(e["f"], e["n"]): e for e in b["entries"]}
    for k in sorted(eb.keys() - ea.keys()):
        print(f"+ added   {k[0]}#{k[1]} {eb[k]['name']}")
    for k in sorted(ea.keys() - eb.keys()):
        print(f"- removed {k[0]}#{k[1]} {ea[k]['name']}")
    changed = [k for k in ea.keys() & eb.keys() if ea[k] != eb[k]]
    print(f"{len(changed)} entries changed")
    for k in sorted(changed):
        x, y = ea[k], eb[k]
        print(f"* {k[0]}#{k[1]} {y['name']}")
        for field in sorted(set(x) | set(y)):
            if x.get(field) != y.get(field):
                pad = " " * len(field)
                print(f"    {field}: {str(x.get(field))[:160]!r}")
                print(f"    {pad}  -> {str(y.get(field))[:160]!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
