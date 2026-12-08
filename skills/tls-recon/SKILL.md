---
name: tls-recon
description: "Assess the TLS/SSL posture of an authorized, in-scope service with testssl.sh: supported protocol versions (SSLv2/3, TLS 1.0-1.3), cipher suites and their strength, key exchange and forward secrecy, certificate chain, expiry and name match, and well-known TLS flaws (ROBOT, Heartbleed, BEAST, padding oracles). Invoke when a finding depends on the transport layer rather than the HTTP body: weak or deprecated protocols, bad ciphers, an expired or mismatched certificate, or a named TLS CVE. ssh-audit covers SSH; this covers everything over TLS."
---

# tls-recon: TLS posture with testssl.sh

testssl.sh probes a service's real TLS stack and prints a graded report. It fills
the one transport-layer gap in the toolset: nuclei/httpx speak HTTPS but do not
grade the handshake, and bbot's `sslcert` module only pulls the certificate.

## Why this runs over the SOCKS5 relay (and what you see)

`testssl` on PATH is a wrapper that runs the real script through
`umbra-proxychains`, i.e. the SOCKS5 raw-TCP relay (`ALL_PROXY`). This is
deliberate and load-bearing:

- The HTTP(S) recording proxy MITM-terminates TLS to capture request/response
  bodies. If testssl went that way it would grade the proxy's certificate and
  cipher list, not the target's, and every result would be wrong.
- The SOCKS5 relay is a raw byte tunnel, so testssl completes a real handshake
  with the target and the connection is recorded as a `raw_tcp_streams` row that
  backs the finding.

So always call `testssl <host>:<port>`. Never run `/opt/testssl/testssl.sh`
directly: it has no route, and a connect failure there is not evidence that a
protocol or cipher is unavailable.

## Running it

- Full assessment: `testssl example.com:443`.
- Scope the run when you only need one answer (faster, quieter):
  `--protocols`, `--ciphers`, `--vulnerable` (known CVEs), `-S` (certificate),
  `--std` (cipher categories). Example: `testssl --protocols --vulnerable host:443`.
- STARTTLS services: `testssl --starttls smtp host:25` (also ftp, imap, pop3,
  ldap, postgres, mysql).
- Machine-readable output for ingestion: `--jsonfile-pretty out.json` in your run
  directory, then record the graded lines; do not paste the whole report into a
  fact.

## Reading the result into evidence

testssl grades each item (OK / LOW / MEDIUM / HIGH / CRITICAL). The grade is a
prior, not a verdict:

- A weak protocol or cipher is a finding only if the server actually negotiates
  it (testssl offering it in a list is the negotiation; copy that line). State
  the measured impact (which protocols/ciphers were accepted, cert expiry date or
  name mismatch), not "weak TLS".
- Certificate name mismatch, expiry and self-signed status are facts about the
  presented chain; record them with `source: target_response` and the exact
  testssl line.
- Deprioritize noise: a HIGH on an internal/again-out-of-scope host is intel. TLS
  posture findings are low severity unless they enable interception of a real
  authenticated flow; say so rather than inflating them.

It is read-only: testssl never modifies the target. Record one `record_fact` with
the graded lines as evidence; raise a finding only for a negotiated weakness tied
to an in-scope, reachable service.
