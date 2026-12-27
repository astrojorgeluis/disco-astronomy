"""Local interaction QA: delay samples without delaying raster/navigation routes.

Run from DISCO_Source_Git with PYTHONPATH=.:
  python client/tests/latency_server.py --port 8768 --delay-ms 500
Uses a separate in-memory scientific session; never point it at the user's port.
"""
import argparse
import asyncio
import json
import time
from pathlib import Path

import uvicorn

from disco.server.app import create_app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8768)
    parser.add_argument('--delay-ms', type=float, default=500)
    parser.add_argument('--log', default='/tmp/disco-latency-requests.jsonl')
    args = parser.parse_args()
    app = create_app()
    paths = {'/api/probe', '/api/v2/spatial-profile'}
    active = {}
    log = Path(args.log)

    @app.middleware('http')
    async def delay_samples(request, call_next):
        path = request.url.path
        if path not in paths:
            return await call_next(request)
        active[path] = active.get(path, 0) + 1
        started = time.monotonic()
        try:
            await asyncio.sleep(max(0, args.delay_ms) / 1000)
            return await call_next(request)
        finally:
            with log.open('a') as stream:
                stream.write(json.dumps(dict(path=path, start=started, end=time.monotonic(), active=active[path]))+'\n')
            active[path] -= 1

    uvicorn.run(app, host='127.0.0.1', port=args.port, log_level='warning')


if __name__ == '__main__':
    main()
