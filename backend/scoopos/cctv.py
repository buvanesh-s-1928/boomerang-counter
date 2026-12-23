"""Shop camera bridge. A browser cannot open an RTSP address, so ffmpeg turns it into a motion-JPEG stream the page can show."""
import asyncio
import re
import shutil
from urllib.parse import urlsplit

CHUNK = 64 * 1024
BOUNDARY = "ffmpeg"


def valid_url(url: str) -> str:
    """Only rtsp:// and rtsps:// addresses. Anything else (files, other protocols) never reaches ffmpeg."""
    url = url.strip()
    p = urlsplit(url)
    if p.scheme not in ("rtsp", "rtsps") or not p.hostname or re.search(r"\s", url) or len(url) > 400:
        raise ValueError("Enter an address that starts with rtsp://")
    return url


def command(url: str, fps=5, width=960, ffmpeg="ffmpeg") -> list[str]:
    return [ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-rtsp_transport", "tcp", "-protocol_whitelist", "rtsp,rtsps,tcp,tls,udp,rtp,crypto",
            "-i", url, "-an", "-vf", f"fps={fps},scale={width}:-2", "-q:v", "6", "-f", "mpjpeg", "-boundary_tag", BOUNDARY, "pipe:1"]


class Bridge:
    def __init__(self, limit=2):
        self.sem = asyncio.Semaphore(limit)
        self.available = shutil.which("ffmpeg") is not None

    async def stream(self, cmd: list[str]):
        """Yields video bytes until the viewer leaves, then stops ffmpeg."""
        async with self.sem:
            proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
            try:
                while chunk := await proc.stdout.read(CHUNK):
                    yield chunk
            finally:
                if proc.returncode is None:
                    proc.kill()
                await proc.wait()
