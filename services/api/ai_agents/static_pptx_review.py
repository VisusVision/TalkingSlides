"""G1-D2 eligibility for one independently inspected synthetic package."""

from hashlib import sha256
from pathlib import Path
import re

from django.conf import settings

SCOPE = "render_static_pptx_v1"
SOURCE_NAME = "How Light Shapes a Seedling.pptx"
SOURCE_SHA256 = "d783dcf72245f4337bb8ff56decd41a5299c374be86e8f713f6de8025bafce9a"
SOURCE_SIZE = 43230
SLIDES = (
    (256, 122997, "2a69e9d1ae6b5db742bbd7e08efa5783298e57f26ec42856208d3ed5eb856594"),
    (257, 143931, "edadbbc819a63f9f1cb05cfc72dd90d36dd3d16427ce45f98d5575176b40aaa9"),
    (258, 131911, "ed22ad1d8c05c6a5a1796e3a63db1844d30d2b3267cefda66b24073beb764bba"),
    (259, 131067, "c446f21e377333b01f4035924c372fb8b2966cba8e781b670a31be8821350746"),
    (260, 105405, "3229a4a97b90a9f3022a550f73e8d9373ec32a7175c64a1c085a9baa66fffd54"),
    (261, 147357, "47ca2d8b0936998f1b8596b2748c15a2ff5a9bf1fb492aa1dda1f4501cf363a2"),
)
NOTE_HASHES = (
    "b799226ccc0561aa43831e28a3212bab274f2e8465efe493c9e6c6eb25213faf",
    "aa7c9c0edc8cb2f6d151f5c6833c24b677c8595e53205377ddd6ffee44fb04b8",
    "9e15eb81b42b92f4d089491f3d3f9b5148f3b252e5caf94562c8152d9c8fb5f6",
    "2d2c66859e9207e16944078a4fc13bdb61aaee15f45816a9b623c0b02f45dd29",
    "70ed9024f8e003b7d82d722cabd9bc40a1faf6d25ea6c95d26ea34d5c0e87aad",
    "198120159879d734f80049729eeab7f2f37980c1932c16826d67de718f9eede3",
)

SHADOW_SCOPE = "render_follow_the_shadow_v1"
STATIC_SCOPES = {SCOPE, SHADOW_SCOPE}
SHADOW_NAME = "Follow the Shadow - Three Ways to Measure It.pptx"
SHADOW_SHA256 = "82b3af9e4620084f1023d219b3b94f3f370b8d518cadf6cc01175f235b85949b"
SHADOW_SIZE = 28409
SHADOW_SLIDES = (
    (256, 91007, "c5f4989df56bb174c931e05ed49a6d715d120a0383ab963151299f1dd605b11e"),
    (257, 111881, "ec664227286f37d25dd8af62bfa1c803156d8d92b25302ef96fc15f9c1a2d2a2"),
    (258, 105810, "87d4f8b0e28768424926b0167fb5eb5da9bd4eaa16de78209376cbec18d89f33"),
    (259, 82863, "80d9a987fda19293211f10bf2e13767c5a32c93dc691ffbd75d604b18ec91e06"),
)
SHADOW_NOTE_HASHES = (
    "a7c11642adf95f695f976b69e3363024d0c0f2e9d8e92795cf4ad86eeefc66e7",
    "57d9463bb802de34bcca9b121c40d8f7366ce93422f4cde24b5e11ae755aac6f",
    "09835b08e596081f57f0f8f96565dd9a023b4d563e2429629cdf40cbc19b8f6a",
    "6cc4a72b4d898c10e4d31ca684a793e06ca3dcf0448b7acd50f012bd20f588e6",
)


def shadow_enabled_for(project):
    return (
        f"{project.pk}:{project.user_id}" == getattr(settings, "G1_SHADOW_REVIEW_LESSON", "")
        and project.user_id is not None
    )


