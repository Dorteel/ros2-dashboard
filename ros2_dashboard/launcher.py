"""Run only catalogued targets from the sourced workspace, in owned process groups."""
from collections import deque
from functools import cached_property
import os
from pathlib import Path
import re
import signal
import subprocess
from threading import Lock, Thread
from uuid import uuid4

from ros2pkg.api import get_executable_paths, get_packages_with_prefixes
from ros2launch.api.api import get_launch_file_paths


class Launcher:
    def __init__(self, packages=None):
        self.packages = packages
        self.jobs = {}
        self.lock = Lock()

    @cached_property
    def catalog(self):
        items = []
        for package, prefix in sorted(get_packages_with_prefixes().items()):
            if self.packages and package not in self.packages:
                continue
            folder = Path(prefix) / 'share' / package
            paths = get_launch_file_paths(path=str(folder))
            for path in sorted(paths):
                file = Path(path)
                if 'launch' in file.relative_to(folder).parts or 'launch.' in file.name or file.suffix == '.launch':
                    items.append(dict(mode='launch', package=package,
                                      name=str(file.relative_to(folder))))
            for path in get_executable_paths(package_name=package):
                items.append(dict(mode='run', package=package, name=Path(path).name))
        return items

    def command(self, mode, package, name, args):
        if dict(mode=mode, package=package, name=name) not in self.catalog:
            raise ValueError('Choose an installed target from the catalog')
        if not isinstance(args, dict):
            raise ValueError('Arguments must be key/value pairs')
        flags = []
        for key, value in args.items():
            if not re.fullmatch(r'[A-Za-z_][\w.]*', key) or not isinstance(value, str):
                raise ValueError('Invalid argument')
            if mode == 'run':
                flags.append('-p')
            flags.append(f'{key}:={value}')
        if mode == 'launch':
            base = Path(get_packages_with_prefixes()[package]) / 'share' / package
            return ['ros2', 'launch', str(base / name), *flags]
        return ['ros2', 'run', package, name, *(['--ros-args'] if flags else []), *flags]

    def start(self, mode, package, name, args):
        command = self.command(mode, package, name, args)
        uid = uuid4().hex
        with self.lock:
            if sum(p.poll() is None for p, _, _ in self.jobs.values()) >= 20:
                raise ValueError('Stop an existing process first')
            proc = subprocess.Popen(command, start_new_session=True, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                    text=True, errors='replace')
            lines = deque(maxlen=80)
            job = dict(id=uid, name=name, mode=mode, package=package)
            self.jobs[uid] = proc, job, lines
            for key, (old, _, _) in list(self.jobs.items()):
                if len(self.jobs) > 40 and old.poll() is not None:
                    del self.jobs[key]
        def capture():
            with proc.stdout:
                for line in proc.stdout:
                    lines.append(line.rstrip()[:1000])
            proc.wait()
        Thread(target=capture, daemon=True).start()
        return job

    def running(self):
        with self.lock:
            return sum(p.poll() is None for p, _, _ in self.jobs.values())

    def status(self):
        with self.lock:
            return [dict(job, code=p.poll(), logs=list(lines))
                    for p, job, lines in reversed(self.jobs.values())]

    def stop(self, id):
        proc, job, _ = self.jobs[id]
        if proc.poll() is None:
            job['stopping'] = True
            for sig, delay in [(signal.SIGINT, 5), (signal.SIGTERM, 2), (signal.SIGKILL, 1)]:
                try:
                    os.killpg(proc.pid, sig)
                    proc.wait(timeout=delay)
                    break
                except ProcessLookupError:
                    break
                except subprocess.TimeoutExpired:
                    continue
        return dict(stopped=True)

    def shutdown(self):
        for uid in list(self.jobs):
            self.stop(uid)
