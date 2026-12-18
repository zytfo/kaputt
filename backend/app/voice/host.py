"""Hosting one Percept-1 conversation in a LiveKit room."""

import asyncio
import io
import logging
from collections.abc import Awaitable, Callable

from livekit import rtc

from ..config import settings
from . import tokens

log = logging.getLogger(__name__)
MAX_SESSION_S = 15 * 60
GOODBYE_S = 3.0  # let the agent's last sentence play out before the room closes
_tasks: set[asyncio.Task] = set()


def spawn(coro: Awaitable) -> None:
    """Run a conversation in the background (tests replace this)."""
    task = asyncio.ensure_future(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def stop_all() -> None:
    for t in list(_tasks):
        t.cancel()
    await asyncio.gather(*_tasks, return_exceptions=True)


class LatestFrame:
    """Keeps the newest frame of a participant's camera, encoded to JPEG on demand."""

    def __init__(self) -> None:
        self._frame: rtc.VideoFrame | None = None
        self._task: asyncio.Task | None = None

    def watch(self, track: rtc.Track) -> None:
        if self._task:
            self._task.cancel()
        self._task = asyncio.ensure_future(self._read(track))

    async def _read(self, track: rtc.Track) -> None:
        async for event in rtc.VideoStream(track):
            self._frame = event.frame

    def jpeg(self) -> bytes | None:
        if self._frame is None:
            return None
        from PIL import Image

        f = self._frame.convert(rtc.VideoBufferType.RGBA)
        img = Image.frombytes("RGBA", (f.width, f.height), bytes(f.data)).convert("RGB")
        out = io.BytesIO()
        img.save(out, "JPEG", quality=85)
        return out.getvalue()

    def close(self) -> None:
        if self._task:
            self._task.cancel()


async def wait_for_end(closed: Awaitable, ended: asyncio.Event, *, timeout: float = MAX_SESSION_S,
                       goodbye_s: float = GOODBYE_S) -> str:
    """Until Percept closes, the agent hangs up (end_call) or the person leaves, or the time limit."""
    closed_t = asyncio.ensure_future(closed)
    ended_t = asyncio.ensure_future(ended.wait())
    try:
        done, _ = await asyncio.wait({closed_t, ended_t}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED)
    finally:
        ended_t.cancel()
    if not done:
        return "timeout"
    if closed_t in done:
        return "closed"
    closed_t.cancel()
    await asyncio.sleep(goodbye_s)
    return "hung_up"


def _is_human(p: rtc.RemoteParticipant) -> bool:
    return p.kind != rtc.ParticipantKind.PARTICIPANT_KIND_AGENT and not p.identity.startswith("percept-1-")


async def run(
    room_name: str,
    *,
    expect_identity: str | None,
    wait_for_human_s: float,
    start: Callable[[rtc.Room, str, LatestFrame, asyncio.Event], Awaitable[object]],
    on_no_human: Callable[[], Awaitable[None]] | None = None,
    on_end: Callable[[list[str]], Awaitable[None]] | None = None,
) -> None:
    """Join as the host, wait for the human, run Percept until someone leaves.

    `start(room, human_identity, frames, ended)` creates and starts the PerceptSession and
    returns it; setting `ended` (the agent's end_call tool) closes the call after a goodbye.
    """
    room = rtc.Room()
    frames = LatestFrame()
    transcript: list[str] = []
    human: asyncio.Future[str] = asyncio.get_running_loop().create_future()
    percept = None
    ended = asyncio.Event()  # the agent hung up, or the person left

    def wanted(p: rtc.RemoteParticipant) -> bool:
        return _is_human(p) and (expect_identity is None or p.identity == expect_identity)

    def on_joined(p: rtc.RemoteParticipant) -> None:
        if wanted(p) and not human.done():
            human.set_result(p.identity)

    def on_track(track: rtc.Track, _pub, p: rtc.RemoteParticipant) -> None:
        if track.kind == rtc.TrackKind.KIND_VIDEO and wanted(p):
            frames.watch(track)

    def on_transcript(reader: rtc.TextStreamReader, who: str) -> None:
        async def read() -> None:
            text = (await reader.read_all()).strip()
            if text and reader.info.attributes.get("lk.transcription_final", "true") == "true":
                speaker = "Kaputt" if who.startswith("percept-1-") else "Caller"
                transcript.append(f"{speaker}: {text}")
        asyncio.ensure_future(read())

    def on_left(p: rtc.RemoteParticipant) -> None:
        if human.done() and p.identity == human.result():
            ended.set()

    room.on("participant_connected", on_joined)
    room.on("participant_disconnected", on_left)
    room.on("track_subscribed", on_track)
    room.register_text_stream_handler("lk.transcription", on_transcript)
    try:
        await room.connect(settings.livekit_url, tokens.mint(tokens.new_identity("kaputt-host"), room_name,
                                                              "Kaputt", agent=True))
        for p in room.remote_participants.values():
            on_joined(p)
        try:
            who = await asyncio.wait_for(human, wait_for_human_s)
        except asyncio.TimeoutError:
            if on_no_human:
                await on_no_human()
            return
        percept = await start(room, who, frames, ended)
        how = await wait_for_end(percept.wait_closed(), ended)
        log.info("voice session %s ended: %s", room_name, how)
    except asyncio.TimeoutError:
        log.info("voice session %s: nobody joined in time", room_name)
    except Exception as e:
        log.warning("voice session %s failed: %s", room_name, e)
        if percept is None and on_no_human:
            await on_no_human()
    finally:
        frames.close()
        if percept is not None:
            try:
                await percept.aclose()
            except Exception:
                pass
        if on_end:
            try:
                await on_end(transcript)
            except Exception as e:
                log.warning("voice session %s: saving the end failed: %s", room_name, e)
        await room.disconnect()
