# ROS 2 Dashboard

A local browser dashboard for ROS 2. Explore the graph, watch sensor feeds, change parameters, call services, manage action goals and launch installed nodes or launch files.

![Overview with a simulated camera, laser scan, IMU and ROS logs](docs/overview.png)

## Run from the checkout

Tested with ROS 2 Jazzy on Linux. Use the system Python with ROS 2, NumPy, Pillow and the message packages for your robot. Source any workspace overlays that contain your own interfaces, executables and launch files. The browser assets ship with the package.

```bash
source /opt/ros/jazzy/setup.bash
# If applicable, source your own install/setup.bash here.
python3 -m ros2_dashboard
```

Open [the dashboard](http://127.0.0.1:8766). Live mode inherits your ROS domain and discovery settings. Check the domain in the header before using controls. Press Ctrl+C in the terminal to shut down. Closing the browser leaves the server and its processes running.

### Try it without hardware

```bash
python3 -m ros2_dashboard --demo
```

Open [the demo](http://127.0.0.1:8767). It uses localhost discovery on ROS domain 97. Keep that domain free of other workloads. It publishes a generated still frame of a warehouse and simulated laser, IMU, temperature and range readings through ROS. Try changing the IMU driver's `amplitude`, calling `/rover/self_check` with `{}`, or sending `{"order": 12}` to `/fibonacci`. Demo launches run actual programs on the host.

### Install in a ROS workspace

Place the checkout under the workspace's `src/` directory. From the workspace root with ROS sourced, run the following commands. The first command uses rosdep to install missing dependencies.

```bash
rosdep install --from-paths src/ros2-dashboard --ignore-src -r -y
colcon build --packages-select ros2_dashboard
source install/setup.bash
ros2 run ros2_dashboard dashboard
```

## Use the dashboard

- **Overview** shows counts, selected sensor feeds and recent messages from `/rosout`. Select a count to open its tab. The dashboard hides its own node and omits the log panel until a log message arrives. The graph refreshes every few seconds.
- **Sensors** opens Topics with filtering enabled. The topic list and counts exclude topics with no publishers. A sensor card appears only after a message arrives and disappears after 2.5 seconds of silence. When no cards are active, the entire feed section stays hidden. Use **Manage feeds** in the Sensors view or above active feeds to select up to 12 topics or restore automatic selection. Expand a card to inspect the feed. Preferences are stored per domain in this browser.
- **Topics** includes publishers and subscribers. **View** opens a sampled preview. The dashboard uses best-effort, volatile subscriptions and releases unused streams after several seconds. The displayed Hz value measures receipt rate. Browser previews update at up to about 8 Hz and may omit samples. Latched-only data may require a new publication.
- **Nodes** lists endpoints by node. **Parameters** lists values from nodes offering parameter services. To change one, enter JSON of the same type. Quote strings. The node can reject a change.
- **Services** and **Actions** prepare editable JSON from the installed ROS interface. Review filled-in defaults before submitting. Actions show feedback and results for goals sent here. Cancellation requires server support. After a timeout, check the robot before retrying.
- **Customize colors** opens from the palette button. Pick light or dark and edit interface, category and plot colors individually. Preferences persist locally.
- **Launch** lists targets installed in the sourced environment. Choose a package and an executable or launch file. Enter optional parameters for nodes or arguments for files, one `name:=value` pair per line. A quick example is the `demo_nodes_cpp` package and its `talker` executable or `launch/topics/talker_listener_launch.py`. Inspect process output and stop dashboard-owned processes in the same dialog. Restart the dashboard after adding packages.

### Sensor support

| Input | Display |
| --- | --- |
| Image, CompressedImage | JPEG preview, including RGB, BGR, mono and contrast-scaled depth |
| LaserScan | Zoomable XY scan in meters |
| PointCloud2 | Sampled XY projection for compatible XYZ fields |
| Imu | Rolling angular velocity by axis in rad/s |
| Other sensor and topic types | JSON preview with long fields truncated |

The sensor filter recognizes `sensor_msgs`, `stereo_msgs`, `nav_msgs/msg/Odometry` and `geometry_msgs/msg/WrenchStamped`. Add custom types in `bridge.sensor`, encoders in `sensors.py` and viewers in `web/feeds.js`. Colors are defined in `web/theme.js` and applied as CSS variables.

## Local access

The HTTP server binds to 127.0.0.1. It checks Host and Origin and requires a custom header for API requests. It has no user authentication. Use it on a trusted host and ROS network. Local clients can change the ROS graph and start processes with your account's permissions. Do not expose this port to the network. Only launch trusted packages and arguments.

By default the launcher catalogs the sourced installation. Restrict its package list by repeating `--allow-package`. This setting only affects the launcher. Set `--port` to change the HTTP port.

```bash
python3 -m ros2_dashboard --port 8770 --allow-package demo_nodes_cpp --allow-package demo_nodes_py
```

## Tests

Run `python3 -m pytest -q` from the checkout with Jazzy sourced. For the optional browser smoke test, start a fresh demo with `demo_nodes_cpp` installed. In another terminal run the following commands with Node.js and Chrome available. Set `CHROME` to use a different local browser executable.

```bash
npm install --prefix /tmp/ros2-dashboard-test --ignore-scripts playwright-core
NODE_PATH=/tmp/ros2-dashboard-test/node_modules node tests/browser.cjs
```

The smoke test changes and restores the demo IMU amplitude, sends goals and a service request, and starts and stops the sample talker and talker/listener launch file.

## Assets

The bundled [Inter font](ros2_dashboard/web/inter-license.txt) and [Lucide icons](ros2_dashboard/web/lucide-license.txt) include their license notices. The simulated camera frame was generated for this demo.
