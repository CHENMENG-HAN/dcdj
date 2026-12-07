# Security Policy

## Supported versions

dcdj is maintained by one person in their spare time. Security fixes go into the latest release only.

| Version | Supported |
|---|---|
| Latest release | Yes |
| Older releases | No. Upgrade to the latest release. |

## Reporting a vulnerability

**Do not open a public issue, pull request or discussion for a security problem.**

Report it privately through GitHub instead:

1. Open the [Security tab](https://github.com/CHENMENG-HAN/dcdj/security) of this repository.
2. Click **Report a vulnerability**. You can also go straight to the [new advisory form](https://github.com/CHENMENG-HAN/dcdj/security/advisories/new).

Please include:

- the affected component (`bot`, `music-server`, `web`, the Docker images or the release workflow) and version or commit
- steps to reproduce, or a proof of concept
- what an attacker gains, and what access they need first (a Discord account in the server, a web console login, network access to the gRPC port, and so on)

You should get a first reply within 7 days. Once a fix is released, the advisory is published with credit to you, unless you ask not to be named.

## Scope

These are in scope:

- the web console and its HTTP API (authentication, session handling, `Origin` checks, CSP, input validation)
- the gRPC API between `bot` and `music-server` (the `MUSIC_AUTH_TOKEN` check)
- how URLs and search terms are passed to `yt-dlp`
- secrets leaking into logs, API responses or the published images
- the release workflow and the published images

These are out of scope:

- problems in a deployment that ignores the documented setup, such as exposing the gRPC port to the internet
- vulnerabilities in dependencies (`yt-dlp`, `discord.js`, Songbird and others) that dcdj does not make worse. Report them to the upstream project.
- denial of service that needs a valid web console login or Discord access to the server
