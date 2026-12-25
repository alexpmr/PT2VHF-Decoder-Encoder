# SignPath Foundation: application data

**Project name:** PT2VHF CW (PT2VHF Morse Decode & Sender)

**Repository:** https://github.com/alexpmr/PT2VHF-Decoder-Encoder

**Download page:** https://www.pt2vhf.com/cw

**Maintainer:** Alex Rodrigues, GitHub @alexpmr (independent community project)

**License:** MIT (https://github.com/alexpmr/PT2VHF-Decoder-Encoder/blob/main/LICENSE). The Windows package bundles
Electron and Chromium under their own open-source licenses.

**Build system:** GitHub Actions, GitHub-hosted Windows runners
(`.github/workflows/windows-installer.yml`): tests, Electron packaging, NSIS installer.

**Description:** Open-source Morse code (CW) decoder for radio amateurs. It decodes CW from the radio's audio
(sound card or microphone), shows a waterfall with click-to-tune, automatic tuning and AFC, reduces noise and
keeps a local QSO log with ADIF export and import. Receive only: it does not key a transmitter. Audio is
processed locally; the program has no advertising, analytics or telemetry.

**Files to sign:** `PT2VHF CW.exe` and `PT2VHF-CW-Setup-<version>.exe`, product name `PT2VHF CW`.

**Code signing policy:** https://github.com/alexpmr/PT2VHF-Decoder-Encoder/blob/main/CODE_SIGNING_POLICY.md

**Roles:** committer, reviewer and approver: Alex Rodrigues (https://github.com/alexpmr).

**Current release:** 0.1.0-beta.6 (test version), downloadable from the page above.
