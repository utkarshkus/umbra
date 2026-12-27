#!/usr/bin/env bash
# Run the worker image's testssl and nxc wrappers the way the Docker backend runs
# the worker: read-only root, uid 10001, an internal network with no route to the
# target, and ALL_PROXY naming the SOCKS5 relay by its container name.
#
# Usage: scripts/test-worker-relay.sh <worker-image>
set -euo pipefail
image=${1:?usage: $0 <worker-image>}
id="umbra-relay-test-$$"
cleanup() {
  docker rm -f "$id-relay" "$id-target" >/dev/null 2>&1 || true
  docker network rm "$id-task" "$id-out" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create --internal "$id-task" >/dev/null
docker network create --internal "$id-out" >/dev/null

# The target: TLS with its own certificate on 443, an SSH banner on 22.
docker run -d --name "$id-target" --network "$id-out" --user 0 "$image" bash -c '
  openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/k -out /tmp/c -days 2 -subj /CN=relay-test-target 2>/dev/null
  python3 -c "
import socket, threading
s = socket.create_server((\"\", 22))
def serve(c):
    c.sendall(b\"SSH-2.0-RelayTest\r\n\"); c.settimeout(3)
    try:
        while c.recv(4096): pass
    except OSError: pass
    c.close()
while True: threading.Thread(target=serve, args=(s.accept()[0],), daemon=True).start()
" &
  exec openssl s_server -accept 443 -key /tmp/k -cert /tmp/c -www -quiet' >/dev/null

# A minimal SOCKS5 relay on both networks; it logs each CONNECT.
docker create --name "$id-relay" --network "$id-task" "$image" python3 -u -c '
import socket, struct, threading
def pump(a, b):
    try:
        while (d := a.recv(65536)): b.sendall(d)
    except OSError: pass
    for s in (a, b):
        try: s.shutdown(socket.SHUT_RDWR)
        except OSError: pass
def serve(c):
    f = c.makefile("rb", 0)
    f.read(f.read(2)[1]); c.sendall(b"\5\0")
    kind = f.read(4)[3]
    host = socket.inet_ntoa(f.read(4)) if kind == 1 else f.read(f.read(1)[0]).decode()
    port = struct.unpack("!H", f.read(2))[0]
    print("CONNECT", host, port)
    try: u = socket.create_connection((host, port), 5)
    except OSError: c.sendall(b"\5\5\0\1" + bytes(6)); c.close(); return
    c.sendall(b"\5\0\0\1" + bytes(6))
    threading.Thread(target=pump, args=(c, u), daemon=True).start(); pump(u, c)
s = socket.create_server(("", 1080))
while True: threading.Thread(target=serve, args=(s.accept()[0],), daemon=True).start()
' >/dev/null
docker network connect "$id-out" "$id-relay"
docker start "$id-relay" >/dev/null
target=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$id-target")

worker() {
  docker run --rm --network "$id-task" --read-only --cap-drop ALL \
    --security-opt no-new-privileges --tmpfs /tmp:rw,nosuid,mode=1777 \
    --tmpfs /home/exec:rw,nosuid,uid=10001,gid=10001,mode=0700 \
    -e "ALL_PROXY=socks5h://$id-relay:1080" "$image" timeout 120 "$@" 2>&1 || true
}
# Capture before matching: in a pipe, grep -q exits at the first match, and
# pipefail then reports the writer killed by SIGPIPE as a missing line.
relayed() { local log; log=$(docker logs "$id-relay" 2>&1); grep -qxF "$1" <<<"$log"; }
fail() { echo "FAIL: $1"; echo "$2" | tail -40; docker logs "$id-relay" 2>&1 | tail; exit 1; }

for _ in $(seq 1 30); do
  out=$(worker umbra-proxychains openssl s_client -connect "$target:443" </dev/null)
  grep -q relay-test-target <<<"$out" && break
  sleep 1
done
grep -q relay-test-target <<<"$out" || fail "no TLS handshake with the target through the relay" "$out"
echo "PASS: umbra-proxychains reaches the target through a relay named by hostname"

out=$(worker testssl --color 0 --warnings off -p "$target:443")
grep -Eq 'TLS 1\.3 +offered' <<<"$out" || fail "testssl did not grade the target" "$out"
echo "PASS: testssl grades the target's own TLS stack"

# The worker cannot resolve this name; only the relay can.
out=$(worker testssl --color 0 --warnings off -p "$id-target:443")
grep -Eq 'TLS 1\.3 +offered' <<<"$out" || fail "testssl did not grade a target named by hostname" "$out"
relayed "CONNECT $id-target 443" || fail "the relay was not asked for the target by name" "$out"
echo "PASS: testssl grades a target only the relay can resolve"

# The login fails (the target is no SSH server); the connection is what counts.
out=$(worker nxc ssh "$id-target" -u user -p pass)
relayed "CONNECT $id-target 22" || fail "nxc did not connect through the relay" "$out"
echo "PASS: nxc reaches the target through the relay"

for tool in nuclei httpx subfinder katana dalfox ffuf; do
  out=$(worker "$tool" -h)
  grep -qi 'usage\|flags' <<<"$out" || fail "$tool does not start" "$out"
done
out=$(worker sqlmap --version)
grep -Eq '^[0-9]+\.[0-9]+' <<<"$out" || fail "sqlmap does not start" "$out"
echo "PASS: the bundled recon tools start under uid 10001"
