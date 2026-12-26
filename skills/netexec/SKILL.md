---
name: netexec
description: "Enumerate and test authentication against Windows/Active Directory network services (SMB, LDAP, WinRM, MSSQL, SSH, FTP, RDP, VNC) with netexec (nxc) on an authorized, in-scope target: null-session and credentialed SMB/LDAP enumeration (shares, users, groups, password policy, delegation), credential and hash validation across hosts, and policy-gated spraying. Invoke on internal or AD engagements when impacket's point tools are too low-level and you need breadth across a host or a small host list. A successful auth or an enumerated object is a lead; a finding still needs reproduction and captured evidence."
---

# netexec: AD / SMB / LDAP / WinRM enumeration under policy gates

netexec (the maintained successor to CrackMapExec, CLI `nxc`) speaks the common
Windows and network-service protocols and reports one structured line per host.
It complements the impacket point tools already in the image: use `nxc` for
breadth ("what does this host expose, do these creds work here"), and impacket
(`secretsdump`, `GetNPUsers`, `psexec`, ...) for the single deep action.

## Routing (do not bypass)

`nxc` and `netexec` on PATH are wrappers that run the real binary through
`umbra-proxychains`, i.e. the SOCKS5 raw-TCP relay (`ALL_PROXY`). The worker has
no direct route and netexec opens raw sockets that ignore the proxy env on their
own, so the wrapper is the only path that reaches a target, and every connection
is recorded as a `raw_tcp_streams` row that backs your evidence.

- Always call `nxc` / `netexec`. Never call `/opt/netexec/bin/nxc` directly: it
  has no route and its failures are not evidence.
- The relay is TCP only. Kerberos over UDP and name resolution over UDP are not
  relayed; prefer TCP paths and pass explicit hosts. If a feature needs UDP,
  record it as a tool limitation, do not treat its empty result as a negative.

## Hard gates (read before running)

1. **Authorization & scope.** Only hosts inside the task's authorized scope. One
   intent = one named pass against an in-scope host or a list you wrote from
   in-scope hosts. An auth success on an out-of-scope host is intel, never a
   finding and never auto-scoped.
2. **Spraying is loud and locks accounts.** Password spraying, brute forcing and
   mass auth are state-changing and can trigger lockouts. Run them only with
   explicit written permission, honor the domain lockout policy (read it first
   with a null/low-priv `--pass-pol`), use one password per round with a wait,
   and never exceed the program's rate. Without that permission, restrict to
   enumeration and validating credentials you were given.
3. **No dumping without permission.** `--sam`, `--lsa`, `--ntds` and module
   credential dumps extract secrets; treat them as high-impact actions gated by
   the engagement rules and operator approval, not routine enumeration.
4. **Evidence or it did not happen.** A finding (e.g. "these creds grant admin on
   N hosts", "null session lists shares") needs the recorded connection plus the
   exact nxc output line copied into the fact/finding, and a measured count
   (hosts reached, objects returned), not a claim.

## Useful first passes (enumeration profile)

- SMB surface, no creds: `nxc smb <host> -u '' -p ''` then `--shares`,
  `--pass-pol`, `--users`, `--groups`.
- Validate a credential across a list: `nxc smb hosts.txt -u user -p 'pass'`
  (add `--local-auth` for local accounts). `+` in the output means success.
- LDAP/AD objects: `nxc ldap <dc> -u user -p pass --users --groups`,
  `--password-not-required`, `--trusted-for-delegation`, `--asreproast out.txt`,
  `--kerberoasting out.txt`.
- Service reach: `nxc winrm|mssql|ssh <host> -u user -p pass` to confirm where a
  credential actually lets you execute.

Keep passes scoped (one host or a short list, one protocol). Write the enumerated
assets with `insert_assets`, the conclusion as one `record_fact` with the nxc
line as evidence and `source: tool_output`, and only reproduced, evidence-backed
access as a finding.
