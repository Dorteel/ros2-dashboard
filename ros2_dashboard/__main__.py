import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import signal
from threading import Thread

import rclpy
from rclpy.executors import MultiThreadedExecutor
from rclpy.signals import SignalHandlerOptions

from .bridge import Bridge
from .launcher import Launcher

WEB = Path(__file__).with_name('web')


def reject_constant(token):
    raise ValueError(f'Invalid number {token}')


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def trusted(self):
        port = self.server.server_port
        host = self.headers.get('Host')
        return host in (f'localhost:{port}', f'127.0.0.1:{port}') and (
            self.headers.get('Origin', 'http://' + host) == 'http://' + host)

    def send(self, data, mime='application/json', code=200):
        if not isinstance(data, bytes):
            data = json.dumps(data, allow_nan=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; "
                         "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self.trusted():
            return self.send_error(403)
        name = self.path.split('?')[0][1:] or 'index.html'
        path = WEB / name
        if name != path.name or not path.is_file():
            return self.send_error(404)
        self.send(path.read_bytes(), mimetypes.guess_type(name)[0] or 'application/octet-stream')

    def do_POST(self):
        if not self.trusted() or self.headers.get('X-Dashboard') != '1':
            return self.send_error(403)
        try:
            length = int(self.headers['Content-Length'])
            if not 0 < length <= 262144:
                raise ValueError('Invalid request size')
            data = json.loads(self.rfile.read(length), parse_constant=reject_constant)
            route = self.server.routes.get(self.path)
            if not route:
                return self.send_error(404)
            self.send(route(**data))
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as error:
            self.send(dict(error=str(error) or 'Invalid value for this interface'), code=400)


def main():
    parser = argparse.ArgumentParser(description='ROS 2 dashboard')
    parser.add_argument('--port', type=int)
    parser.add_argument('--demo', action='store_true', help='Use local demo publishers on domain 97')
    parser.add_argument('--allow-package', action='append', help='Limit launcher to these packages')
    args = parser.parse_args()
    if args.port is None:
        args.port = 8767 if args.demo else 8766
    if args.demo:
        os.environ.update(ROS_DOMAIN_ID='97', ROS_AUTOMATIC_DISCOVERY_RANGE='LOCALHOST',
                          ROS_STATIC_PEERS='')
    http = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    rclpy.init(args=[], signal_handler_options=SignalHandlerOptions.NO)
    executor = MultiThreadedExecutor(num_threads=5)
    bridge = Bridge(args.demo)
    executor.add_node(bridge)
    nodes = []
    if args.demo:
        from .demo import setup
        nodes = setup()
        for node in nodes:
            executor.add_node(node)
    launcher = Launcher(args.allow_package)
    def state():
        with bridge.lock:
            return dict(bridge.graph, logs=list(bridge.logs),
                        goals=[dict(s) for s, _ in bridge.goals.values()],
                        running=launcher.running())
    http.routes = {
        '/state': state, '/samples': bridge.samples, '/parameter': bridge.change,
        '/interface': bridge.interface, '/cancel': bridge.cancel,
        '/catalog': lambda: launcher.catalog, '/start': launcher.start,
        '/jobs': launcher.status, '/stop': launcher.stop,
    }
    thread = Thread(target=executor.spin, daemon=True)
    thread.start()
    bridge.worker.start()
    print(f'Dashboard ready at http://127.0.0.1:{http.server_port}', flush=True)
    def stop(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop)
    try:
        http.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        http.server_close()
        bridge.stopping.set()
        launcher.shutdown()
        bridge.worker.join()
        executor.shutdown()
        thread.join()
        for node in [*nodes, bridge]:
            node.destroy_node()
        rclpy.shutdown()


if __name__ == '__main__':
    main()
