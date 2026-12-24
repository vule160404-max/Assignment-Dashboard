# Release checklist
- [x] P1 Validate scale, sample quotas and item names. Run deterministic simulation off main thread. Show deviations and provenance.
- [x] P2 Read summary Markdown, independently verify statistics, export marked CSV, keep source survey isolated.
- Rollback by reverting this commit and redeploying the prior version.
P1 Compose, copy, preview and customize ten prompts. P2 Validate pasted JSON, preserve Markdown and report missing fields.

## Revised scope - prompt only
Replace Data Lab tools with a single reusable simulation prompt, optional context, copy and TXT export. Preserve existing stored data and independent Dispatch Room analysis. Verify prompt and production bundle locally.
