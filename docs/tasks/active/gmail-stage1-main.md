# Gmail stage one — local integration

Base a84924850 includes both newer watch changes. Candidate 5ba13bf1b
contains f6ca67c2e and 65a290bfd. Gmail changes are confined to backend
intake and provider code, tests and documentation. No schema or port changes.

Before integration, main frontend/scripts/start-local.js --print-config
reported 4200, 3000 and http://localhost:3000/. The backend environment,
Angular environment, process working directories and listening sockets
agreed. No feature port overrides are included.

On 5ba13bf1b a real DEV settings-page initial pull reached all 162 reference
attachments in 5m52s. The 1,180-message scan completed in 17m26s.
The isolated scanner excluded accounting AI and links. Drive checksums
matched, test uploads went to trash and DEV restoration was verified.
The newer watch changes have no shared paths with Gmail.

Run the release gate on the combined commit before advancing local main.

    git diff --check main HEAD
    pwsh -NoProfile -File scripts/deploy.ps1 full -VerifyOnly

Manual review on main should cover initial progress, completion and
attachment-only behavior. Production smoke and Docker checks remain
deployment gates. No push or deployment is authorized by this integration.
