from setuptools import setup

setup(
    name='ros2_dashboard',
    version='0.1.0',
    packages=['ros2_dashboard'],
    package_data={'ros2_dashboard': ['web/*', 'warehouse.png']},
    data_files=[
        ('share/ament_index/resource_index/packages', ['resource/ros2_dashboard']),
        ('share/ros2_dashboard', ['package.xml']),
    ],
    entry_points={'console_scripts': ['dashboard=ros2_dashboard.__main__:main']},
)