def scope_for(project, source):
    if shadow_enabled_for(project) and len(source) == SHADOW_SIZE and sha256(source).hexdigest() == SHADOW_SHA256:
        return SHADOW_SCOPE
    if enabled() and source_matches(source):
        return SCOPE
    return None


def enabled():
    return settings.DEBUG and getattr(settings, "G1_D2_STATIC_PPTX_REVIEW_ENABLED", False)


def enabled_for(project):
    return (enabled() or shadow_enabled_for(project)) and (
        Path(settings.STORAGE_ROOT) / "uploads" / str(project.pk) / "lesson.pptx"
    ).is_file()


def source_matches(source):
    """Check the complete package without opening an untrusted archive.

    The immutable allowlist covers the audited ZIP, every relationship and the
    nested chart workbook. Any change requires a new source audit and rule.
    """
    return len(source) == SOURCE_SIZE and sha256(source).hexdigest() == SOURCE_SHA256


def render_artifacts(root, project_id, job_id, playback, *, mp4, srt, scenes=None):
    """Identify the complete, local, unencrypted demo render for publication."""
    if (
        playback.get("job_id") != job_id or playback.get("project_id") != project_id
        or playback.get("mp4_rel_path") != mp4 or playback.get("srt_rel_path") != srt
    ):
        raise ValueError("wrong job")
    render_dir = Path(mp4).parent
    if render_dir.parent != Path(str(project_id), "draft_renders"):
        raise ValueError("wrong render directory")
    work_dir = Path(str(project_id), "draft_work", str(job_id))
    audio = [work_dir / f"audio-{i}.mp3" for i in range(len(scenes) if scenes is not None else len(SLIDES))]
    vtt = render_dir / f"{project_id}.vtt"
    hls = playback.get("hls") or {}
    playlist = render_dir / "drm" / "hls" / "index.m3u8"
    if (
        Path(srt) != render_dir / f"{project_id}.srt"
        or Path(playback.get("vtt_rel_path") or "") != vtt
        or [Path(path) for path in playback.get("tts_audio") or []] != audio
        or not hls.get("enabled") or hls.get("encrypted")
        or Path(hls.get("manifest_rel_path") or "") != playlist
    ):
        raise ValueError("missing captions, narration or HLS")

    def local(relative):
        path = root / relative
        if path != path.resolve(strict=True) or not path.is_relative_to(root) or not path.is_file():
            raise ValueError("invalid artifact path")
        return path

    lines = local(playlist).read_text(encoding="utf-8").splitlines()
    segments = [line for line in lines if line and not line.startswith("#")]
    if (
        not lines or lines[0] != "#EXTM3U" or lines[-1] != "#EXT-X-ENDLIST"
        or not segments or len(set(segments)) != len(segments)
        or any(not re.fullmatch(r"seg_[0-9]{5}\.ts", line) for line in segments)
        or sum(line.startswith("#EXTINF:") for line in lines) != len(segments)
        or any(line.startswith(("#EXT-X-KEY", "#EXT-X-MAP", "#EXT-X-BYTERANGE")) for line in lines)
    ):
        raise ValueError("invalid HLS playlist")
    reviewed_images = {
        work_dir / "reviewed_slides" / f"slide-{scene['source_index'] + 1}.png": scene["asset"]["sha256"]
        for scene in (scenes or [])
    }
    artifacts = {}
    for relative in [Path(mp4), Path(srt), vtt, *audio, *reviewed_images, playlist, *(playlist.parent / name for name in segments)]:
        path = local(relative)
        with path.open("rb") as stream:
            size = path.stat().st_size
            if not size:
                raise ValueError("empty artifact")
            content_digest = sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                content_digest.update(chunk)
            artifacts[relative.as_posix()] = {"size": size, "sha256": content_digest.hexdigest()}
        if relative in reviewed_images and artifacts[relative.as_posix()]["sha256"] != reviewed_images[relative]:
            raise ValueError("reviewed image changed")
    return artifacts
