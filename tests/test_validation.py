"""Validate HeatDial manifests, translations, syntax, assets, and packaging."""

from __future__ import annotations

import ast
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
COMPONENT = ROOT / "custom_components" / "heatdial"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


engine = _load_module("heatdial_engine_val", COMPONENT / "engine.py")
pack_script = _load_module("heatdial_pack_script", ROOT / "scripts" / "pack.py")


def _leaf_keys(mapping: dict, prefix: str = "") -> set[str]:
    keys: set[str] = set()
    for key, value in mapping.items():
        full = f"{prefix}.{key}" if prefix else key
        if isinstance(value, dict):
            keys.update(_leaf_keys(value, full))
        else:
            keys.add(full)
    return keys


class HeatDialValidationTests(unittest.TestCase):
    def test_all_python_files_parse_cleanly(self):
        py_files = [
            *COMPONENT.glob("*.py"),
            *(ROOT / "tests").glob("*.py"),
            *(ROOT / "scripts").glob("*.py"),
        ]
        self.assertGreaterEqual(len(py_files), 10)
        for path in py_files:
            with self.subTest(file=path.relative_to(ROOT).as_posix()):
                ast.parse(path.read_text(encoding="utf-8"), filename=str(path))

    def test_manifest_and_hacs_json(self):
        manifest = json.loads((COMPONENT / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["domain"], "heatdial")
        self.assertEqual(manifest["name"], "HeatDial")
        self.assertTrue(manifest["config_flow"])
        self.assertRegex(manifest["version"], r"^\d+\.\d+\.\d+$")
        for field in ("documentation", "issue_tracker", "integration_type", "iot_class"):
            self.assertTrue(manifest.get(field), f"manifest.json missing {field}")

        hacs = json.loads((ROOT / "hacs.json").read_text(encoding="utf-8"))
        self.assertEqual(hacs["name"], "HeatDial")
        self.assertRegex(hacs["homeassistant"], r"^\d{4}\.\d+\.\d+$")

        for icon in ("icon.png", "icon@2x.png"):
            self.assertTrue((COMPONENT / "brand" / icon).is_file(), f"Missing brand/{icon}")

    def test_translations_and_panel_text_parity(self):
        strings = json.loads((COMPONENT / "strings.json").read_text(encoding="utf-8"))
        en = json.loads((COMPONENT / "translations" / "en.json").read_text(encoding="utf-8"))
        ru = json.loads((COMPONENT / "translations" / "ru.json").read_text(encoding="utf-8"))

        base_keys = _leaf_keys(strings)
        self.assertEqual(_leaf_keys(en), base_keys)
        self.assertEqual(_leaf_keys(ru), base_keys)

        panel_text = (COMPONENT / "panel-text.js").read_text(encoding="utf-8")
        # Every tuning parameter must have labels in HA translations and panel-text.js.
        for key in engine.TUNING_LIMITS:
            with self.subTest(tuning_key=key):
                self.assertIn(key, strings["config"]["step"]["user"]["data"])
                self.assertIn(key, strings["options"]["step"]["init"]["data"])
                self.assertIn(key, ru["options"]["step"]["init"]["data"])
                self.assertRegex(panel_text, rf"\b{re.escape(key)}\s*:")

        # Every reason enum from sensor.py must be translated.
        sensor_src = (COMPONENT / "sensor.py").read_text(encoding="utf-8")
        reasons_match = re.search(r"_REASONS\s*=\s*\[(.*?)\]", sensor_src, re.S)
        self.assertIsNotNone(reasons_match)
        reasons = re.findall(r'"([a-z_]+)"', reasons_match.group(1))
        self.assertGreaterEqual(len(reasons), 15)
        for reason in reasons:
            with self.subTest(reason=reason):
                self.assertIn(reason, strings["entity"]["sensor"]["reason"]["state"])
                self.assertIn(reason, ru["entity"]["sensor"]["reason"]["state"])
                self.assertRegex(panel_text, rf"\b{re.escape(reason)}\s*:")

    def test_frontend_asset_versions_match_manifest(self):
        version = pack_script.read_version()
        panel_js = (COMPONENT / "panel.js").read_text(encoding="utf-8")
        self.assertIn(f'./panel-style.js?v={version}"', panel_js)
        self.assertIn(f'./panel-text.js?v={version}"', panel_js)

    def test_frontend_js_syntax(self):
        node = shutil.which("node")
        if node is None:
            self.skipTest("node is not installed")
        js_files = sorted(COMPONENT.glob("*.js"))
        self.assertEqual(len(js_files), 3)
        for path in js_files:
            with self.subTest(file=path.name):
                proc = subprocess.run(
                    [node, "--input-type=module", "--check"],
                    input=path.read_text(encoding="utf-8"),
                    text=True,
                    capture_output=True,
                    check=False,
                )
                self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_pack_builds_valid_archive_and_checksums(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive_path, sums_path = pack_script.pack(Path(tmp))
            self.assertTrue(archive_path.is_file())
            self.assertTrue(sums_path.is_file())
            expected_name = f"heatdial-v{pack_script.read_version()}.zip"
            self.assertEqual(archive_path.name, expected_name)

            with zipfile.ZipFile(archive_path, "r") as zf:
                names = zf.namelist()
                self.assertIn("custom_components/heatdial/manifest.json", names)
                self.assertIn("custom_components/heatdial/engine.py", names)
                self.assertIn("custom_components/heatdial/panel.js", names)
                self.assertFalse(any("__pycache__" in n or n.endswith(".pyc") for n in names))
                self.assertIsNone(zf.testzip())

            line = sums_path.read_text(encoding="utf-8").strip()
            digest, filename = line.split("  ", 1)
            self.assertEqual(filename, expected_name)
            self.assertEqual(digest, pack_script.sha256_file(archive_path))


if __name__ == "__main__":
    unittest.main()
