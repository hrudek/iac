"""Shows the Spotify Connect device in the Music Assistant pod to the LAN.

Listens on the pod network for the device's mDNS answers, announces it again on the LAN and
forwards a fixed port to the port the device picked.
"""

import asyncio
import http.client
import json
import os
import signal
import socket
from dataclasses import dataclass

from zeroconf import DNSIncoming, DNSOutgoing, DNSPointer, DNSQuestion, DNSService, DNSText, ServiceInfo
from zeroconf.asyncio import AsyncZeroconf

LAN_IP = os.environ["LAN_IP"]
PORT = int(os.environ["PORT"])
POD_HOST = os.environ["POD_HOST"]

SERVICE = "_spotify-connect._tcp.local."
# Not the device's display name: apps read that from the device itself.
LAN_NAME = "music-assistant-connect"
MDNS = ("224.0.0.251", 5353)
POD_INTERFACE = "cni0"
# Music Assistant's own servers: ingress, UI and API, audio stream, Sendspin.
FORBIDDEN_PORTS = {8094, 8095, 8097, 8927}
# Missing in the socket module; value from linux/in.h.
IP_MULTICAST_ALL = 49
CLASS_IN = 1
TYPE_PTR, TYPE_TXT, TYPE_SRV = 12, 16, 33
FLAGS_QUERY = 0
INTERVAL_S = 5
CHECK_TIMEOUT_S = 3
INFO_LIMIT_BYTES = 65536
CONNECTION_LIMIT_S = 60
# How long phones may show the device after a crash that sends no goodbye.
TTL_S = 120


def log(message: str) -> None:
    print(message, flush=True)


@dataclass
class Device:
    name: str
    port: int | None = None
    txt: bytes | None = None


class PodBrowser(asyncio.DatagramProtocol):
    """Follows the one Connect device that a pod announces."""

    def __init__(self, pod_ip: str) -> None:
        self.pod_ip = pod_ip
        self.device: Device | None = None

    @classmethod
    async def open(cls, pod_ip: str) -> PodBrowser:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
            route.connect((pod_ip, 9))
            interface = socket.inet_aton(route.getsockname()[0])
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        # Without both options the socket also hears the LAN, where the pod's address can be forged.
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, POD_INTERFACE.encode())
        sock.setsockopt(socket.IPPROTO_IP, IP_MULTICAST_ALL, 0)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(MDNS)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(MDNS[0]) + interface)
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, interface)
        loop = asyncio.get_running_loop()
        _, browser = await loop.create_datagram_endpoint(lambda: cls(pod_ip), sock=sock)
        return browser

    def connection_made(self, transport: asyncio.DatagramTransport) -> None:
        self.transport = transport

    def close(self) -> None:
        self.transport.close()

    def query(self) -> None:
        out = DNSOutgoing(FLAGS_QUERY)
        out.add_question(DNSQuestion(SERVICE, TYPE_PTR, CLASS_IN))
        if self.device:
            out.add_question(DNSQuestion(self.device.name, TYPE_SRV, CLASS_IN))
            out.add_question(DNSQuestion(self.device.name, TYPE_TXT, CLASS_IN))
        for packet in out.packets():
            self.transport.sendto(packet, MDNS)

    def datagram_received(self, data: bytes, addr: tuple[str, int]) -> None:
        # Other pods share this interface.
        if addr[0] != self.pod_ip:
            return
        message = DNSIncoming(data)
        if not message.valid or not message.is_response():
            return
        records = message.answers()
        for record in records:
            if isinstance(record, DNSPointer) and record.name == SERVICE and record.ttl and not self.device:
                self.device = Device(record.alias)
        for record in records:
            if not self.device:
                return
            if isinstance(record, DNSPointer) and record.alias == self.device.name and not record.ttl:
                self.device = None
            elif record.name == self.device.name and isinstance(record, DNSService) and record.ttl:
                self.device.port = record.port
            elif record.name == self.device.name and isinstance(record, DNSText) and record.ttl:
                self.device.txt = record.text


def get_info(host: str, port: int, path: str) -> object:
    connection = http.client.HTTPConnection(host, port, timeout=CHECK_TIMEOUT_S)
    try:
        connection.request("GET", f"{path}?action=getInfo")
        response = connection.getresponse()
        return json.loads(response.read(INFO_LIMIT_BYTES)) if response.status == 200 else None
    finally:
        connection.close()


