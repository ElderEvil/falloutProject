# Recorded test durations

`test_durations.json` holds the runtimes pytest-split uses to balance the CI shards. It is
generated, not hand-written, and it is deliberately **partial**: only tests at or above
0.5 s are recorded (116 of 5,464, 49% of the suite's recorded time). Everything faster is
split by count, which is accurate enough at that scale and keeps the file at ~14 KB instead
of 723 KB.

The shards use `--splitting-algorithm least_duration`, which places the slowest test into the
least-loaded group and spreads unrecorded tests evenly. `duration_based_chunks` (the default)
must **not** be used here: it puts every test it has no record for into the trailing chunk, so
a partial file would wreck the split.

## Refreshing

Record the full suite, then trim:

```bash
cd backend
uv run pytest app/tests -n auto --store-durations --durations-path ci/test_durations.json

uv run python - <<'PY'
import json
from pathlib import Path

path = Path("ci/test_durations.json")
durations = json.loads(path.read_text())
kept = {k: round(v, 3) for k, v in sorted(durations.items()) if v >= 0.5}
path.write_text(json.dumps(kept, indent=0, sort_keys=True) + "\n")
print(f"{len(kept)} of {len(durations)} tests kept")
PY
```

Then run `uv run python scripts/check_shard_coverage.py` to confirm the partition and the
balance before committing. Refresh when the guard reports a spread above its 10% tolerance,
which is the signal that the recorded set has drifted.
