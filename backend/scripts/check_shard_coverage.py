#!/usr/bin/env python3
"""Prove the CI test shards partition the suite exactly: no test dropped, no test run twice,
and the shards balanced within tolerance by the recorded durations.

Run from backend/ with the test dependency group installed:

    uv run python scripts/check_shard_coverage.py --splits 3

Exit code 1 on any violation, so it can gate a PR.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

TESTS = "app/tests"


def collect(extra: list[str]) -> list[str]:
    """Node ids from `pytest --collect-only`, sorted and de-duplicated."""
    out = subprocess.run(
        ["uv", "run", "pytest", TESTS, "--collect-only", "-q", *extra],
        capture_output=True,
        text=True,
        check=False,
    )
    if out.returncode != 0:
        print(out.stdout[-4000:], file=sys.stderr)
        print(out.stderr[-4000:], file=sys.stderr)
        sys.exit(f"collection failed for {extra or ['(all)']}")
    return [line.strip() for line in out.stdout.splitlines() if "::" in line and not line.startswith(" ")]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--splits", type=int, default=3)
    ap.add_argument("--tolerance", type=float, default=0.10, help="max spread between shard loads")
    ap.add_argument("--durations", type=Path, default=Path(".test_durations"))
    args = ap.parse_args()

    full = collect([])
    full_set = set(full)
    print(f"full collection: {len(full)} node ids ({len(full_set)} unique)")

    # Assign the groups from the same durations file the balance check reads below, otherwise
    # pytest-split falls back to its default .test_durations and we validate the wrong split.
    split_args = ["--splits", str(args.splits), "--durations-path", str(args.durations)]
    groups: dict[int, list[str]] = {}
    for g in range(1, args.splits + 1):
        groups[g] = collect([*split_args, "--group", str(g)])
        print(f"  group {g}: {len(groups[g])} node ids")

    flat = [nid for ids in groups.values() for nid in ids]
    failures: list[str] = []

    if len(flat) != len(set(flat)):
        dupes = len(flat) - len(set(flat))
        failures.append(f"{dupes} node ids assigned to more than one shard")
    missing = full_set - set(flat)
    extra = set(flat) - full_set
    if missing:
        failures.append(f"{len(missing)} node ids in no shard, e.g. {sorted(missing)[:3]}")
    if extra:
        failures.append(f"{len(extra)} node ids collected only under a shard, e.g. {sorted(extra)[:3]}")

    durations: dict[str, float] = {}
    if args.durations.exists():
        durations = json.loads(args.durations.read_text())
    else:
        print(f"warning: {args.durations} missing, balance not checked", file=sys.stderr)

    if durations:
        # Match pytest-split: durations are restricted to the collected tests, and any test
        # without a recorded duration is weighted at that set's mean, not zero.
        recorded = {nid: durations[nid] for nid in full_set if nid in durations}
        fallback = sum(recorded.values()) / len(recorded) if recorded else 1.0
        loads = {g: sum(recorded.get(nid, fallback) for nid in ids) for g, ids in groups.items()}
        total = sum(loads.values()) or 1.0
        spread = (max(loads.values()) - min(loads.values())) / total
        for g, load in loads.items():
            print(f"  group {g} load: {load:7.1f}s  ({100 * load / total:4.1f}% of total load)")
        print(f"  spread: {100 * spread:.1f}% (tolerance {100 * args.tolerance:.0f}%)")
        if spread > args.tolerance:
            failures.append(f"shard loads spread {100 * spread:.1f}% > {100 * args.tolerance:.0f}%")
        unknown = [nid for nid in full_set if nid not in recorded]
        if unknown:
            print(
                f"  note: {len(unknown)} node ids absent from {args.durations.name} "
                f"(estimated at the {fallback:.2f}s recorded mean, as pytest-split does)"
            )
    else:
        print("  balance: skipped (no durations file)")

    if failures:
        for f in failures:
            print(f"FAIL: {f}", file=sys.stderr)
        return 1
    print("OK: shards partition the suite exactly and are balanced")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
