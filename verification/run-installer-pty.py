"""隔离设备安装器的真实终端验收入口；配对码只由stdin进入PTY，不打印原始终端内容或凭证。"""
import json
import os
import pty
import select
import signal
import sys
import time


def main():
    """读取一次合成测试参数并执行安装；返回固定状态和泄漏布尔值，超时杀掉本轮子进程。"""
    data = json.load(sys.stdin)
    pid, descriptor = pty.fork()
    if pid == 0:
        os.execve('/bin/sh', ['sh', data['script'], data['server']], dict(os.environ, PATH=data.get('path', os.environ.get('PATH', '')), C2K_RUNTIME_HOME=data['home'], C2K_INSTALL_DIR=data['install']))
    output = bytearray()
    sent = False
    deadline = time.monotonic() + 65
    status = None
    try:
        while time.monotonic() < deadline:
            ready, _, _ = select.select([descriptor], [], [], 0.2)
            if ready:
                try:
                    chunk = os.read(descriptor, 8192)
                except OSError:
                    break
                if not chunk:
                    break
                output.extend(chunk)
                if not sent and '粘贴平台生成的配对码'.encode() in output:
                    os.write(descriptor, (data['code'] + '\n').encode())
                    sent = True
                if len(output) > 262144:
                    break
        observed, status = os.waitpid(pid, os.WNOHANG)
        if observed == 0:
            os.kill(pid, signal.SIGKILL)
            _, status = os.waitpid(pid, 0)
        print(json.dumps({'exit': os.waitstatus_to_exitcode(status), 'prompted': sent, 'leaked': data['code'].encode() in output, 'recovery': '已保留'.encode() in output}))
    finally:
        os.close(descriptor)


if __name__ == '__main__':
    main()
