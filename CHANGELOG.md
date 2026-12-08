# Changelog

## 1.1.0 - 2026-12-08

This version is built on the owner's August 2026 copy, which already replaced the original's fake
Classroom data with real Classroom advanced service calls and real mail sends (see *Changed from 1.0.0*).

### Fixed

- Fake Classroom integration (original 1.0.0): hard-coded courses, students and assignments, grades from
  `Math.random()`, and "reminders sent" without sending anything. All of it is real now: courses, rosters,
  coursework and submissions come from Classroom, ungraded work stays blank, and the reminder count is the
  number of emails actually sent.
- Classroom user IDs (21 digits) were written as numbers, so Sheets rounded them (`1.04738E+20`). IDs, due
  dates and "3 of 25" counts are written as exact text.
- Due dates were built in the script's time zone although Classroom sends UTC, and a report date used the
  server's locale. Due dates are UTC moments shown in the spreadsheet's time zone; the manifest time zone is
  `Etc/UTC` (it was `Africa/Lagos`).
- Two courses with the same name shared one sheet and overwrote each other, and a sheet of the user's own
  with the wanted name was cleared. GradeSync now only rewrites sheets it created (remembered by sheet id).
- Student names and assignment titles starting with `=`, `+`, `-` or `@` became live formulas.
- "Send Reminders" and "Email Report" sent mail immediately. Both ask first (number of emails, address).
- The settings dialog's default templates differed from the ones used when sending, so the text a teacher saw
  was not the text sent. Both use one server-side default.
- Sidebar: "Sync All" left the "Syncing all..." label forever when a step failed; results disappeared after
  3 seconds; errors were `alert()` pop-ups; buttons could be clicked twice. Results and errors now show inline
  and stay, and buttons are disabled while an action runs.
- Quick Sync from the sidebar showed a pop-up the sidebar could not read; the result is shown in the sidebar.
- A graded submission that was never returned counted as missing; it no longer does.
- Assignments beyond the first 60 were dropped silently; the result and the sidebar now say so.
- Quick Sync could run into the 6-minute limit with many courses; it stops starting new courses after about
  4.5 minutes and lists the rest.
- Per-assignment Classroom requests (one per assignment per sidebar load) replaced by one paged request per
  course using the `-` wildcard.
- `setWidth` on the sidebar (ignored by Sheets) removed; the unused `include()` helper removed.

### Added

- Confirmation before any email: the menu asks with the number of emails; the sidebar shows a confirmation
  box and refuses to send if the list changed since you reviewed it.
- "Last synced" time per course, shown in the sidebar.
- Sheets are frozen at the header row, and syncs hold the document lock so two syncs cannot interleave.
- Template length check (Document Properties values are limited to about 9 KB).
- Unit tests with a fake Classroom service and browser flow tests.

### Changed from 1.0.0

- The Classroom advanced service (v1) with read-only scopes: `classroom.coursework.students.readonly`
  replaces `classroom.coursework.students` (read and write). Mail goes through `MailApp`
  (`script.send_mail`), not Gmail.
- `onOpen(e)` builds the menu with `createAddonMenu()` and nothing else.
- The settings dialog is a real form; Help is a real dialog.

### Removed

- The hard-coded sample data, random grades and simulated reminders of 1.0.0.
- Rubric import/export (never implemented; no menu item).

## 1.0.0

- Original release.
