"""Measure a standalone Linux mso-shell-host process serving two loopback requests."""

import argparse
import http.client
import json
import statistics
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


def memory_kib(pid, field):
    for line in Path(f"/proc/{pid}/status").read_text().splitlines():
        if line.startswith(field + ":"):
            return int(line.split()[1])
    raise RuntimeError(f"Missing {field} in Linux process status")


def measure(binary, assets, data, method):
    command = [str(binary), "--assets", str(assets), "--port", "0"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True, env={}) as proc:
        clients = []
        try:
            ready = proc.stdout.readline().split()
            if len(ready) != 2 or ready[0] != "MSO_RUST_SHELL_READY":
                raise RuntimeError("Rust shell did not start")
            origin = urlsplit(ready[1])
            idle = memory_kib(proc.pid, "VmRSS")
            # Hold both responses open before draining either, like two slow readers.
            responses = []
            for _ in range(2):
                client = http.client.HTTPConnection(origin.hostname, origin.port, timeout=10)
                clients.append(client)
                client.request(method, "/asset.webp")
                response = client.getresponse()
                if response.status != 200 or response.getheader("Content-Length") != str(len(data)):
                    raise RuntimeError("Unexpected asset status or length")
                responses.append(response)
            for response in responses:
                if response.read() != (data if method == "GET" else b""):
                    raise RuntimeError("Unexpected asset payload")
            return idle, memory_kib(proc.pid, "VmHWM")
        finally:
            for client in clients:
                client.close()
            proc.terminate()
            proc.wait(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--asset", type=Path, help="Use this fixture instead of 8 MiB of synthetic bytes")
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    if not Path("/proc/self/status").is_file():
        parser.error("Linux /proc is required to measure peak RSS")
    if args.runs < 1:
        parser.error("--runs must be positive")
    data = args.asset.read_bytes() if args.asset else bytes(range(256)) * 32768
    binary = args.binary.resolve()
    with tempfile.TemporaryDirectory() as assets:
        Path(assets, "asset.webp").write_bytes(data)
        for method in ("GET", "HEAD"):
            runs = [measure(binary, assets, data, method) for _ in range(args.runs)]
            print(json.dumps({
                "binary": str(binary),
                "binary_bytes": binary.stat().st_size,
                "method": method,
                "asset_bytes": len(data),
                "requests_per_run": 2,
                "runs": args.runs,
                "median_idle_kib": statistics.median(r[0] for r in runs),
                "median_peak_kib": statistics.median(r[1] for r in runs),
                "peaks_kib": [r[1] for r in runs],
            }))


if __name__ == "__main__":
    main()
