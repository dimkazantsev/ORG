"""Strict offline comparison with an independently pinned reference digest."""
import argparse, hashlib, json, re, sys
from pathlib import Path

ROLES = {"anon", "authenticated", "service_role"}
HEX = re.compile(r"[0-9a-f]{64}")
def distinct(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ValueError(f"duplicate object key: {key}")
        out[key] = value
    return out

def load(raw):
    obj = json.loads(raw, object_pairs_hook=distinct)
    if not isinstance(obj, dict) or set(obj) != {"functions", "scope", "pg_major", "server_encoding"}:
        raise ValueError("invalid catalog envelope")
    if obj["scope"] != "disposable-qa-public-functions-v1" or type(obj["pg_major"]) is not int or obj["server_encoding"] != "UTF8":
        raise ValueError("unsupported catalog scope or encoding")
    fs = obj["functions"]
    if not isinstance(fs, dict) or not any(k.startswith("public.qwiz_submit_answer(") for k in fs):
        raise ValueError("missing reviewed API anchor")
    for signature, f in fs.items():
        if not signature.startswith("public.") or not isinstance(f, dict) or set(f) != {"sha256", "owner", "grants", "effective_execute"}:
            raise ValueError("invalid function record")
        if not isinstance(f["sha256"], str) or not HEX.fullmatch(f["sha256"]) or not isinstance(f["owner"], str) or not f["owner"]:
            raise ValueError("invalid definition digest or owner")
        effective = f["effective_execute"]
        if not isinstance(effective, dict) or set(effective) != ROLES or any(type(v) is not bool for v in effective.values()):
            raise ValueError("incomplete effective execute")
        grants = f["grants"]
        if not isinstance(grants, list) or any(
            not isinstance(g, list) or len(g) != 4 or
            not all(isinstance(s, str) and s for s in g[:3]) or g[2] != "EXECUTE" or
            type(g[3]) is not bool for g in grants
        ) or len({tuple(g) for g in grants}) != len(grants):
            raise ValueError("invalid direct grants")
        f["grants"] = sorted(grants)
    return obj

def compare(base, current):
    if (base["pg_major"], base["server_encoding"]) != (current["pg_major"], current["server_encoding"]):
        raise ValueError("different engine major or encoding")
    a,b = base["functions"],current["functions"]
    return {
        "reference_count": len(a), "current_count": len(b),
        "missing": sorted(a.keys() - b.keys()), "unexpected": sorted(b.keys() - a.keys()),
        "changed": {k: sorted(part for part in a[k] if a[k][part] != b[k][part]) for k in sorted(a.keys() & b.keys()) if a[k] != b[k]},
    }

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("current", type=Path)
    parser.add_argument("--reference-sha256", required=True)
    arg = parser.parse_args()
    try:
        raw = arg.reference.read_bytes()
        if hashlib.sha256(raw).hexdigest() != arg.reference_sha256:
            raise ValueError("reference does not match independently pinned SHA-256")
        result = compare(load(raw),load(arg.current.read_bytes()))
    except (OSError,ValueError) as err:
        print(f"REFUSED: {err}",file=sys.stderr)
        return 2
    print(json.dumps(result,sort_keys=True,ensure_ascii=False))
    return 1 if any(result[k] for k in ("missing","unexpected","changed")) else 0
if __name__ == "__main__":
    sys.exit(main())