async def is_connect_device(host: str, device: Device) -> bool:
    """Tell whether the port answers like a Spotify Connect device and is not Music Assistant itself."""
    if device.port in FORBIDDEN_PORTS:
        return False
    path = ServiceInfo(SERVICE, device.name, properties=device.txt).properties.get(b"CPath") or b"/"
    try:
        async with asyncio.timeout(CHECK_TIMEOUT_S):
            info = await asyncio.to_thread(get_info, host, device.port, path.decode())
    except (OSError, ValueError, http.client.HTTPException):
        return False
    return isinstance(info, dict) and all(
        isinstance(info.get(key), str) and info[key] for key in ("deviceID", "publicKey")
    )


class Bridge:
    def __init__(self) -> None:
        self.browser: PodBrowser | None = None
        self.target: tuple[str, int] | None = None
        self.announced: ServiceInfo | None = None

    async def run(self) -> None:
        self.zeroconf = AsyncZeroconf(interfaces=[LAN_IP])
        server = await asyncio.start_server(self.forward, LAN_IP, PORT)
        log(f"Listening on {LAN_IP}:{PORT}")
        try:
            while True:
                await self.follow_pod()
                await self.update()
                await asyncio.sleep(INTERVAL_S)
        finally:
            server.close()
            await self.withdraw()
            await self.zeroconf.async_close()

    async def follow_pod(self) -> None:
        try:
            found = await asyncio.get_running_loop().getaddrinfo(POD_HOST, None, family=socket.AF_INET)
        except socket.gaierror:
            return
        pod_ip = found[0][4][0]
        if self.browser and self.browser.pod_ip == pod_ip:
            return
        if self.browser:
            self.browser.close()
        self.browser = await PodBrowser.open(pod_ip)
        log(f"Watching pod {pod_ip}")

    async def update(self) -> None:
        if not self.browser:
            return
        self.browser.query()
        await asyncio.sleep(1)
        device = self.browser.device
        if not device or device.port is None or device.txt is None:
            await self.withdraw()
            return
        target = (self.browser.pod_ip, device.port)
        if not await is_connect_device(self.browser.pod_ip, device):
            log(f"Dropped {device.name} on port {device.port}: no Spotify Connect device answers there")
            # Forgotten, so that a device with another name can take its place.
            self.browser.device = None
            await self.withdraw()
            return
        if target != self.target:
            log(f"Forwarding to {device.name} on {target[0]}:{target[1]}")
            self.target = target
        if self.announced and self.announced.text != device.txt:
            await self.unregister()
        if not self.announced:
            await self.announce(device.txt)

    async def announce(self, txt: bytes) -> None:
        self.announced = ServiceInfo(
            SERVICE,
            f"{LAN_NAME}.{SERVICE}",
            addresses=[socket.inet_aton(LAN_IP)],
            port=PORT,
            properties=txt,
            server=f"{LAN_NAME}.local.",
            host_ttl=TTL_S,
            other_ttl=TTL_S,
        )
        # Without the name check: after a crash the gateway may still answer with our own record.
        await (await self.zeroconf.async_register_service(self.announced, cooperating_responders=True))
        log("Announced on the LAN")

    async def unregister(self) -> None:
        await (await self.zeroconf.async_unregister_service(self.announced))
        self.announced = None
        log("Withdrawn from the LAN")

    async def withdraw(self) -> None:
        self.target = None
        if self.announced:
            await self.unregister()

    async def forward(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            if not self.target:
                return
            async with asyncio.timeout(CONNECTION_LIMIT_S):
                device_reader, device_writer = await asyncio.open_connection(*self.target)
                try:
                    await asyncio.gather(copy(reader, device_writer), copy(device_reader, writer))
                finally:
                    device_writer.close()
        except OSError as err:
            log(f"Connection dropped: {err or type(err).__name__}")
        finally:
            writer.close()


async def copy(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    while data := await reader.read(65536):
        writer.write(data)
        await writer.drain()
    writer.write_eof()


async def main() -> None:
    task = asyncio.current_task()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, task.cancel)
    try:
        await Bridge().run()
    except asyncio.CancelledError:
        log("Stopped")


asyncio.run(main())
