"""Small browser payloads, with a generic inspector for other message types."""
import base64
from collections import deque
from io import BytesIO
import math
import time

import numpy as np
from PIL import Image
from rosidl_runtime_py import message_to_ordereddict


def clean(value):
    if isinstance(value, dict):
        return {key: clean(v) for key, v in value.items()}
    if isinstance(value, (tuple, list)):
        return [clean(v) for v in value]
    if isinstance(value, float) and not math.isfinite(value):
        return None
    if isinstance(value, bytes):
        return value[0] if len(value) == 1 else list(value)
    return value


def camera(msg):
    if hasattr(msg, 'format'):
        image = Image.open(BytesIO(bytes(msg.data)))
        if image.width * image.height > 32000000:
            raise ValueError('Frame too large')
    else:
        modes = {'rgb8': ('RGB', 'RGB'), 'bgr8': ('RGB', 'BGR'),
                 'rgba8': ('RGBA', 'RGBA'), 'bgra8': ('RGBA', 'BGRA'),
                 'mono8': ('L', 'L'), '8UC1': ('L', 'L')}
        if msg.encoding in modes:
            mode, raw = modes[msg.encoding]
            image = Image.frombytes(mode, (msg.width, msg.height), bytes(msg.data),
                                    'raw', raw, msg.step, 1)
        elif msg.encoding in ('mono16', '16UC1', '32FC1'):
            dtype = ('>' if msg.is_bigendian else '<') + ('f4' if msg.encoding == '32FC1' else 'u2')
            depth = np.ndarray((msg.height, msg.width), dtype, buffer=msg.data,
                               strides=(msg.step, np.dtype(dtype).itemsize))
            data = np.where(np.isfinite(depth), depth, 0).astype(float)
            image = Image.fromarray(((data - data.min()) * 255 / max(np.ptp(data), 1e-8)).astype('uint8'))
        else:
            raise ValueError(f'Unsupported image encoding {msg.encoding}')
    width, height = image.size
    image.thumbnail((1280, 960))
    out = BytesIO()
    image.convert('RGB').save(out, 'JPEG', quality=82)
    return dict(image=base64.b64encode(out.getvalue()).decode(), width=width, height=height)


def scan(msg):
    points = []
    for i in range(0, len(msg.ranges), max(1, math.ceil(len(msg.ranges) / 2400))):
        r = msg.ranges[i]
        if math.isfinite(r) and msg.range_min <= r <= msg.range_max:
            a = msg.angle_min + i * msg.angle_increment
            points.append([round(r * math.cos(a), 3), round(r * math.sin(a), 3)])
    return dict(points=points)


def cloud(msg):
    from sensor_msgs_py.point_cloud2 import read_points_numpy
    coords = read_points_numpy(msg, field_names=['x', 'y', 'z']).reshape(-1, 3)
    coords = coords[::max(1, math.ceil(len(coords) / 6000))]
    return dict(points=coords[np.isfinite(coords).all(axis=1)].round(3).tolist())


ENCODERS = {'sensor_msgs/msg/' + key: fn for key, fn in [
    ('Image', camera), ('CompressedImage', camera), ('LaserScan', scan), ('PointCloud2', cloud)
]}


class Stream:
    def __init__(self, kind):
        self.kind = kind
        self.last_request = time.monotonic()
        self.latest = None
        self.history = deque(maxlen=200)
        self.times = deque(maxlen=60)
        self.last_encoded = 0

    def receive(self, msg):
        now = time.monotonic()
        self.times.append(now)
        if self.kind == 'sensor_msgs/msg/Imu':
            if now - self.last_encoded < .019:
                return
            v = msg.angular_velocity
            self.history.append(clean([time.time(), v.x, v.y, v.z]))
        elif now - self.last_encoded < .09:
            return
        self.last_encoded = now
        try:
            encoder = ENCODERS.get(self.kind)
            data = encoder(msg) if encoder else dict(
                message=clean(message_to_ordereddict(msg, truncate_length=128)))
            self.latest = dict(data, frame=getattr(getattr(msg, 'header', None), 'frame_id', ''))
        except Exception as error:
            self.latest = dict(error=str(error))

    def snapshot(self):
        self.last_request = time.monotonic()
        times = list(self.times)
        if not times or self.latest is None:
            return {}
        hz = (len(times) - 1) / max(.001, times[-1] - times[0])
        return dict(self.latest, hz=round(hz, 1), age=self.last_request - times[-1],
                    history=list(self.history), seq=self.last_encoded)
