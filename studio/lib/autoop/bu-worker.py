"""browser-use 1.0 worker for autoop.

Reads one JSON request from stdin and emits JSON lines prefixed with @@BU@@ on stdout:
  {"kind":"log","level":"INFO","logger":"...","msg":"..."}
  {"kind":"result","status":"completed","success":true,"text":"...","steps":4,...}
  {"kind":"error","message":"...","trace":"..."}

Runs a real browser-use Agent (no in-house loop) attached to the existing embedded Edge via CDP.
"""
import json
import logging
import os
import sys
import time
import traceback

os.environ.setdefault('ANONYMIZED_TELEMETRY', 'false')
os.environ.setdefault('BROWSER_USE_NO_UPDATE_CHECK', '1')
os.environ.setdefault('BROWSER_USE_LOGGING_LEVEL', 'info')
os.environ.setdefault('PYDANTIC_AI_NO_BANNER', '1')


def emit(kind, **fields):
    payload = {'kind': kind}
    payload.update(fields)
    data = ('@@BU@@' + json.dumps(payload, ensure_ascii=False, default=str) + '\n').encode('utf-8', 'replace')
    try:
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
    except Exception:
        pass


class _LogHandler(logging.Handler):
    def emit(self, record):
        try:
            msg = record.getMessage()
            emit('log', level=record.levelname or 'INFO', logger=record.name or '', msg=str(msg)[:4000])
        except Exception:
            pass


def main():
    raw = sys.stdin.buffer.read().decode('utf-8-sig')
    req = json.loads(raw)
    try:
        from importlib.metadata import version
        bu_version = version('browser-use')
    except Exception:
        bu_version = ''
    emit('start', at=time.time(), version=bu_version)

    from browser_use import Agent, Browser, ChatOpenAI

    logger = logging.getLogger('browser_use')
    handler = _LogHandler()
    handler.setLevel(logging.INFO)
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)

    llm = ChatOpenAI(
        req['model'],
        api_key=req['apiKey'],
        base_url=req['baseUrl'],
        temperature=0,
    )
    # cdp_url attaches to the embedded Edge opened by the Node backend; keep_alive=False stops only
    # browser-use's own daemon after the run and never closes the user's Chrome/Edge.
    browser = Browser(cdp_url=req['cdpUrl'], keep_alive=False)
    agent = Agent(
        req['task'],
        llm=llm,
        browser=browser,
        workspace=req['workspace'],
        extend_system_message=(str(req.get('extraSystem') or '').strip() or None),
        judge=False,
        # 不画动作高亮：browser-use 的高亮会在每次动作后额外停留约 1 秒，纯拖慢速度
        highlight_actions=False,
    )
    try:
        result = agent.run_sync(
            max_steps=int(req.get('maxSteps') or 30),
            timeout=float(req.get('timeout') or 300),
        )
        emit(
            'result',
            status=result.status,
            success=result.is_successful(),
            text=result.final_result(),
            steps=result.steps,
            duration=result.duration_s,
            usage=dict(result.usage) if result.usage is not None else {},
            cost=result.cost_usd,
            error=result.error,
        )
    except Exception as exc:
        emit('error', message=str(exc), trace=traceback.format_exc()[-4000:])
    finally:
        try:
            agent.close_sync()
        except Exception:
            pass


if __name__ == '__main__':
    main()
