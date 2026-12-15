#!/usr/bin/env python3
"""Pull enrollment recordings from Vultr and start the Spark voice job from them.

  scripts/spark_enrollment_voice_train.sh
      Download every consented reading into ~/voices and write the CosyVoice
      recipe under output/spark/enrollment-voices. Nothing is trained yet.

  scripts/spark_enrollment_voice_train.sh --start
      Same, then start the voice job on this machine. That command only runs
      on the Spark (Linux/CUDA), under scripts/run_voice_clone.sh, which holds
      the GPU lock. Set LANGS=all to have the voice speak every language the
      model supports. The default is the languages that were recorded.

Recordings that were never stored cannot be pulled. People who enrolled before
the save fix need to record again.
"""
from __future__ import annotations

import argparse
import os
import platform
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "packages" / "shared" / "src"))

from tts_bakeoff.voice_clone.from_enrollment import (  # noqa: E402
    clone_command,
    fetch_enrollments,
    import_record,
    to_wav,
    write_recipes,
)


def _load_store_env(path: Path) -> None:
    wanted = {
        "OBJECT_STORE_ENDPOINT", "OBJECT_STORE_BUCKET",
        "OBJECT_STORE_ACCESS_KEY", "OBJECT_STORE_SECRET_KEY",
        "OBJECT_STORE_REGION",
    }
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip().removeprefix("export ").strip()
        if key in wanted and not os.environ.get(key):
            os.environ[key] = value.strip().strip('"').strip("'")


def _client():
    import boto3
    from botocore.config import Config

    from aoep_shared.providers.object_store import _s3_region
    from aoep_shared.translation_store import s3_client_config

    endpoint = os.environ.get("OBJECT_STORE_ENDPOINT", "").strip()
    key = os.environ.get("OBJECT_STORE_ACCESS_KEY", "").strip()
    secret = os.environ.get("OBJECT_STORE_SECRET_KEY", "").strip()
    if not (endpoint and key and secret):
        raise SystemExit("object storage is not configured (OBJECT_STORE_ENDPOINT, ACCESS_KEY, SECRET_KEY)")
    cfg = s3_client_config()
    cfg["connect_timeout"] = 10
    cfg["read_timeout"] = 60
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        aws_access_key_id=key,
        aws_secret_access_key=secret,
        region_name=os.environ.get("OBJECT_STORE_REGION", "").strip() or _s3_region(endpoint),
        config=Config(**cfg),
    ), os.environ.get("OBJECT_STORE_BUCKET", "").strip() or "salareen-prod"


def _suffix(data: bytes) -> str:
    if data[:4] == b"\x1aE\xdf\xa3":
        return ".webm"
    if data[:3] == b"ID3" or (len(data) > 1 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0):
        return ".mp3"
    if data[4:8] == b"ftyp":
        return ".m4a"
    return ".bin"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--voices", default=os.environ.get("GS_VOICES_DIR") or str(Path.home() / "voices"))
    parser.add_argument("--recipe-out", default=str(ROOT / "output" / "spark" / "enrollment-voices"))
    parser.add_argument("--clone-out", default="")
    parser.add_argument("--start", action="store_true", help="start the voice job after the recordings are on disk")
    parser.add_argument("--langs", default=os.environ.get("LANGS", ""), help="comma list, or all; default is each person's recorded languages")
    args = parser.parse_args(argv)
    _load_store_env(ROOT / "config" / "local.env")
    client, bucket = _client()
    people = fetch_enrollments(client, bucket)
    voices = Path(args.voices).expanduser()
    imported: list[dict] = []
    if not people:
        print("No enrollment recordings are in the bucket. A recording is available here only after it was saved on Vultr.")
        return 2
    for person in people:
        wavs: dict[str, bytes] = {}
        record = person["record"]
        for take_id, blob in person["takes"].items():
            try:
                wavs[take_id] = to_wav(blob, _suffix(blob))
            except RuntimeError as exc:
                print(f"{record.get('name')}: {take_id} was not converted ({exc})")
        result = import_record(voices, record, wavs)
        if result.get("skipped"):
            print(f"{record.get('name') or record.get('id')}: {result['skipped']}")
            continue
        imported.append(result)
        print(f"{result['speaker']}: {len(result['takes'])} reading(s) in {', '.join(result['languages'])}")
    speakers = [row["speaker"] for row in imported]
    if not speakers:
        print("No consented recording was ready to train.")
        return 2
    recipes = write_recipes(voices, speakers, Path(args.recipe_out))
    for path in recipes:
        print(f"CosyVoice recipe: {path}")
    clone_out = Path(args.clone_out or (ROOT / "runs" / f"{date.today().isoformat()}-enrollment-voices"))
    cmd = clone_command(ROOT, clone_out, speakers)
    langs = [part for part in args.langs.split(",") if part]
    shown = " ".join(cmd)
    if langs:
        shown = f"LANGS={','.join(langs)} {shown}"
    if platform.system() != "Linux":
        print("The voice job runs on the Spark. On that machine:")
        print(f"  {shown}")
        return 64 if args.start else 0
    if not args.start:
        print("Recordings are on this machine. Start the voice job with:")
        print(f"  {shown}")
        print("Or rerun this script with --start. It uses the same GPU lock as the other Spark jobs.")
        return 0
    env = os.environ.copy()
    env["GS_VOICES_DIR"] = str(voices)
    if langs:
        env["LANGS"] = ",".join(langs)
    print("Starting the voice job:", " ".join(cmd))
    return subprocess.call(cmd, env=env, cwd=str(ROOT))


if __name__ == "__main__":
    raise SystemExit(main())
