import importlib.util
import multiprocessing
import os
import pathlib
import socket
import unittest

source = pathlib.Path(__file__).resolve().parents[2] / 'src/main/networkPreviewBridge.py'
spec = importlib.util.spec_from_file_location('bridge', source)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


def server(host, port, pipe):
    family = socket.AF_INET6 if ':' in host else socket.AF_INET
    with socket.socket(family) as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        if family == socket.AF_INET6:
            listener.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        listener.bind((host, port))
        listener.listen()
        pipe.send(listener.getsockname()[1])
        held = []
        try:
            while True:
                conn, _ = listener.accept()
                held.append(conn)
                conn.sendall(b'owned')
        finally:
            for conn in held:
                conn.close()


class BridgeTests(unittest.TestCase):
    def launch(self, host, port=0):
        parent, child = multiprocessing.Pipe()
        process = multiprocessing.Process(target=server, args=(host, port, child))
        process.start()
        self.addCleanup(lambda: (process.terminate(), process.join()))
        self.assertTrue(parent.poll(5), 'server did not start')
        return process, parent.recv()

    def test_ipv4_and_ipv6_owned_sockets(self):
        for host in ('127.0.0.1', '::1'):
            with self.subTest(host=host):
                process, port = self.launch(host)
                with bridge.connect_owned_loopback(process.pid, port) as conn:
                    self.assertEqual(conn.recv(5), b'owned')

    def test_unrelated_ipv4_listener_cannot_hide_owned_ipv6_listener(self):
        unrelated, port = self.launch('127.0.0.1')
        owner, _ = self.launch('::1', port)
        with bridge.connect_owned_loopback(owner.pid, port, .1) as conn:
            self.assertEqual(conn.family, socket.AF_INET6)
            self.assertEqual(conn.recv(5), b'owned')

    def test_unrelated_listener_is_not_authorized(self):
        _, port = self.launch('::1')
        # A non-existent command cannot own either connection.
        with self.assertRaises(OSError):
            bridge.connect_owned_loopback(2147483647, port, .1)


if __name__ == '__main__':
    unittest.main()
