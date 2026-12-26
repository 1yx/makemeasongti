"""Reproduce the author's pinned order.tsv projection without touching the originals."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys


PROJECT = "takushun-wu/han-ideographs-stroke-order"
REVISION = "9fda75e04642ea9aec17afa0434c91b2fd6a90df"
SOURCE = f"https://raw.githubusercontent.com/{PROJECT}/{REVISION}/order.tsv"
BLOB = "41c07f0d46e08d554ff389275f833c1b9db87645"
SHA256 = "6fd0eb71a25d9e5387702a523df2e14312fd8f853d8a321ed7dc0f1db2c9e169"


def project(raw):
    """Keep column 2 verbatim, including IVS. Column 6 is an alternate GB form."""
    oid = hashlib.sha1(f"blob {len(raw)}\0".encode() + raw).hexdigest()
    if oid != BLOB or hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError(f"unexpected order.tsv blob {oid}, expected {BLOB}. Keep original CRLF.")
    codes = {}
    for i, line in enumerate(raw.decode("utf-8").splitlines(), 1):
        serial, key, unicode_id, count, code, _gb, _rank = line.split("\t")
        expected_id = "U+" + " ".join(f"{ord(c):04X}" for c in key)
        if (int(serial) != i or key in codes or unicode_id != expected_id or
                len(code) != int(count) or not code or set(code) - set("12345")):
            raise ValueError(f"invalid order.tsv row {i}")
        codes[key] = code
    # Retain the historical attribution URL for a byte-identical JSON snapshot.
    data = dict(url=f"https://github.com/{PROJECT}/blob/main/order.tsv", blob=oid, codes=codes)
    return (json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    src = parser.add_mutually_exclusive_group(required=True)
    src.add_argument("--source", help="original order.tsv path, or - for binary stdin")
    src.add_argument("--fetch", action="store_true", help="read the pinned file via anonymous HTTPS")
    dst = parser.add_mutually_exclusive_group(required=True)
    dst.add_argument("--out", type=Path, help="new JSON path, existing files are never overwritten")
    dst.add_argument("--check", type=Path, help="compare an existing JSON byte for byte")
    args = parser.parse_args()
    if args.fetch:
        raw = subprocess.check_output(["curl", "-q", "-fsS", "--max-time", "90", SOURCE])
    elif args.source == "-":
        raw = sys.stdin.buffer.read()
    else:
        raw = Path(args.source).read_bytes()
    try:
        data = project(raw)
    except ValueError as exc:
        parser.error(str(exc))
    if args.check:
        if args.check.read_bytes() != data:
            parser.error("the JSON does not match the pinned TSV projection")
    else:
        try:
            with args.out.open("xb") as out:
                out.write(data)
        except FileExistsError:
            parser.error("output path already exists, use --check to verify it")
    print(f"{len(json.loads(data)['codes'])} rows, sha256 {hashlib.sha256(data).hexdigest()}")


if __name__ == "__main__":
    main()
