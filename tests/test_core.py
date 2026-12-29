import base64
from io import BytesIO
import json
import math
from types import SimpleNamespace
import unittest

from PIL import Image
from sensor_msgs.msg import Image as RawImage, Imu, LaserScan, Temperature

from ros2_dashboard.__main__ import Handler
from ros2_dashboard.bridge import sensor
from ros2_dashboard.launcher import Launcher
from ros2_dashboard.sensors import Stream, camera, clean, scan


class SensorTests(unittest.TestCase):
    def test_filter_by_type(self):
        for kind in ('sensor_msgs/msg/NavSatFix', 'stereo_msgs/msg/DisparityImage',
                     'nav_msgs/msg/Odometry'):
            self.assertTrue(sensor(kind))
        self.assertFalse(sensor('std_msgs/msg/String'))

    def test_scan_skips_invalid_ranges_and_keeps_angles(self):
        msg = LaserScan(angle_min=0., angle_increment=math.pi/2, range_min=.1,
                        range_max=3., ranges=[float('nan'), 2., 4., float('inf'), .01])
        self.assertEqual(scan(msg)['points'], [[0., 2.]])

    def test_image_honours_stride_and_channel_order(self):
        msg = RawImage(encoding='bgr8', height=2, width=1, step=4,
                       data=[0, 0, 255, 0, 0, 0, 255, 0])
        frame = camera(msg)
        image = Image.open(BytesIO(base64.b64decode(frame['image'])))
        self.assertEqual(image.size, (1, 2))
        self.assertGreater(image.getpixel((0, 1))[0], 245)

    def test_depth_and_invalid_encoding(self):
        msg = RawImage(encoding='16UC1', height=1, width=2, step=4, data=[0, 1, 0, 2])
        self.assertEqual(camera(msg)['width'], 2)
        msg.encoding = 'unknown'
        with self.assertRaises(ValueError):
            camera(msg)

    def test_sample_and_imu_history(self):
        stream = Stream('sensor_msgs/msg/Imu')
        self.assertEqual(stream.snapshot(), {})
        msg = Imu()
        msg.angular_velocity.y = .3
        stream.receive(msg)
        sample = stream.snapshot()
        self.assertEqual(sample['history'][0][1:], [0., .3, 0.])
        json.dumps(sample, allow_nan=False)

    def test_other_sensor_and_parameter_serialization(self):
        stream = Stream('sensor_msgs/msg/Temperature')
        stream.receive(Temperature(temperature=float('inf')))
        self.assertIsNone(stream.snapshot()['message']['temperature'])
        self.assertEqual(clean([b'\x01', b'\x02']), [1, 2])


class ControlsTests(unittest.TestCase):
    def setUp(self):
        self.launcher = Launcher()
        self.launcher.catalog = [dict(mode='run', package='example', name='talker')]

    def test_arguments_stay_separate(self):
        cmd = self.launcher.command('run', 'example', 'talker', {'label': 'a b', 'count': '2'})
        self.assertEqual(cmd, ['ros2', 'run', 'example', 'talker', '--ros-args',
                               '-p', 'label:=a b', '-p', 'count:=2'])

    def test_reject_unknown_targets_and_invalid_keys(self):
        with self.assertRaises(ValueError):
            self.launcher.command('launch', 'example', '/tmp/other.launch.py', {})
        with self.assertRaises(ValueError):
            self.launcher.command('run', 'example', 'talker', {'--help': '1'})

    def test_local_origin(self):
        request = SimpleNamespace(server=SimpleNamespace(server_port=8766),
                                  headers={'Host': '127.0.0.1:8766'})
        self.assertTrue(Handler.trusted(request))
        request.headers['Origin'] = 'https://other.invalid'
        self.assertFalse(Handler.trusted(request))
        request.headers = {'Host': 'other.invalid:8766'}
        self.assertFalse(Handler.trusted(request))
