"""Optional, local-only ROS publishers and interfaces for a hardware-free tour."""
from array import array
from io import BytesIO
import math
from pathlib import Path
import time

import numpy as np
from PIL import Image
from example_interfaces.action import Fibonacci
from rclpy.action import ActionServer, CancelResponse
from rclpy.callback_groups import ReentrantCallbackGroup
from rclpy.node import Node
from sensor_msgs.msg import CompressedImage, Imu, LaserScan, Range, Temperature
from std_srvs.srv import Trigger


def setup():
    camera = Node('front_camera')
    laser = Node('lidar_driver')
    motion = Node('imu_driver')
    rover = Node('rover_controller')
    output = BytesIO()
    Image.open(Path(__file__).with_name('warehouse.png')).save(output, 'JPEG', quality=89)
    frame = CompressedImage(format='jpeg', data=output.getvalue())
    frame.header.frame_id = 'camera_front'
    image_pub = camera.create_publisher(CompressedImage, '/camera/front/compressed', 2)
    def publish_frame():
        frame.header.stamp = camera.get_clock().now().to_msg()
        image_pub.publish(frame)
    camera.create_timer(1 / 15, publish_frame)

    laser.declare_parameter('range_max', 12.0)
    scan_pub = laser.create_publisher(LaserScan, '/scan', 2)
    angles = np.linspace(-math.pi, math.pi, 1440)
    # Ray intersections with the aisle, broken shelving and freestanding crates.
    x, y = np.cos(angles), np.sin(angles)
    distance = np.minimum(np.where(x > 0, 5.2, -4.4) / x, 2.5 / np.abs(y))
    for cx, cy, w, h in [(3.2, 1.8, .65, .5), (1.3, -2.2, .5, .45),
                         (-2.4, -1.9, .8, .4), (-3.9, 1.4, .45, .6), (4.7, -.9, .45, .7)]:
        a, b = (cx-w)/x, (cx+w)/x
        c, d = (cy-h)/y, (cy+h)/y
        near = np.maximum(np.minimum(a,b), np.minimum(c,d))
        far = np.minimum(np.maximum(a,b), np.maximum(c,d))
        distance = np.where((near > 0) & (near < far), np.minimum(distance, near), distance)
    rng = np.random.default_rng(42)
    distance[rng.random(len(x)) < .19] = np.inf
    def publish_scan():
        scan = LaserScan(angle_min=-math.pi, angle_max=math.pi,
                         angle_increment=2*math.pi/1439, range_min=.05,
                         range_max=laser.get_parameter('range_max').value)
        scan.header.frame_id = 'laser'
        scan.header.stamp = laser.get_clock().now().to_msg()
        scan.ranges = array('f', (distance + rng.normal(0, .027, len(x))).astype('f').tobytes())
        scan_pub.publish(scan)
    laser.create_timer(.1, publish_scan)

    imu_pub = motion.create_publisher(Imu, '/imu/data', 5)
    motion.declare_parameter('amplitude', 0.6)
    def publish_imu():
        msg = Imu()
        msg.header.stamp = motion.get_clock().now().to_msg()
        msg.header.frame_id = 'imu_link'
        t = time.monotonic()
        gain = motion.get_parameter('amplitude').value
        def wave(f, phase):
            return gain * (.48*math.sin(f*t + phase) + .21*math.cos(5*t + phase)
                           + .12*math.sin(11*t + phase) + rng.normal(0, .055))
        msg.angular_velocity.x = wave(2.4, 1) + .43
        msg.angular_velocity.y = wave(3.2, 2)
        msg.angular_velocity.z = wave(2.1, 4) - .42
        imu_pub.publish(msg)
    motion.create_timer(.025, publish_imu)
    temp = motion.create_publisher(Temperature, '/imu/temperature', 2)
    motion.create_timer(.5, lambda: temp.publish(Temperature(temperature=28.5 + float(rng.normal(0,.1)))))
    sonar = rover.create_publisher(Range, '/range/rear', 2)
    rover.create_timer(.2, lambda: sonar.publish(Range(range=2.2 + math.sin(time.monotonic()),
                                                       min_range=.1, max_range=5.0)))
    def check(request, response):
        response.success, response.message = True, 'All demo sensors ready'
        return response
    rover.create_service(Trigger, '/rover/self_check', check)
    def sequence(handle):
        seq = [0, 1]
        for _ in range(min(43, max(0, handle.request.order - 1))):
            if handle.is_cancel_requested:
                handle.canceled()
                return Fibonacci.Result(sequence=seq)
            seq.append(seq[-2] + seq[-1])
            handle.publish_feedback(Fibonacci.Feedback(sequence=seq))
            time.sleep(.35)
        handle.succeed()
        return Fibonacci.Result(sequence=seq)
    rover.action = ActionServer(rover, Fibonacci, '/fibonacci', sequence,
                                callback_group=ReentrantCallbackGroup(),
                                cancel_callback=lambda _: CancelResponse.ACCEPT)
    for node, message in [(camera, 'Streaming sample frames on /camera/front/compressed'),
                          (motion, 'IMU calibration complete'), (laser, 'Laser scan publisher ready'),
                          (rover, 'Demo sensors online')]:
        node.get_logger().info(message)
    def report():
        camera.get_logger().info('Publishing a simulated front camera frame at 15 Hz')
        laser.get_logger().info('Laser scan active with 1,440 range samples')
        motion.get_logger().info('Streaming angular velocity on /imu/data')
        rover.get_logger().info('Self-check passed for 5 simulated sensors')
    rover.create_timer(60., report)
    return [camera, laser, motion, rover]
