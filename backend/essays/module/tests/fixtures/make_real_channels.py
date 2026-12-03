"""Build ``real_channels.json``: what real ND2 headers recorded, without anything personal.

The repository is public. Each file is named only by a label (``file_01`` ...), and
a channel keeps only its name, the optical-configuration name AFTER the colon (the
prefix is the camera and light path), the light path, the excitation and the bit
depth. No file path, operator name or plane description leaves the container.

    --one DIR --label file_NN     one JSON line for the single .nd2 in DIR
    --merge LINES --out OUT       the fixture from those lines, and its counts

The lines come from ``read_header`` itself, so the frozen table tests the same
reader the runs use. Real files are read one copy at a time, never in place.
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from mt_pipeline.layout import classify_channel, config_suffix, read_header  # noqa: E402


def one(folder: Path, label: str) -> dict:
    (path,) = sorted(Path(folder).glob("*.nd2"))
    h = read_header(path, path.parent)
    if h.error is not None:
        # The message may carry the path; only the label may leave.
        raise SystemExit(f"{label}: the header could not be read")
    return {"file": label, "wellId": h.well_id, "positions": h.positions, "frames": h.frames,
            "height": h.height, "width": h.width,
            "channels": [{"index": c.index, "name": c.name, "config": config_suffix(c.config),
                          "light": c.light, "excitationNm": c.excitation_nm, "bits": c.bits}
                         for c in h.channels]}


def merge(lines: Path, out: Path) -> Counter:
    files = sorted((json.loads(line) for line in Path(lines).read_text().splitlines() if line.strip()),
                   key=lambda f: f["file"])
    if len({f["file"] for f in files}) != len(files):
        raise SystemExit("a label occurs twice: the lines were appended more than once")
    Path(out).write_text(json.dumps({"version": 1, "files": files}, indent=1, ensure_ascii=True) + "\n")
    counts = Counter()
    for f in files:
        for c in f["channels"]:
            role, why = classify_channel(c["name"], c["config"], c["light"], c["excitationNm"])
            counts[role or ("conflict" if why.startswith("conflict") else "unknown")] += 1
    counts["files"], counts["channels"] = len(files), sum(len(f["channels"]) for f in files)
    return counts


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--one", type=Path)
    ap.add_argument("--label")
    ap.add_argument("--merge", type=Path)
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    if a.one is not None and a.label:
        print(json.dumps(one(a.one, a.label), ensure_ascii=True, separators=(",", ":")))
        return 0
    if a.merge is not None and a.out is not None:
        c = merge(a.merge, a.out)
        print(" ".join(f"{k}={c[k]}" for k in ("files", "channels", "trace", "measure", "unknown", "conflict")))
        return 0
    ap.error("use --one DIR --label file_NN, or --merge LINES --out OUT")
    return 2


if __name__ == "__main__":
    sys.exit(main())
