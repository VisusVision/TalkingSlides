<p align="center">
  <img src="docs/assets/readme/hero.svg" alt="TalkingSlides — Turn lessons into learning experiences. by VISUS VISION." width="100%">
</p>

<h1 align="center">TalkingSlides</h1>

<p align="center"><em>From ordinary course material to engaging, narrated video lessons.</em></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-536ccd?style=flat-square" alt="AGPL-3.0"></a>
  <a href="https://github.com/VisusVision/TalkingSlides/releases/tag/setup-assistant-v0.2.0"><img src="https://img.shields.io/badge/Setup%20Assistant-0.2.0-536ccd?style=flat-square" alt="Published Setup Assistant 0.2.0"></a>
  <a href="docs/SETUP_ASSISTANT.md"><img src="https://img.shields.io/badge/Packages-Windows%20%7C%20Linux-267b88?style=flat-square" alt="Windows and Linux packages"></a>
  <a href="https://github.com/VisusVision/TalkingSlides/tree/developer"><img src="https://img.shields.io/badge/Branch-developer-64748b?style=flat-square" alt="Developer branch"></a>
</p>

<p align="center">
  <a href="#launch-film">Launch film</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="#what-it-does">Features</a> ·
  <a href="#how-it-works">Workflow</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="#license">License</a>
</p>

## Launch film

<p align="center">
  <img src="docs/assets/readme/launch-film-preview.svg" alt="TalkingSlides launch film concept artwork: upload, Studio design and narration, and Watch. Public film in production." width="100%">
</p>

<sub>Illustrative product visualization. The launch film is being prepared for public viewing; this image is a preview cover, not a playable video or a recording of the current release.</sub>

<!-- LAUNCH_FILM: Replace this cover section with a rights-cleared poster and a verified public video link when the final film is published. Keep the concept-visualization disclosure where applicable. -->

## Get started

**Download the TalkingSlides Setup Assistant** for guided onboarding, configuration, diagnostics and local service control.

<p align="center">
  <a href="https://github.com/VisusVision/TalkingSlides/releases/download/setup-assistant-v0.2.0/TalkingSlides-Setup-0.2.0-windows-x64.exe"><img src="https://img.shields.io/badge/Download-Windows%20x64-536ccd?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows x64 Setup Assistant 0.2.0"></a>
  <a href="https://github.com/VisusVision/TalkingSlides/releases/download/setup-assistant-v0.2.0/TalkingSlides-Setup-0.2.0-linux-x64.tar.gz"><img src="https://img.shields.io/badge/Download-Linux%20x64-267b88?style=for-the-badge&logo=linux&logoColor=white" alt="Download Linux x64 Setup Assistant 0.2.0"></a>
</p>

<p align="center">
  <a href="https://github.com/VisusVision/TalkingSlides/releases/tag/setup-assistant-v0.2.0">Release notes and CLI download</a> ·
  <a href="https://github.com/VisusVision/TalkingSlides/releases/download/setup-assistant-v0.2.0/SHA256SUMS.txt">SHA-256 checksums</a> ·
  <a href="docs/SETUP_ASSISTANT.md">Setup guide</a>
</p>

1. Obtain the package for your operating system and verify its checksum.
2. Open the assistant, select a compatible checkout or clone the project, and run the prerequisite checks.
3. Review the required configuration and explicitly confirm runtime actions.
4. Start the required services and open the frontend when it is ready.

Docker and Compose are required for the local stack. Git is required for cloning. Optional AI services may require extra models, configuration, GPU support and separate setup. The assistant guides these steps; it does not silently install system software or AI models. The released packages are Windows and Linux x64; a native macOS package is not provided.

> [!NOTE]
> This is the `developer` branch. Published Setup Assistant 0.2.0 defaults to the public `main` checkout; it does not install every feature under development here. Use an explicitly selected `developer` checkout for development work. Unpublished release candidates and the concept film are not public downloads.

## About TalkingSlides

TalkingSlides, also referenced in older code and documents as VISUS VidLab or `AI_ACADEMY`, combines lesson extraction, narration, subtitles, video rendering and a web-based creator and learner experience. Teachers can turn existing course material into lessons rather than rebuilding everything from scratch.

## What It Does

- Converts `.pptx`, `.pdf`, `.docx`, `.txt`, and image-based lesson sources into video lessons.
- Builds transcript pages, narration audio, subtitles, playback sidecars, and publishable lesson records.
- Provides Studio for upload/edit/rerender workflows and Watch for secure lesson playback.
- Supports Turkish-aware TTS preprocessing, optional subtitle translation, and original-language subtitle tracks.
- Provides moderation gates for source text, visual assets, OCR/frame checks, and publish safety.
- Offers creator analytics and optional local intelligence reports.
- Runs optional talking-avatar generation as a separate non-blocking GPU worker path.

## How it works

