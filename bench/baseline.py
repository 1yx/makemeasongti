"""Optional independent runner of the dev engine, with no template or draft input."""

import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

chars = Path("fixtures/blind.txt").read_text().strip()
if Path("build/old").exists():
    raise SystemExit("build/old already exists. Archive it before changing baseline.")
with ThreadPoolExecutor(4) as pool:
    jobs = [
        pool.submit(
            subprocess.run, ["node", "bench/legacy.mjs", chars[i::4]], check=True
        )
        for i in range(4)
    ]
    for job in jobs:
        job.result()
