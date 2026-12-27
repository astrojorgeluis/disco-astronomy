"""The pages that are open, so that DISCO stops when the last one is closed.

A page holds a stream open while it lives, and says goodbye when it is closed or
reloaded. The goodbye can be lost, as when a whole window is closed, so the end of the
stream is enough: a page that is still there opens it again after two seconds.
"""

from __future__ import annotations

import asyncio
import time

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

AFTER_GOODBYE = 5.0  # seconds; a reload comes back well before
AFTER_SILENCE = 10.0

router = APIRouter(prefix="/api/presence", tags=["presence"])


class Presence:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.reset()

    def reset(self):
        self.pages: dict[str, int] = {}
        self.deadline = None
        self.closed_at = None  # When the last page is taken as closed.
        self.stopping = False

    def arrive(self, page):
        self.pages[page] = self.pages.get(page, 0) + 1
        self.deadline = self.closed_at = None

    def leave(self, page, goodbye=False):
        """One stream ended, or the page says that all of its streams end."""
        left = 0 if goodbye else self.pages.get(page, 0) - 1
        known = page in self.pages
        if left > 0:
            self.pages[page] = left
        else:
            self.pages.pop(page, None)
        if not self.pages and (known or (goodbye and self.deadline is not None)):
            # The goodbye may come after the end of the stream: it shortens the wait.
            wait = self.clock() + (AFTER_GOODBYE if goodbye else AFTER_SILENCE)
            closed = self.clock() + (0.0 if goodbye else 3.0)
            self.closed_at = closed if self.closed_at is None else min(self.closed_at, closed)
            self.deadline = wait if self.deadline is None else min(self.deadline, wait)

    @property
    def closing(self):
        """The last page was closed, and not only to load it again."""
        return self.closed_at is not None and self.clock() - self.closed_at > 1.0

    @property
    def alone(self):
        """Every page is gone for good. False until the first one arrives."""
        return self.deadline is not None and self.clock() >= self.deadline


presence = Presence()


@router.get("")
async def stay(page: str, request: Request):
    async def stream():
        presence.arrive(page)
        try:
            yield "retry: 2000\n: DISCO\n\n"
            while not presence.stopping and not await request.is_disconnected():
                await asyncio.sleep(0.25)
            if presence.stopping:
                yield "event: stop\ndata: 1\n\n"
        finally:
            presence.leave(page)

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@router.post("/leave", status_code=204)
async def leave(page: str):
    presence.leave(page, goodbye=True)
