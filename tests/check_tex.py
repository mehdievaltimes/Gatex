#!/usr/bin/env python3
"""Real build regression check with Tectonic. Run separately from the unit tests."""
from __future__ import annotations

import hashlib
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def invoke(command: list[str], cwd: Path) -> subprocess.CompletedProcess:
    return subprocess.run(command, cwd=cwd, capture_output=True, text=True,
                          encoding="utf-8", errors="replace")


def successful(result: subprocess.CompletedProcess) -> None:
    if result.returncode:
        raise AssertionError(result.stdout[-5000:] + result.stderr)


def digest(path: Path) -> bytes:
    return hashlib.sha256(path.read_bytes()).digest()


def verify(kind: str, language: str, work: Path) -> None:
    name = f"{kind} {language}"
    original = work / f"Original {name}"
    successful(invoke([sys.executable, str(ROOT / "scripts/lwf.py"), "create", kind,
                       "--name", name, "--language", language,
                       "--output", str(original)], ROOT))
    project = work / f"Moved año {name}"
    original.rename(project)
    before = invoke(["git", "status", "--porcelain"], project).stdout
    command = [sys.executable, "scripts/lwf.py", "build"]
    successful(invoke(command, project))
    pdf = project / "build" / f"{kind}.pdf"
    previous = digest(pdf)
    assert (project / "build" / f"{kind}.synctex.gz").is_file()
    assert invoke(["git", "status", "--porcelain"], project).stdout == before
    successful(invoke(command, project))

    section = project / "sections" / {"paper": "introduction.tex", "homework": "problems.tex",
                                       "application": "statement.tex"}[kind]
    content = section.read_text(encoding="utf-8")
    section.write_text(content + "\nA new sentence for the live PDF preview.\n", encoding="utf-8")
    started = time.perf_counter()
    successful(invoke(command, project))
    elapsed = time.perf_counter() - started
    assert digest(pdf) != previous, "Saved source edit did not update the PDF"
    section.write_text(content + "\n\\UndefinedLwfCommand\n", encoding="utf-8")
    invalid = invoke(command, project)
    assert invalid.returncode != 0, "Invalid source was incorrectly accepted as current"
    assert "Build failed" in invalid.stderr and "TeX log:" in invalid.stderr, invalid.stderr
    section.write_text(content, encoding="utf-8")
    successful(invoke(command, project))
    assert invoke(["git", "status", "--porcelain"], project).stdout == before
    print(f"PASS {name}: moved project, citations, SyncTeX, cache, edited PDF ({elapsed:.2f}s), error and recovery", flush=True)


def main() -> None:
    required = ("git", "tectonic")
    missing = [tool for tool in required if not shutil.which(tool)]
    if missing:
        raise SystemExit("Missing tools on PATH: " + ", ".join(missing))
    with tempfile.TemporaryDirectory(prefix="lwf TeX unicode ") as directory:
        work = Path(directory)
        for kind in ("paper", "homework", "application"):
            verify(kind, "en", work)


if __name__ == "__main__":
    main()