<p align="center">
  <img src="docs/assets/readme/workflow.svg" alt="Upload, Studio editing, narration and rendering, then review, publication and learning" width="100%">
</p>

Studio is the creator workspace; Watch is the learner-facing playback experience. Rendering and publication are subject to the configured review and safety policies. Optional talking-avatar generation is a separate worker path.

## Current Runtime Status

| Area | Status |
| --- | --- |
| API/frontend/core data services | Docker Compose local development is available. The Windows start script defaults to API, frontend, Postgres, Redis, and MinIO. |
| TTS | Implemented as a FastAPI service with XTTS support and development fallbacks. Start it only when needed for local work. |
| Intelligence | Heuristic lesson and analytics intelligence are implemented. Local Ollama enhancement is optional and currently host-side unless a future Compose service is added. |
| Translation | Subtitle translation has an optional provider chain. Compose includes `libretranslate` behind the `translation` profile. |
| Avatar | Optional and non-blocking. `worker-avatar` is behind the Compose `avatar` profile. LivePortrait/MuseTalk/OpenMMLab dependencies belong in the Docker worker image, not in Windows Python. First heavy avatar image builds can be large. |
| CI Docker smoke | CI validates Docker build contracts but intentionally skips full heavy avatar runtime dependencies. |

## Local development quick start

For source-based development, clone the active integration branch or use an existing compatible checkout:

```bash
git clone --branch developer https://github.com/VisusVision/TalkingSlides.git
cd TalkingSlides
```

Use TalkingSlides Setup Assistant for cross-platform setup and read-only diagnostics:

```text
python -m tools.setup_assistant check --profile core
python -m tools.setup_assistant check --profile tts --full
python -m tools.setup_assistant report --format json
```

Desktop/build dependencies are isolated in `requirements-setup-assistant.txt`. Activate a project virtual environment and install these dependencies before launching:

```text
python -m pip install -r requirements-setup-assistant.txt
```

Launch:

```text
python -m tools.setup_assistant gui
```

The application validates or asks for the repository folder; it does not depend on the current working directory. Quick Check is read-only. Full Check adds ports, Compose validation, profile assets, and already-running service health. Internet access is tested only when explicitly requested.

The Windows `TalkingSlides-Setup.exe` and CLI companion plus the equivalent Linux portable executables are built on their target operating systems by `.github/workflows/setup-assistant-package.yml`. A Windows `.exe` does not run natively on Linux. See [TalkingSlides Setup Assistant](docs/SETUP_ASSISTANT.md).

Legacy compatibility commands remain available and print a deprecation notice:

```powershell
.\scripts\windows-doctor.ps1
.\scripts\visus-launcher.ps1 -ListActions
.\VISUS-VidLab.bat -ListActions
```

Runtime changes require explicit confirmation in the Setup Assistant. Avatar startup requires an additional queue-risk acknowledgement because a worker can process real queued avatar work.

After starting the core runtime, open:

- Frontend: `http://localhost:3000`
- API readiness: `http://localhost:8000/api/v1/ready/`
- MinIO console: `http://localhost:9001`

The default Windows start script launches the core developer stack: `postgres`, `redis`, `minio`, `api`, and `frontend`.

Add services only when they are needed:

```powershell
.\scripts\windows-runtime.ps1 -Profile worker
.\scripts\windows-runtime.ps1 -Profile tts
.\scripts\windows-runtime.ps1 -Profile avatar
.\scripts\windows-runtime.ps1 -Profile translation
.\scripts\windows-runtime.ps1 -Profile full
```

`-Profile avatar` implies TTS and worker services and passes `--profile avatar` to Compose. Use it only on a validated GPU host with avatar models and Docker GPU support ready.

## Runtime Profiles

The planned installer/runtime profiles are documented in [docs/FULL_STACK_LOCAL_RUNTIME.md](docs/FULL_STACK_LOCAL_RUNTIME.md). Today they map to Windows script service selection plus explicit Compose profiles for optional services:

- `core`: API, frontend, Postgres, Redis, MinIO.
- `tts`: adds the TTS service.
- `intelligence`: enables backend intelligence; Ollama currently runs on the host.
- `avatar-gpu`: adds the GPU avatar worker path through the Compose `avatar` profile.
- `translation`: enables the Compose `translation` profile for LibreTranslate.
- `full-stack`: planned combination after preflight checks pass.

Use shared System Diagnostics before and after startup:

```text
talkingslides-setup check --profile core
talkingslides-setup check --profile tts --full
talkingslides-setup report --format markdown
talkingslides-setup runtime status --profile core
```

