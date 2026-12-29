"""ROS discovery runs independently of HTTP handlers and the spinning executor."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import os
from threading import Event, Lock, Thread
import time
from uuid import uuid4

from rcl_interfaces.msg import Log
from rcl_interfaces.srv import GetParameters, ListParameters, SetParameters
from rclpy.action import ActionClient
from rclpy.action.graph import get_action_server_names_and_types_by_node
from rclpy.node import Node
from rclpy.parameter import Parameter, parameter_value_to_python
from rclpy.qos import qos_profile_sensor_data
from rosidl_runtime_py import message_to_ordereddict, set_message_fields
from rosidl_runtime_py.utilities import get_action, get_message, get_service

from .sensors import Stream, clean


def wait(future, timeout=5):
    ready = Event()
    future.add_done_callback(lambda _: ready.set())
    if not ready.wait(timeout):
        raise TimeoutError('ROS response timed out. Check the node before retrying.')
    return future.result()


def sensor(kind):
    return kind.startswith(('sensor_msgs/msg/', 'stereo_msgs/msg/')) or kind in (
        'nav_msgs/msg/Odometry', 'geometry_msgs/msg/WrenchStamped')


class Bridge(Node):
    def __init__(self, demo=False):
        super().__init__('ros2_dashboard', start_parameter_services=False)
        self.info = dict(domain=self.context.get_domain_id(),
                         distro=os.getenv('ROS_DISTRO', 'ROS 2').capitalize(), demo=demo)
        self.graph = dict(nodes=[], topics=[], services=[], actions=[], parameters=[], **self.info)
        self.logs = deque(maxlen=200)
        self.streams = {}
        self.goals = {}
        self.lock = Lock()
        self.stopping = Event()
        self.worker = Thread(target=self.discover, daemon=True)
        self.create_subscription(Log, '/rosout', self.log, qos_profile_sensor_data)

    def log(self, msg):
        self.logs.append(dict(time=msg.stamp.sec + msg.stamp.nanosec / 1e9,
                              node=msg.name, level=msg.level, message=msg.msg[:4000]))

    def discover(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            while not self.stopping.is_set():
                try:
                    graph = self.inspect_graph()
                    self.graph = dict(graph, parameters=self.graph['parameters'])
                    targets = [n for n in graph['nodes'] if n['parameters']]
                    groups = pool.map(self.parameters, targets)
                    graph['parameters'] = [p for group in groups for p in group]
                    self.graph = graph
                    with self.lock:
                        for name, stream in list(self.streams.items()):
                            if time.monotonic() - stream.last_request > 6:
                                self.destroy_subscription(stream.subscription)
                                del self.streams[name]
                except Exception as error:
                    self.graph = dict(self.graph, error=str(error))
                self.stopping.wait(3)

    def inspect_graph(self):
        nodes, topics, services, actions = [], {}, {}, {}
        for name, namespace in sorted(self.get_node_names_and_namespaces()):
            full = namespace.rstrip('/') + '/' + name
            if full == self.get_fully_qualified_name():
                continue
            try:
                pubs = self.get_publisher_names_and_types_by_node(name, namespace)
                subs = self.get_subscriber_names_and_types_by_node(name, namespace)
                srvs = self.get_service_names_and_types_by_node(name, namespace)
                acts = get_action_server_names_and_types_by_node(self, name, namespace)
            except RuntimeError:
                continue  # discovery can change between calls
            nodes.append(dict(name=full, namespace=namespace, publishers=len(pubs),
                              subscribers=len(subs), services=len(srvs),
                              parameters=any(s == full + '/list_parameters' for s, _ in srvs)))
            for role, endpoints in [('publishers', pubs), ('subscribers', subs)]:
                for topic, kinds in endpoints:
                    for kind in kinds:
                        row = topics.setdefault((topic, kind), dict(
                            name=topic, type=kind, publishers=[], subscribers=[], sensor=sensor(kind)))
                        row[role].append(full)
            for target, items in [(services, srvs), (actions, acts)]:
                for path, kinds in items:
                    if '/_action/' in path:
                        continue
                    for kind in kinds:
                        row = target.setdefault((path, kind), dict(name=path, type=kind, servers=[]))
                        row['servers'].append(full)
        def rows(table):
            return [table[k] for k in sorted(table)]
        return dict(self.info, nodes=nodes, topics=rows(topics), services=rows(services),
                    actions=rows(actions))

    def call(self, name, cls, request, timeout=5):
        client = self.create_client(cls, name)
        try:
            if not client.wait_for_service(timeout_sec=1):
                raise ValueError(f'{name} is unavailable')
            return wait(client.call_async(request), timeout)
        finally:
            self.destroy_client(client)

    def parameters(self, node):
        name = node['name']
        if self.stopping.is_set():
            return []
        try:
            names = self.call(name + '/list_parameters', ListParameters,
                              ListParameters.Request(), 2).result.names
            if not names:
                return []
            values = self.call(name + '/get_parameters', GetParameters,
                               GetParameters.Request(names=names), 2).values
            return [dict(name=key, node=name, type=Parameter.Type(val.type).name,
                         value=clean(parameter_value_to_python(val)))
                    for key, val in zip(names, values)]
        except Exception as error:
            node['parameter_error'] = str(error)
            return []

    def change(self, node, name, value):
        row = next((p for p in self.graph['parameters']
                    if p['node'] == node and p['name'] == name), None)
        if not row:
            raise ValueError('Parameter no longer available')
        kind = Parameter.Type[row['type']]
        if kind == Parameter.Type.DOUBLE and type(value) is int:
            value = float(value)
        if kind == Parameter.Type.DOUBLE_ARRAY:
            if not isinstance(value, list) or not all(type(v) in (float, int) for v in value):
                raise ValueError('Expected an array of numbers')
            value = [float(v) for v in value]
        if kind == Parameter.Type.BYTE_ARRAY:
            value = [bytes([v]) for v in value]
        if kind == Parameter.Type.INTEGER and type(value) is not int:
            raise ValueError('Expected an integer')
        param = Parameter(name, kind, value).to_parameter_msg()
        result = self.call(node + '/set_parameters', SetParameters,
                           SetParameters.Request(parameters=[param])).results[0]
        if not result.successful:
            raise ValueError(result.reason or 'Parameter change rejected')
        return dict(updated=True)

    def check(self, group, name, kind):
        if not any(r['name'] == name and r['type'] == kind for r in self.graph[group]):
            raise ValueError(f'{name} is unavailable. Refresh the graph.')

    def samples(self, topics):
        if len(topics) > 12:
            raise ValueError('Select up to 12 topics')
        result = []
        with self.lock:
            for name, kind in topics:
                try:
                    self.check('topics', name, kind)
                    key = (name, kind)
                    if key not in self.streams:
                        stream = Stream(kind)
                        stream.subscription = self.create_subscription(
                            get_message(kind), name, stream.receive, qos_profile_sensor_data)
                        self.streams[key] = stream
                    result.append(self.streams[key].snapshot())
                except Exception as error:
                    result.append(dict(error=str(error)))
        return result

    def interface(self, group, name, kind, data=None):
        if group not in ('services', 'actions'):
            raise ValueError('Invalid interface')
        self.check(group, name, kind)
        service = group == 'services'
        cls = get_service(kind) if service else get_action(kind)
        msg = cls.Request() if service else cls.Goal()
        if data is None:
            return clean(message_to_ordereddict(msg))
        if not isinstance(data, dict):
            raise ValueError('Expected a JSON object')
        set_message_fields(msg, data)
        if service:
            return clean(message_to_ordereddict(self.call(name, cls, msg, 15)))
        return self.send_goal(name, cls, msg)

    def send_goal(self, name, cls, msg):
        client = ActionClient(self, cls, name)
        uid = uuid4().hex
        state = dict(id=uid, name=name, status='Pending')
        def feedback(event):
            state['feedback'] = clean(message_to_ordereddict(event.feedback))
        def done(future):
            try:
                reply = future.result()
                state['result'] = clean(message_to_ordereddict(reply.result))
                state['status'] = {4: 'Succeeded', 5: 'Canceled', 6: 'Aborted'}.get(reply.status, 'Unknown')
            except Exception as error:
                state.update(status='Failed', error=str(error))
            finally:
                client.destroy()
        try:
            if not client.wait_for_server(timeout_sec=2):
                raise ValueError('Action server unavailable')
            handle = wait(client.send_goal_async(msg, feedback_callback=feedback))
            if not handle.accepted:
                raise ValueError('Goal rejected')
            state['status'] = 'Running'
            with self.lock:
                for key, (old, _) in list(self.goals.items()):
                    if len(self.goals) >= 50 and old['status'] != 'Running':
                        del self.goals[key]
                self.goals[uid] = (state, handle)
            handle.get_result_async().add_done_callback(done)
            return state
        except Exception:
            client.destroy()
            raise

    def cancel(self, id):
        state, handle = self.goals[id]
        if state['status'] != 'Running' or not wait(handle.cancel_goal_async()).goals_canceling:
            raise ValueError('Cancellation declined or goal already completed')
        return dict(canceling=True)
