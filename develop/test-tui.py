#!/usr/bin/env python3
"""python3 develop/test-tui.py；真实 PTY，临时目录中的 kubectl 替身，不连接集群。"""
import json
import os
from pathlib import Path
import pty
import re
import select
import subprocess
import sys
import tempfile
import termios
import time

if not __debug__:
    raise RuntimeError('测试需要启用 assert')

command = ['node', Path(__file__).with_name('kits-ui.mjs').resolve()]


def frame(keys, expected):
    if keys:
        os.write(master, keys)
    data = b''
    deadline = time.monotonic() + 4
    while time.monotonic() < deadline:
        if select.select([master], [], [], 0.1)[0]:
            data += os.read(master, 65536)
            last = data.rsplit(b'\x1b[2J', 1)[-1].decode(errors='replace')
            text = re.sub(r'\x1b\[[0-9;?]*[A-Za-z]', '', last)
            if expected in text and text.endswith('q退出'):
                assert len(text.splitlines()) <= 12, text
                return text
    raise AssertionError((keys, expected, data[-1000:].decode(errors='replace')))


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    names = ['demo_a', 'demo_b', 'demo_c', 'demo_d'] + [f'other{i}' for i in range(10)]
    for name in names:
        folder = root / 'kits' / name
        folder.mkdir(parents=True)
        (folder / 'info.json').write_text('{"kind":"service","depends":["db"]}')
    (root / 'state' / 'disabled').mkdir(parents=True)
    (root / 'state' / 'disabled' / 'demo_c').write_text('')
    fake = root / 'kubectl'
    fake.write_text(f'#!{sys.executable}\nfrom pathlib import Path\nprint(Path(__file__).with_name("response").read_text())\n')
    fake.chmod(0o700)
    response = root / 'response'
    response.write_text(json.dumps({'items': [
        {'metadata': {'name': 'demo-' + name}, 'status': {'phase': phase, 'conditions': [{
            'type': 'Ready', 'status': 'True' if phase == 'Ready' else 'False',
            'message': f'demo-{name}: {phase}' + ('（ready 0/1, available 0/1）' if name == 'b' else '')}]}}
        for name, phase in [('a', 'Ready'), ('b', 'Degraded'), ('c', 'Pending'), ('d', None)]
    ]}))
    env = dict(os.environ, PATH=tmp + os.pathsep + os.environ['PATH'], KITSUNOME_DIR=tmp)
    once = subprocess.check_output([*command, '--once', '--no-cluster'], env=env, text=True)
    assert '\x1b' not in once and '? 14' in once and 'other9' in once and 'Ready' not in once
    assert re.search(r'demo_c\s+disabled\s+\?', once)

    master, slave = pty.openpty()
    termios.tcsetwinsize(slave, (12, 80))
    proc = subprocess.Popen(command, env=env, stdin=slave, stdout=slave, stderr=slave)
    try:
        first = frame(None, '> demo_a')
        assert '— 10' in first and '? 1' in first and 'Ready 1' in first
        assert re.search(r'demo_c\s+disabled\s+Pending', first)
        filtered = frame(b'/DEMO\r', '过滤中')
        assert 'other' not in filtered and filtered.index('demo_a') < filtered.index('demo_b')
        sorted_rows = frame(b'p', '排序：phase')
        assert sorted_rows.index('demo_b') < sorted_rows.index('demo_c') < sorted_rows.index('demo_a')
        assert re.search(r'demo_d\s+enabled\s+\?', sorted_rows)
        print('通过：12×80 PTY，搜索 /DEMO，名称 → phase：', re.findall(r'demo_\w +(?:enabled|disabled) +\S+', sorted_rows))
        frame(b'p', '排序：名称')
        os.write(master, b'\x1b[')
        assert not select.select([master], [], [], 0.05)[0], '分包方向键被提前处理'
        frame(b'B', '> demo_b')
        detail = frame(b'\r', '== demo_b ==')
        assert 'depends=db' in detail and 'CR phase=Degraded' in detail and 'state=enabled' in detail
        assert '原因=demo-b: Degraded（ready 0/1, available 0/1）' in detail
        frame(b'\x1b', '1/14')
        frame(b'\x1b[B' * 13, '> other9')
        frame(b'/zzz\r', '没有匹配')
        frame(b'\x1b', '> demo_a')
        response.write_text('{}')
        unreadable = frame(b'r', '集群读不到')
        assert '? 14' in unreadable and 'Ready' not in unreadable
        os.write(master, b'q')
        assert proc.wait(timeout=3) == 0
        assert termios.tcgetattr(slave)[3] & termios.ICANON
        print('通过：分包方向键、详情、Esc 清空、短屏滚动、空过滤、刷新失败、q 还原终端、--once 非交互')
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        os.close(master)
        os.close(slave)
