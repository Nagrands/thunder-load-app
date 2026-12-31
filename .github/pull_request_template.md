## Summary

<!-- Assistants should suggest a commit title in the final chat reply and commit only on explicit request. -->

What changed and why.

## D.O.C.S. Checklist

### D — Discover

- [ ] Problem and expected user outcome are clearly described.
- [ ] Affected areas are listed (`UI`, `main`, `IPC`, `tools`, `build`, `docs`).

### O — Organize

- [ ] Implementation steps are defined.
- [ ] Risks and rollback notes are captured.
- [ ] Validation commands are selected.

### C — Check

- [ ] `pnpm run lint`
- [ ] `pnpm test`
- [ ] `pnpm run check`
- [ ] `pnpm run whats-new:build` (when changing the version, release notes or media)
- [ ] `pnpm run whats-new:build --next-patch` for upcoming patch notes or `pnpm run whats-new:build --current` for the current release
- [ ] `pnpm run templates:build` (if `templates/*.njk` changed)
- [ ] `pnpm run test:ui` (rebuilds templates and CSS for renderer style changes)
- [ ] Manual sanity check completed for key user flow
- [ ] IPC registry/handler/preload/API checked together (if IPC changed)
- [ ] Packaged target-OS smoke completed (if associations/system integration changed)

### S — Share

- [ ] `whats-new.md` and `whats-new.en.md` updated (if user-facing behavior changed)
- [ ] Checked affected documentation against the change. List updated pages or explain why no edits were needed.
- [ ] Updated both site guides (EN/RU) for changed behavior and all affected overviews (EN/RU/UK).
- [ ] Updated the root `AGENTS.md` feature map, documentation index and both workflow guides where responsibilities or rules changed.
- [ ] For site edits, ran `pnpm test`, `pnpm run build` and `pnpm run test:links` in `website/`.
- [ ] PR description includes verification results and known limitations

## Verification Notes

List commands run and short results.