`pass` means the check is ready, `warning` means optional or degraded behavior needs attention, `failure` means a blocker needs action, and `skipped` means the selected mode/profile intentionally omitted the check.
`windows-runtime-health.ps1` may exit with code `1` when the core stack is stopped because it only checks already-running services.
`windows-runtime.ps1 -Stop` uses `docker compose stop` and preserves volumes, images, and runtime data.
`windows-doctor.ps1`, `VISUS-VidLab.bat`, and `scripts/visus-launcher.ps1` are deprecated compatibility wrappers for TalkingSlides Setup Assistant.

## Full Local AI Runtime

The local AI path is intentionally profile-driven. Heavy dependencies should stay containerized where possible:

- Do not install `mmcv`, `mmpose`, LivePortrait, or MuseTalk into the Windows virtual environment.
- Use Docker image build arguments or a prebuilt avatar worker image for avatar dependencies.
- A stale/light `ai_academy_worker:local` image built with `INSTALL_OPENMMLAB_DEPS=0` can still fail inside `worker-avatar` with missing `mmcv`; fix the Docker image, not the host `.venv`.
- Provision the MuseTalk/LivePortrait model bundle before starting `worker-avatar`.
- Use `.\scripts\windows-avatar-runtime.ps1` to print the avatar image build plan, local wheel/prebuilt image options, expected model bundle paths, and future smoke commands without building, pulling, starting services, or downloading models.
- Use host-side Ollama for now with `http://host.docker.internal:11434` from containers.
- Keep Docker smoke CI separate from hardware/model-dependent avatar validation.

See:

- [Windows install guide](docs/INSTALL_WINDOWS.md)
- [TalkingSlides Setup Assistant](docs/SETUP_ASSISTANT.md)
- [Full stack local runtime](docs/FULL_STACK_LOCAL_RUNTIME.md)
- [Installer roadmap](docs/INSTALLER_ROADMAP.md)
- [Avatar pipeline](docs/AVATAR_PIPELINE.md)
- [Intelligence providers](docs/INTELLIGENCE_PROVIDERS.md)

## Documentation

Start with [docs/README.md](docs/README.md). Key docs:

- [Windows installation](docs/INSTALL_WINDOWS.md)
- [TalkingSlides Setup Assistant](docs/SETUP_ASSISTANT.md)
- [Local development](docs/LOCAL_DEVELOPMENT.md)
- [Local development quickstart](docs/LOCAL_DEVELOPMENT_QUICKSTART.md)
- [Environment variables](docs/ENVIRONMENT_VARIABLES.md)
- [Deployment profiles](docs/DEPLOYMENT_PROFILES.md)
- [Operations runbook](docs/OPERATIONS_RUNBOOK.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)

Roadmaps:

- [Installer roadmap](docs/INSTALLER_ROADMAP.md)
- [Full stack local runtime](docs/FULL_STACK_LOCAL_RUNTIME.md)
- [Partial rendering roadmap](docs/PARTIAL_RENDERING_ROADMAP.md)
- [Avatar slide defaults roadmap](docs/AVATAR_SLIDE_DEFAULTS_ROADMAP.md)
- [I18N roadmap](docs/I18N_ROADMAP.md)

## Repository Layout

| Path | Role |
| --- | --- |
| `services/api` | Django API, models, auth, catalog, playback, moderation, analytics, admin endpoints |
| `services/worker` | Celery render and avatar task orchestration |
| `services/tts_service` | FastAPI TTS service and text normalization pipeline |
| `services/frontend` | React app for Studio, Watch, Browse, Library, Settings, Analytics, and moderation screens |
| `services/scripts` | PPTX extraction, FFmpeg helpers, TTS clients, smoke tools, avatar runners |
| `services/avatar` | Avatar preprocessing, validation, resource management, and engine adapters |
| `infra` | Docker Compose, Dockerfiles, env templates, Prometheus, Grafana, Kubernetes examples |
| `docs` | Architecture, install, runtime, operations, roadmap, and audit docs |
| `tests` | API, worker, storage, playback, moderation, TTS, and avatar regression tests |

## Testing

Backend and integration tests:

```powershell
.\.venv\Scripts\python.exe -m pytest
```

Frontend tests:

```powershell
cd services\frontend
npm test
```

Frontend build:

```powershell
cd services\frontend
npm run build
```

Compose validation:

```powershell
docker compose -f infra\docker-compose.yml config --quiet
```

## Production Notes

Production deployments must not use committed env files, development secrets, wildcard hosts, SQLite fallback, CORS allow-all, or unvalidated storage mounts. Start with [docs/PRODUCTION_DEPLOYMENT.md](docs/PRODUCTION_DEPLOYMENT.md), [docs/DEPLOYMENT_PROFILES.md](docs/DEPLOYMENT_PROFILES.md), and [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md).

## License

TalkingSlides is dual-licensed. The default project license is [GNU AGPL-3.0](LICENSE); separate commercial licensing is described in [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md). Third-party dependencies, model weights, generated media and external assets retain their applicable terms. Consult their licenses separately before distributing software or media.
