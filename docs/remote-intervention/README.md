# Secure remote support for Home Assistant: security architecture

How Velarys gets secure remote access to a customer's Home Assistant to fix something, without port
forwarding, without holding a standing key to the home, and without having to trust its own server.
The same design answers the usual Home Assistant security questions about remote access: what is
exposed to the internet, what is end-to-end encrypted, and what happens if a server is compromised.

> **Status.** Beta channel: add-on `0.4.0-beta.3`, hub API contract `0.8.0`. Tested end to end,
> through a real tunnel, on a test installation. Not yet deployed at a customer. Source
> links point to the [`beta`](https://github.com/Velarys-org/velarys-ha-addons/tree/beta) branch.

The add-on is public, under the MIT licence, so every claim below about the hub can be checked
against the code. The Velarys central server lives in a private repository. Its role is described
here, and the design assumes it may be compromised.

## Contents

1. [Goals and threat model](#1-goals-and-threat-model)
2. [Options we rejected](#2-options-we-rejected)
3. [Architecture](#3-architecture)
4. [Lifecycle of a session](#4-lifecycle-of-a-session)
5. [Keys and cryptography](#5-keys-and-cryptography)
6. [What is encrypted, and who can read what](#6-what-is-encrypted-and-who-can-read-what)
7. [Compromise analysis](#7-compromise-analysis)
8. [Confinement and supply chain](#8-confinement-and-supply-chain)
9. [Known limits](#9-known-limits)
10. [Source map](#10-source-map)

## 1. Goals and threat model

**Goals**

- **The customer decides.** Nothing opens unless someone on the customer's side clicks a button in
  Home Assistant. Every session is time-boxed, visible while it runs and logged afterwards. The
  customer can end it at any moment.
- **No standing access.** Outside a session there is no listening port, no published address that
  leads to the home, and no enabled account Velarys could log in with.
- **No cleartext on the wire.** The intervention stream is end-to-end encrypted, from the
  technician's workstation to a relay inside the add-on. The tunnel provider relays ciphertext.
- **Velarys's own server is not a trust anchor.** If the central is fully compromised, it must
  not be able to open a session, add a technician, extend access or redirect the tunnel.

**Adversaries considered**

| Adversary | Assumed capability |
|---|---|
| Internet attacker | Scans, guesses hostnames, replays captured traffic |
| The tunnel provider, or a compromised provider edge | Sees and can tamper with anything it terminates |
| Compromised Velarys central | Full control of its database, its HPKE private key and its admin UI |
| Stolen Home Assistant backup | Restores the backup on another machine |
| Revoked or removed technician | Still holds a workstation key |

**Out of scope:** a compromised technician workstation during a session it is authorised for (it
can do what an authorised technician can do), and the customer's own Home Assistant administrators,
who already have full control of the device.

## 2. Options we rejected

| Option | Why not |
|---|---|
| Port forwarding on the customer's router | A permanent inbound door, exposed to scans |
| Reuse the customer's own Tailscale (start or stop it for maintenance) | Interferes with the customer's own remote access |
| A provider tunnel in HTTP mode | The provider terminates TLS and can read the session |
| A VPN node inside the add-on (Tailscale, Headscale, NetBird, ZeroTier) | A second provider or another server to run and secure |
| Reverse SSH tunnel to a bastion | An exposed Velarys server, and a shell-shaped access path |

The design that remains is a provider-hosted outbound tunnel in **raw TCP mode**, started by the
add-on for the duration of a session only, carrying a TLS stream that terminates **on the hub**.

## 3. Architecture

![Remote intervention: components and network flows](img/architecture.svg)

| Component | Where | Role |
|---|---|---|
| Agent | Add-on, Node 24 | Enrolment, signed heartbeat, consent proof, session state |
| Panel | Add-on, Home Assistant ingress | The customer's only entry point: request, watch, end |
| TLS relay | Add-on, `127.0.0.1:8443` | Terminates TLS 1.3, enforces mutual auth, forwards raw TCP to HA |
| Tunnel connector | Add-on, child process | Outbound tunnel connector, **running during a session only** |
| Central | Velarys, private repo | Stores consent proof and sealed secrets, hands out the tunnel token, relays the signed technician list |
| `yarn connect` | Technician workstation | Pins the hub key, verifies the session certificate, presents the client key |
| Access gateway | Tunnel provider | Identity plus hardware-key MFA before any byte reaches a tunnel |

All network connections from the hub are **outbound**:

- **Agent to central:** HTTPS to the Velarys endpoint. Every request is signed (§5).
- **Tunnel connector to the provider's edge:** QUIC or HTTP/2, during a session only.
- **Relay:** listens on loopback only, so only the connector in the same container can reach it.
- **Panel:** accepts connections from the Supervisor's ingress proxy only.

Each installation gets **its own** tunnel, its own random hostname and its own gateway application.
The provider credentials that can create or edit tunnels never sit on the central.

## 4. Lifecycle of a session

![Lifecycle of a remote intervention session](img/session-lifecycle.svg)

### Opening (only the customer can)

1. **Request.** A Home Assistant administrator clicks *Request an intervention* in the Velarys panel
   and picks 1 h, 4 h or 24 h. There is no renewal. The request needs a CSRF header and comes
   through ingress, which tells the add-on which HA user asked
   ([`panel.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/panel.ts)).
2. **Backup.** The add-on takes a Home Assistant backup. If it fails, nothing opens.
3. **Session certificate.** A fresh ECDSA P-256 key and self-signed certificate are created. They
   are kept **in memory only** and valid for the session plus one hour. There is no certificate
   authority: what matters is the SHA-256 fingerprint, which the hub signs with its Ed25519 identity
   key ([`cert.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/cert.ts)).
4. **Relay.** The relay starts on loopback with that certificate, TLS 1.3 minimum, and requires a
   client certificate.
5. **Maintenance account.** The Home Assistant user `velarys-maintenance` is enabled with
   `local_only: true` and a fresh 24-byte random password. `local_only` means HA refuses it from
   anywhere but the local network, and the relay connection counts as local
   ([`ha-actions.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/ha-actions.ts)).
6. **Consent proof.** The hub sends a signed request to the central with:
   - when, for how long, and the SHA-256 of the HA user id that consented (not its name);
   - the certificate fingerprint signed by the hub key;
   - the password and the customer's note, **HPKE-sealed** for the central.

   If the central does not record it, the session is cancelled. HA's own logbook keeps 10 days and
   can be wiped by an admin, so the proof lives on the central.
7. **Tunnel token.** The central answers with the tunnel's connector token, and only in that reply.
   The hub checks that the token designates the **tunnel ID signed by the manager** (§7.1) before
   starting the tunnel connector. Otherwise the session is cancelled (`tunnel_mismatch`) and the account
   disabled.
8. **Notification.** The panel shows *Waiting for Velarys*, with an HA notification and a logbook
   entry.

### Connecting: three independent gates

1. **Access gateway.** The technician signs in with identity plus a hardware-key or passkey MFA.
   Without that, the tunnel's hostname returns nothing.
2. **Mutual TLS on the hub.** `yarn connect` presents a client certificate for the workstation's own
   P-256 key. The relay accepts it only if the key's SPKI SHA-256 appears in the **technician list
   signed by the manager's passkey** for this hub. The hub verifies that signature itself, against
   a public key pinned in the add-on.
3. **Home Assistant login,** with the session's password.

Before any byte is piped, `yarn connect` checks the server certificate. Its SHA-256 must equal the
fingerprint the hub signed, and the hub's public key must match the one pinned on the workstation
at first contact (§7.1).

The customer sees who is connected (*Arnaud, from Velarys, is connected*). Each new technician
triggers a notification.

### Closing: any of four events

| Trigger | Mechanism |
|---|---|
| Customer clicks *End now* | Panel |
| Expiry | The hub's own timer |
| Velarys posts *intervention done* in the session thread | Polled every 10 s. The only message the central can send that changes state, and it can only **remove** access |
| Add-on restart or stop | On start, the agent **always** disables the account and closes any orphaned session |

On close:

- the tunnel and relay stop, and the token is dropped from memory;
- the account is disabled, which makes Home Assistant revoke its refresh tokens at once, and its
  credential is deleted;
- a failed disable is retried every minute.

The closure and the activity log are reported to the central, sealed, and retried until delivered.

### What the customer can review

While a session runs, the relay passes a **read-only copy** of the stream to an activity tap
([`activity.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/activity.ts)).
The tap records pages loaded, panels opened and service calls. It never records the WebSocket
`auth` message, URL parameters or typed values. The customer sees pages and panels by default, and
*Show all* adds actions. The full log goes to the central, sealed.

## 5. Keys and cryptography

| Key | Algorithm | Created by | Stored | Used for | Verified by |
|---|---|---|---|---|---|
| Hub identity | Ed25519 | Hub, at enrolment | `/data/identity/` (0700/0600), **excluded from backups** | Signs every request (RFC 9421) and each session's certificate fingerprint | Central; `yarn connect` |
| Session certificate | ECDSA P-256, self-signed | Hub, per session | Memory only | Server side of the relay's TLS 1.3 | `yarn connect`, by signed fingerprint |
| Technician key | ECDSA P-256 | Workstation, `yarn connect --enroll` | `~/.config/velarys/`, 0600. Only its SPKI hash leaves, pasted by hand | Client side of mTLS | Hub relay, against the signed list |
| Manager passkey | WebAuthn (ES256 or EdDSA), UP and UV required | Manager's authenticator | Authenticator. Public key **pinned in the add-on** | Signs technician lists (with the tunnel ID) and free-text replies | Hub; central |
| Central sealing key | HPKE (RFC 9180): DHKEM X25519, HKDF-SHA256, AES-128-GCM | Velarys | Central only. Public key **pinned in the add-on** | Seals passwords, notes, activity, tunnel tokens at rest | Central (decryption) |
| Hub reply key | X25519 | Hub | `/data/identity/`, excluded from backups | Receives free-text replies resealed for this hub | Hub (decryption) |
| Enrolment code | Random, one-time use, short-lived | Central | Central, hashed | First contact | Central |

**Request signing.** HTTP Message Signatures (RFC 9421) with Ed25519:

- covered components: `@method`, `@authority`, `@path` and `content-digest`;
- parameters: `keyid`, `alg`, `created`, `expires` and `nonce`;
- maximum age 300 s, clock tolerance 60 s;
- nonces are kept in a replay registry.

**Sealing.** HPKE base mode with `info = velarys.ticket/1`. The AAD binds each ciphertext to a hub
and a purpose (for example `intervention-password:<sessionId>`), so a sealed blob cannot be
replayed elsewhere.

**No CA anywhere in the session path.** Both TLS ends are authenticated by key fingerprints that
are signed (server side) or listed in a signed statement (client side). The X.509 encoding is
written by hand in the contract package, so no dependency sits in the security path.

## 6. What is encrypted, and who can read what

![Encryption layers and who can read what](img/encryption-layers.svg)

There is exactly one cleartext hop. It runs from the relay to Home Assistant Core, on the internal
container network of the customer's device, and it never leaves the device. That is also where the
activity tap reads.

On the hub-to-central path, the provider terminates TLS at its edge. Request integrity rests on the
Ed25519 signature, and the sensitive fields rest on HPKE. What the provider can read there is listed
in the diagram: connection metadata, heartbeat fields (versions, a health summary), ticket statuses
and the codes of template replies. It never reads the session, a password, a customer message or
the activity log.

## 7. Compromise analysis

![If the Velarys central is fully compromised](img/compromised-central.svg)

### 7.1 The central

The central is treated as untrusted for anything that grants access. Everything that opens a door
is decided or verified **on the hub**, with keys the central does not hold:

- **Opening a session** requires a click in the panel. The central can only flip
  `interventionAvailable`, which merely shows or hides the button.
- **The technician list** must carry a manager passkey signature for this hub ID, and must not be
  older than the list in force
  ([`intervention-central.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/intervention-central.ts)).
- **Duration and expiry** are enforced by the hub's own timer.

**The tunnel binding.** The connector token comes from the central, so the hub does not take it on
trust. Otherwise a compromised central could, during a session the customer opened, hand over a
token for a tunnel of its own, routed straight to `homeassistant:8123`. The connection would look
local to Home Assistant, and with the session password, which the central can unseal, it would
bypass both the access gateway and the relay's mutual TLS.

The tunnel ID is therefore **inside the technician list the manager signs**
(`velarys.technicians/2`). The hub reads the tunnel identifier carried inside the connector token,
compares it with the signed `tunnelId`, and refuses anything else
([`intervention.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/intervention.ts),
`doOpen`). A tunnel belonging to Velarys's account with that ID can only be reconfigured with the
provider credentials, which never sit on the central.

**The hub key, seen from the workstation.** `yarn connect` reads the session details from the
central's admin, including the hub's public key. It **pins** that key per hub at first
connection, like SSH's `known_hosts`, and refuses a changed key. Without pinning, a compromised
central could present its own key, certificate and signature and lead the technician into a fake
Home Assistant.

**What the central can still do:**

- read what is sealed for it: session passwords, customer notes, activity logs;
- refuse to open sessions, or end them;
- show misleading data in its own admin UI, to Velarys staff.

**Known limit:** an attacker who controls the admin UI at the moment the manager signs can get an
unintended statement signed for that one hub. The passkey ceremony signs a hash; the UI shows the
statement.

### 7.2 The tunnel provider

- **Session traffic:** ciphertext only. The TLS keys live on the workstation and in the hub's
  memory.
- **Hub-to-central traffic:** a malicious edge can read the fields listed in §6, but it cannot
  forge a hub request (no hub key) or read sealed fields (no HPKE key).
- **Provider account compromise:** an attacker could rewrite the ingress of the legitimate tunnel.
  They would still need the session password, which is sealed for the central and only valid while
  the customer keeps a session open.
- **Outage:** it blocks both monitoring and intervention. This is an accepted single point of
  failure.

### 7.3 A technician

- **Removed from a hub's list:** the relay re-checks its open connections at once and drops theirs.
- **Revoked at the central only:** cuts nothing by itself; access ends when a new list without them
  is signed.
- **Removed from the gateway's access group:** loses every tunnel at once.

### 7.4 A stolen backup

The identity and reply keys are excluded from Home Assistant backups (`backup_exclude`). A
restored backup cannot impersonate the hub, and a new enrolment needs a fresh one-time code.

## 8. Confinement and supply chain

- **AppArmor** ([`apparmor.txt`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/apparmor.txt)):
  the agent reads `/app` and writes `/data` only. Its single allowed exec is the tunnel connector, which
  runs under a **child profile that denies `/data`**, so it cannot read the hub's identity or
  tickets. Home Assistant rates the add-on 8/8.
- **No shell at runtime:** `ENTRYPOINT ["node", "dist/main.js"]` replaces the base image's
  entrypoint script.
- **The tunnel connector is pinned** by version and per-architecture SHA-256 in the
  [`Dockerfile`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/Dockerfile).
  A mismatch fails the build.
- **The token never appears in argv:** it is passed through the environment, with `HOME` pointed
  away from `/data`.
- **Dependencies:** `yarn install --immutable`. A published version is never rebuilt
  (`skip-existing`).
- **Contract:** the hub API package is vendored from the central into
  [`vendor/hub-api/`](https://github.com/Velarys-org/velarys-ha-addons/tree/beta/velarys/vendor/hub-api),
  with a fixed schema. The central refuses any field outside it.

**Not in place yet:**

- base image pinned by digest;
- GitHub Actions pinned by commit SHA;
- an image signature verified on the device.

## 9. Known limits

- **Beta.** Tested on a test installation through a real tunnel, not yet at a customer.
- **One privilege level.** The maintenance account is a full HA administrator. A narrower
  "diagnostic" level is designed but not built.
- **The activity log is not a tamper-proof audit.** The tap sees what goes through Home Assistant's
  web and WebSocket APIs. Changes made another way, through the filesystem or a shell add-on, are not
  recorded, and an administrator session could tamper with the add-on itself.
- **Adding a manager passkey means releasing a new add-on version,** because the keys are pinned.
- **No offline signing key** for messages sent down to hubs. Today the central sends down only
  passkey-signed free text, signed technician lists, and codes from a closed list that the panel
  turns into its own wording.

## 10. Source map

| File | What to read it for |
|---|---|
| [`src/intervention.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/intervention.ts) | Session state machine, `doOpen`, tunnel binding, close paths, recovery on start |
| [`src/relay.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/relay.ts) | TLS 1.3 termination, mTLS against the signed list, re-check on list change |
| [`src/tunnel.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/tunnel.ts) | Tunnel connector lifecycle, token handling |
| [`src/intervention-central.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/intervention-central.ts) | Consent proof, sealing, verification of the technician list |
| [`src/ha-actions.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/ha-actions.ts) | Maintenance account, backup |
| [`src/activity.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/activity.ts) | What the activity tap records, and what it never does |
| [`src/panel.ts`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/src/panel.ts) | Ingress-only panel, CSRF, who opened the session |
| [`vendor/hub-api/`](https://github.com/Velarys-org/velarys-ha-addons/tree/beta/velarys/vendor/hub-api) | Contract: schemas, signing, sealing, technician lists |
| [`apparmor.txt`](https://github.com/Velarys-org/velarys-ha-addons/blob/beta/velarys/apparmor.txt) | Confinement, including the tunnel connector's child profile |

To report a vulnerability, write to [contact@velarys.fr](mailto:contact@velarys.fr) rather than
opening a public issue.
