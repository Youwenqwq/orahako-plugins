#!/usr/bin/env python3
"""
Minimal standard-library PTY wrapper for spawning `herdr` inside a real
pseudo-terminal with live TIOCSWINSZ resize support.

Protocol with parent process (herdr-bridge.mjs):
  - stdout: raw PTY byte stream (unbuffered binary)
  - stdin:  newline-delimited JSON commands:
              {"type":"input","data":"<base64>"}
              {"type":"resize","cols":120,"rows":40}
"""
import argparse
import base64
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios


def set_winsize(fd: int, rows: int, cols: int) -> None:
    rows = max(5, min(500, int(rows)))
    cols = max(10, min(500, int(cols)))
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cols", type=int, default=120)
    parser.add_argument("--rows", type=int, default=36)
    parser.add_argument("--session", type=str, default="")
    parser.add_argument("--attach-agent", type=str, default="")
    parser.add_argument("--takeover", action="store_true")
    parser.add_argument("--herdr-bin", type=str, default="herdr")
    args = parser.parse_args()

    pid, master_fd = pty.fork()
    if pid == 0:
        env = {
            k: v
            for k, v in os.environ.items()
            if k == "HERDR_CONFIG_PATH" or not k.startswith("HERDR_")
        }
        if env.get("TERM_PROGRAM", "").lower() == "herdr":
            env.pop("TERM_PROGRAM", None)
        env["TERM"] = "xterm-256color"
        env["COLORTERM"] = "truecolor"
        env.setdefault("LANG", "C.UTF-8")
        cmd = [args.herdr_bin]
        if args.attach_agent:
            cmd.extend(["agent", "attach", args.attach_agent])
            if args.takeover:
                cmd.append("--takeover")
        elif args.session:
            cmd.extend(["--session", args.session])
        try:
            os.execvpe(cmd[0], cmd, env)
        except OSError as exc:
            sys.stderr.write(f"Failed to exec {cmd[0]}: {exc}\n")
            os._exit(127)

    try:
        set_winsize(master_fd, args.rows, args.cols)
    except OSError:
        pass

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()
    os.set_blocking(master_fd, False)
    os.set_blocking(stdin_fd, False)

    stdin_buf = b""
    running = True

    def terminate_child(_signum=None, _frame=None):
        nonlocal running
        running = False
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass

    signal.signal(signal.SIGTERM, terminate_child)
    signal.signal(signal.SIGINT, terminate_child)

    try:
        while running:
            try:
                rlist, _, _ = select.select([master_fd, stdin_fd], [], [], 0.25)
            except (InterruptedError, ValueError):
                continue

            if master_fd in rlist:
                try:
                    chunk = os.read(master_fd, 16384)
                except OSError:
                    break
                if not chunk:
                    break
                view = memoryview(chunk)
                while view:
                    written = os.write(stdout_fd, view)
                    view = view[written:]

            if stdin_fd in rlist:
                try:
                    data = os.read(stdin_fd, 16384)
                except OSError:
                    break
                if not data:
                    break
                stdin_buf += data
                while b"\n" in stdin_buf:
                    line, stdin_buf = stdin_buf.split(b"\n", 1)
                    if not line.strip():
                        continue
                    try:
                        msg = json.loads(line.decode("utf-8"))
                    except Exception:
                        continue
                    msg_type = msg.get("type")
                    if msg_type == "input":
                        raw = msg.get("data")
                        if isinstance(raw, str):
                            try:
                                decoded = base64.b64decode(raw)
                                if decoded:
                                    os.write(master_fd, decoded)
                            except Exception:
                                pass
                    elif msg_type == "resize":
                        try:
                            set_winsize(master_fd, msg.get("rows", 36), msg.get("cols", 120))
                            os.kill(pid, signal.SIGWINCH)
                        except OSError:
                            pass
    finally:
        try:
            os.close(master_fd)
        except OSError:
            pass
        try:
            os.kill(pid, signal.SIGHUP)
        except OSError:
            pass
        try:
            os.waitpid(pid, os.WNOHANG)
        except OSError:
            pass

    return 0


if __name__ == "__main__":
    sys.exit(main())
