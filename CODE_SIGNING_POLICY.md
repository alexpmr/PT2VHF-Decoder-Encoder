# Code signing policy

## Scope

This policy applies to official Windows releases of **PT2VHF CW** (PT2VHF Morse Decode & Sender) published from:

https://github.com/alexpmr/PT2VHF-Decoder-Encoder

Download page: https://www.pt2vhf.com/cw

Project-authored source code is licensed under the MIT License ([LICENSE](LICENSE)). The Windows package also
contains Electron and Chromium, distributed under their own open-source licenses; their notices are shipped in the
installed program folder (`LICENSE.electron.txt` and `LICENSES.chromium.html`).

## Current signing status

Official Windows releases are currently **unsigned** while the project completes the onboarding for the
SignPath Foundation Open Source program. Until then Windows reports the publisher as unknown.

Once signing is active:

> Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Team roles

This is a single-maintainer project.

- **Committer and reviewer:** Alex Rodrigues, GitHub [@alexpmr](https://github.com/alexpmr)
- **Approver:** Alex Rodrigues, GitHub [@alexpmr](https://github.com/alexpmr)

This section must be updated before any other person takes part in the signing process. Maintainers use
multi-factor authentication on GitHub and on SignPath.

## Build provenance

Official binaries are built from this repository by GitHub Actions on GitHub-hosted Windows runners
(`.github/workflows/windows-installer.yml`), after the automated tests pass. No developer workstation produces a
signed release. Every signing request needs manual approval, and only two files are signed, both built from this
source code:

- `PT2VHF CW.exe` (the installed program)
- `PT2VHF-CW-Setup-<version>.exe` (the installer)

Third-party binaries inside the package are never signed with the project certificate.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the
user or the person installing or operating it, with one exception that is described here: the installed program
checks https://www.pt2vhf.com for a new version when it starts and from the Help menu. That request carries only
the program name and version; no audio, log, callsign or other personal data is sent. Audio is processed locally.
The website counts update checks per day without storing IP addresses.

## Installation and uninstallation

The installer (NSIS) lets the user choose the folder, creates Start menu and desktop shortcuts and registers a
standard Windows uninstaller ("PT2VHF CW" in Installed apps). It does not change system settings.

## Credential handling

Code-signing keys never exist in this repository or in the CI. The SignPath API token and organization ID are
stored only as GitHub Actions secrets.

## Reporting

Report a suspected policy violation by opening an issue in this repository, or to support@signpath.io.
