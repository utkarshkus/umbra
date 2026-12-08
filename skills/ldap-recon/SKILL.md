---
name: ldap-recon
description: "Query an authorized, in-scope LDAP/Active Directory directory directly with ldapsearch (OpenLDAP client): anonymous or credentialed binds, raw filters over users, groups, computers, GPOs and schema, and targeted attribute reads that netexec's canned queries do not expose. Invoke when you need exact control over an LDAP filter or base DN on an AD engagement; use netexec first for the common enumerations (users, groups, delegation, AS-REP/Kerberoast)."
---

# ldap-recon: raw LDAP/AD queries with ldapsearch

`ldapsearch` gives filter-level control over a directory that netexec's fixed
queries do not. Reach for it when you know the object, attribute or filter you
want; otherwise `nxc ldap` is faster for the standard sweeps.

## Routing (required)

ldapsearch is an OpenLDAP client: it opens a raw TCP socket and does not honour
`ALL_PROXY`. The worker has no direct route, so run it through the relay wrapper:

```
umbra-proxychains ldapsearch -x -H ldap://<dc-host> -b "<base-dn>" "<filter>" <attrs>
```

Without `umbra-proxychains` it cannot reach the DC and any empty result is a
routing failure, not a real negative. The relayed connection is recorded as a
`raw_tcp_streams` row that backs the fact.

## Common queries

- Anonymous base probe (RootDSE, often readable): `-x -b "" -s base "(objectClass=*)"`
  to read `defaultNamingContext`, `dnsHostName`, supported controls.
- Users: `-b "DC=corp,DC=local" "(objectCategory=person)" sAMAccountName description memberOf`.
- Service accounts (Kerberoastable): `"(&(objectCategory=person)(servicePrincipalName=*))" sAMAccountName servicePrincipalName`.
- AS-REP candidates: `"(userAccountControl:1.2.840.113556.1.4.803:=4194304)"`.
- Credentialed simple bind: add `-D "CORP\\user" -w 'pass'` (or `-y passfile`).
  Prefer LDAPS (`-H ldaps://`) where offered so the bind password is not sent in
  the clear through the relay.

## Gates and evidence

- Authorized, in-scope DC only. One intent = one named query pass.
- A readable attribute (e.g. a password in `description`, an SPN set, a stale
  account) is a lead; copy the exact returned entry as evidence with
  `source: target_response`, and record a measured count (entries returned). Raise
  a finding only when the exposure is reproducible and in scope.
- ldapsearch reads by default. Do not use `ldapmodify`/`ldapadd` against a target
  directory: those are state-changing and out of bounds unless the finding's
  mechanism requires it and the engagement rules plus operator approval allow it.
