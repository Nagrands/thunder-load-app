"""Sample downloader fixtures and their descendants on macOS and Windows."""
import json
import platform
import subprocess
import sys
import time

import psutil


def profile(script):
    start = time.monotonic()
    child = subprocess.Popen(["node", script])
    parent = psutil.Process(child.pid)
    cpu = {}
    peak = 0
    while child.poll() is None:
        try:
            tree = [parent, *parent.children(recursive=True)]
        except psutil.NoSuchProcess:
            break
        rss = 0
        for proc in tree:
            try:
                with proc.oneshot():
                    rss += proc.memory_info().rss
                    times = proc.cpu_times()
                    cpu[(proc.pid, proc.create_time())] = times.user + times.system
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        peak = max(peak, rss)
        time.sleep(0.01)
    status = child.wait()
    print(json.dumps(dict(script=script, platform=platform.system(),
                          wall_seconds=time.monotonic() - start,
                          sampled_cpu_seconds=sum(cpu.values()), peak_rss_bytes=peak,
                          observed_processes=len(cpu), exit_code=status)), file=sys.stderr)
    return status


if __name__ == "__main__":
    sys.exit(profile(sys.argv[1]))
