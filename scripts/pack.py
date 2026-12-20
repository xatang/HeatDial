"""Build a clean HeatDial integration archive and SHA256 checksums."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
COMPONENT_DIR = ROOT / "custom_components" / "heatdial"
MANIFEST_PATH = COMPONENT_DIR / "manifest.json"
EXCLUDED_PARTS = {"__pycache__"}
EXCLUDED_SUFFIXES = {".pyc", ".pyo"}


def read_version() -> str:
    """Read the integration version from manifest.json."""
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    version = manifest.get("version")
    if not isinstance(version, str) or not version.strip():
        raise ValueError("manifest.json is missing a valid 'version' string")
    return version.strip()


def iter_component_files() -> list[Path]:
    """Collect component files in deterministic order, skipping cache artifacts."""
    files = []
    for path in sorted(COMPONENT_DIR.rglob("*")):
        if not path.is_file():
            continue
        if any(part in EXCLUDED_PARTS for part in path.parts):
            continue
        if path.suffix in EXCLUDED_SUFFIXES:
            continue
        files.append(path)
    return files


def sha256_file(path: Path) -> str:
    """Compute hex SHA-256 digest of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def pack(output_dir: Path) -> tuple[Path, Path]:
    """Create dist/heatdial-v<version>.zip and dist/SHA256SUMS.txt."""
    version = read_version()
    output_dir.mkdir(parents=True, exist_ok=True)
    archive_path = output_dir / f"heatdial-v{version}.zip"
    sums_path = output_dir / "SHA256SUMS.txt"

    files = iter_component_files()
    if not files:
        raise RuntimeError(f"No files found under {COMPONENT_DIR}")

    with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in files:
            rel = file_path.relative_to(ROOT).as_posix()
            info = zipfile.ZipInfo(rel, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, file_path.read_bytes())

    digest = sha256_file(archive_path)
    sums_path.write_text(f"{digest}  {archive_path.name}\n", encoding="utf-8", newline="\n")
    return archive_path, sums_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Pack HeatDial release archive.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=ROOT / "dist",
        help="Output directory for the zip archive and SHA256SUMS.txt.",
    )
    args = parser.parse_args()
    archive_path, sums_path = pack(args.output_dir)
    print(f"Packed {archive_path.name} -> {archive_path}")
    print(f"Checksums -> {sums_path}")


if __name__ == "__main__":
    main()
