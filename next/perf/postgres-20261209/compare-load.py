"""Summarize paired runs on a disposable DB; never connects to any database."""
import json
import statistics
import sys

TIERS = (6, 15, 30, 40, 60, 80, 100)
METRICS = ("p50_rpc_roundtrip_ms", "p95_rpc_roundtrip_ms",
           "p99_rpc_roundtrip_ms", "sampled_waiter_ms", "peak_sampled_lock_waiters")
runs = {}
context = None
with open(sys.argv[1], encoding="utf-8") as source:
    for line in source:
        row = json.loads(line)
        if "variant" in row:
            context = (row["pair"], row["variant"])
            continue
        if row.get("artificial_hold_ms") != 0:
            continue
        assert context is not None
        key = (*context, row["players"])
        assert key not in runs, key
        assert row["accepted"] == row["players"] and row["score"] == 10 * row["players"]
        assert row["phase"] == "result" and row["overlap"] and row["duplicate_rejected"]
        runs[key] = row
expected = {(p, v, n) for p in (1, 2, 3)
            for v in ("baseline", "candidate") for n in TIERS}
assert set(runs) == expected, "Missing or unexpected independent-session results"
for n in TIERS:
    report = {"players": n, "pairs": 3}
    for metric in METRICS:
        baseline = [runs[p, "baseline", n][metric] for p in (1, 2, 3)]
        candidate = [runs[p, "candidate", n][metric] for p in (1, 2, 3)]
        paired_pct = [(c-b)/b*100 for b,c in zip(baseline,candidate) if b > 0]
        report[metric] = {
            "baseline_median": statistics.median(baseline),
            "candidate_median": statistics.median(candidate),
            "paired_change_pct_median": round(statistics.median(paired_pct), 2) if paired_pct else None,
            "baseline_runs": baseline, "candidate_runs": candidate,
        }
    print(json.dumps(report))
