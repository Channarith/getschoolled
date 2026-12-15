"""Vultr images must install the modules their running code imports.

A missing wheel only shows up after deploy (the identity image returned
ModuleNotFoundError: boto3). Each Dockerfile below fails the image build
unless these imports succeed.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Dockerfile path -> modules named in its `python -c 'import ...'` check.
IMAGE_IMPORTS = {
    "services/identity/Dockerfile": ["boto3", "botocore", "redis", "jwt", "cryptography"],
    "services/curriculum/Dockerfile": ["boto3", "botocore", "redis", "numpy", "pypdf", "bs4", "requests", "psycopg"],
    "services/orchestrator/Dockerfile": ["redis", "pptx", "pypdf"],
    "services/speech/Dockerfile": ["edge_tts", "redis"],
    "services/perception/Dockerfile": ["cv2", "onnxruntime", "numpy", "sherpa_onnx", "redis"],
    "services/billing/Dockerfile": ["redis"],
    "services/memory/Dockerfile": ["redis"],
    "services/integrations/Dockerfile": ["redis", "jwt", "cryptography"],
    "services/harvester/Dockerfile": ["pptx", "docx", "pypdf", "bs4", "numpy"],
    "subrepos/theodore_course_studio/Dockerfile": ["edge_tts"],
    "subrepos/theodore_children_webcam_lab/Dockerfile": ["edge_tts"],
    "subrepos/theodore_music_lab/Dockerfile": ["edge_tts"],
    "subrepos/theodore_audio_translation_lab/Dockerfile": ["edge_tts"],
}

# requirements path -> pins that must stay, matching the Docker import check.
REQUIREMENT_PINS = {
    "services/identity/requirements.txt": ["boto3==1.43.108", "redis==5.0.7", "PyJWT==2.10.1", "cryptography==46.0.2"],
    "services/curriculum/requirements.txt": ["boto3==1.43.108", "redis==5.0.7", "numpy==2.2.6", "psycopg[binary,pool]==3.3.6"],
    "services/orchestrator/requirements.txt": ["redis==5.0.7", "python-pptx==0.6.23", "pypdf==4.2.0"],
    "services/speech/requirements.txt": ["edge-tts>=7.3.1,<8", "redis==5.0.7"],
    "services/perception/requirements.txt": [
        "opencv-contrib-python-headless==4.10.0.84",
        "onnxruntime==1.27.0",
        "numpy==2.2.6",
        "sherpa-onnx==1.12.40",
        "redis==5.0.7",
    ],
    "services/billing/requirements.txt": ["redis==5.0.7"],
    "services/memory/requirements.txt": ["redis==5.0.7"],
    "services/integrations/requirements.txt": ["redis==5.0.7", "PyJWT==2.10.1", "cryptography==46.0.2"],
    "services/harvester/requirements.txt": [
        "pypdf==4.2.0",
        "beautifulsoup4==4.12.3",
        "python-pptx==0.6.23",
        "python-docx==1.1.2",
    ],
}


def _import_line(text: str) -> str:
    for line in text.splitlines():
        if "python -c 'import " in line or 'python -c "import ' in line:
            return line
    return ""


def test_vultr_images_import_check_the_modules_they_need():
    for rel, modules in IMAGE_IMPORTS.items():
        line = _import_line((ROOT / rel).read_text(encoding="utf-8"))
        assert line, rel
        for name in modules:
            assert name in line.split("import", 1)[1], f"{rel} missing import {name}"


def test_vultr_requirements_pin_the_modules_the_images_import():
    for rel, pins in REQUIREMENT_PINS.items():
        text = (ROOT / rel).read_text(encoding="utf-8")
        for pin in pins:
            assert pin in text, f"{rel} missing {pin}"
