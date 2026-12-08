# GradeSync test report

Version 1.1.0, tested 2026-12-08. There was no earlier reviewed version of GradeSync: this report covers a
full review of the owner's August 2026 copy (`/home/user/gsheet/GradeSync`) against ADDON-GUIDE.md. The
January original (commit cec3bd1) had a simulated Classroom integration; the owner's copy already replaced it.

## How it was tested

| Suite | Command | Result |
|---|---|---|
| Static checks | `npm run check` | 0 errors, 0 warnings |
| Static, smoke and unit tests | `npm test` | 40 tests, 40 pass, 0 fail |
| Browser tests | `npm run test:ui` | 20 tests, 20 pass, 0 fail |

- **Static checks** (`tools/check-addon.mjs`): syntax, `google.script.run` targets, HTML file names, menu
  handlers, Apps Script API calls typechecked against `@types/google-apps-script`, manifest scopes (no
  unused or missing scope; the checker knows which scopes the Classroom service needs), XSS heuristics.
- **Runtime smoke tests** (`test/smoke.test.mjs`): the code loads in the mock, the menu is built in
  AuthMode.NONE and FULL with `createAddonMenu()`, `onInstall` adds it, every menu item runs.
- **Unit tests** (`test/gradesync.test.mjs`, 27 tests): each installs a fake Classroom v1 service (courses,
  students, coursework and submissions backed by plain data, paged two items at a time like the real API,
  recording every request) and checks what GradeSync asks for and what it writes. Covered:
  1. Menu in AuthMode.NONE; manifest: `Etc/UTC`, Classroom v1 service, read-only Classroom scopes, no Gmail or
     Drive scope; no hard-coded time zone in the code.
  2. Course list: active courses where `teacherId` is `me`, all pages, `lastSync` empty at first.
  3. Teacher with no courses; five kinds of API failure become readable messages; a failed sync writes nothing.
  4. Roster: header and rows, 21-digit user ID kept as text, count of students without email.
  5. Assignments: UTC due moments shown in the spreadsheet time zone (`2020-03-09 11:30` for 15:30 UTC in New
     York), date-only for no due time, blank when none, turned-in and graded counts.
  6. Grades: only assigned grades, blanks stay blank, average percentage.
  7. Average ignores assignments without points; empty courses give friendly results (no `getRange` with 0 rows).
  8. Names and titles that look like formulas are written as text.
  9. Re-sync reuses GradeSync's own sheet; the user's sheet with the wanted name is untouched; a renamed sheet
     is still found; two courses with the same name get separate sheets.
  10. `syncCourse` reads each list once (submissions with the `-` wildcard, 5 pages for 9 submissions).
  11. "Last synced" in the course list, in the spreadsheet time zone.
  12. More than 60 assignments: capped and the message says so.
  13. `syncAllCourses`: a failing course is reported with its reason and the count is honest; the time budget
      stops new courses and names the ones left.
  14. Missing work: past due and not turned in, not returned, not graded; future and undated work never missing;
      a graded but never-returned submission is not missing.
  15. Reminders: menu asks first (YES sends only to students with an address, the dialog says how many; NO
      sends nothing); the sidebar call refuses when the confirmed number no longer matches; the daily quota
      stops sending and says who was skipped; nothing missing sends nothing.
  16. Progress report: grade, graded and missing work, only one student's submissions requested, date in the
      spreadsheet time zone, unknown student and empty selection refused.
  17. Emailing a report uses the saved template and settings; a student without an address gets nothing.
  18. Settings: one default text for dialog and e-mail, round trip, oversized template refused.
  19. Everything the sidebar calls returns plain data (no `Date`/Apps Script object reaches `google.script.run`).
  20. Help and settings dialogs open.
- **Browser tests**: `ui.test.mjs` renders the sidebar and the settings dialog in headless Chromium and clicks
  every button. `gradesync-flows.test.mjs` (3 flows, 17 steps) drives the real server code step by step with
  a 300 px wide page: courses, students and missing work load; Classroom text is escaped (an `<img onerror>`
  name stays text); Sync All, Import Roster, Sync Grades and Quick Sync All show their results inline and
  re-enable the buttons; a Classroom failure is shown inline; the reminder confirmation box (cancel sends
  nothing, confirm sends exactly the confirmed emails); report generation and the email confirmation; the
  settings dialog (server defaults, validation, inline reset confirmation). Any `alert`/`confirm` pop-up fails the test.

## What the owner's version had already fixed

Compared with the original: real Classroom reads (`Courses.list` with `teacherId: 'me'`, rosters, coursework,
submissions, paged), no random or placeholder grades (ungraded stays blank), reminders sent with `MailApp` and
the reported count is the real one, honest error messages (`describeClassroomError_`), a working settings
dialog and Help dialog, escaping in the sidebar, a manifest with the Classroom service, `createAddonMenu()`
without an argument, and per-student progress reports. All of these are kept.

## Bugs still present in the owner's version (all fixed here)

| # | Owner's file:line | Symptom | Fix |
|---|---|---|---|
| 1 | `Code.gs:281-282`, `Code.gs:321` | Classroom user IDs (21 digits) and assignment IDs were written as numbers; Sheets rounds them (`1.04738E+20`), so the roster IDs were wrong. | Written as exact text. |
| 2 | `Code.gs:209` | Due dates built with `new Date(y, m-1, d, h, min)` in the script's time zone although Classroom's dates and times are UTC (wrong by the zone offset, and `Africa/Lagos` was pinned in the manifest). | `Date.UTC`; the sheet shows the due moment in the spreadsheet's time zone (date only when there is no time). |
| 3 | `Code.gs:587` | Report date used `toLocaleDateString()` on the server (script locale and zone). | `Utilities.formatDate` in the spreadsheet's time zone. |
| 4 | `appsscript.json` | `timeZone` `Africa/Lagos`; `classroom.coursework.students` (read and write) although GradeSync only reads. | `Etc/UTC`; `classroom.coursework.students.readonly`. |
| 5 | `Code.gs:254-263`, callers `Code.gs:274`, `340`, `417` | `prepareSheet_` cleared any sheet named `<Course> - Roster/Assignments/Grades`: two courses with the same name overwrote each other, and a teacher's own sheet with that name was wiped without warning. | Only sheets GradeSync created (remembered by sheet id in `COURSE_<id>`) are rewritten; otherwise a new sheet with a free name (` (2)`). |
| 6 | `Code.gs:277-282`, `342`, `419` | Student names and assignment titles starting with `=`, `+`, `-` or `@` were written as live formulas (formula injection from Classroom data). | Neutralised with a leading apostrophe. |
| 7 | `Code.gs:726-` and `sidebar.html:627` | "Send Reminders" mailed every student with missing work immediately, one click, no preview; the menu item too (`Code.gs:799`). | The menu asks (YES/NO) with the number of emails; the sidebar shows a confirmation box and the server refuses if the number changed since review. |
| 8 | `sidebar.html:712-728` | "Email Report to Student" sent immediately. | Inline confirmation naming the address. |
| 9 | `Code.gs:810-824` vs `settings.html:296-330` | The default templates differed (the dialog showed a paragraph the e-mails did not contain until the teacher pressed Save). | One default on the server; the dialog loads it. |
| 10 | `Code.gs:245` | A submission with a grade but state `NEW`/`CREATED` counted as missing. | Graded submissions are not missing. |
| 11 | `Code.gs:198` | Coursework beyond 60 items was dropped silently (reports, grades and missing-work lists incomplete). | Still capped (the owner's limit) but the sync results, the report and the sidebar say so. |
| 12 | `Code.gs:215-240`, called at `321`, `388`, `549`, `689` | One Classroom request per assignment per call; the sidebar load alone made hundreds of requests for a big course and could hit the 6-minute limit. | One paged request per course with `courseWorkId: '-'` (and `userId` for a report); `syncCourse` reads a course once for all three sheets. |
| 13 | `Code.gs:449-490`, `sidebar.html:566-573` | Quick Sync ran every course with no time limit and, when called from the sidebar, showed its result in a pop-up the sidebar never read. | Time budget (4.5 min) with the unsynced courses listed; the sidebar shows the result. |
| 14 | `sidebar.html:536-562` | "Sync All" replaced its buttons with "Syncing all..." and, if any step failed, never restored them; three nested callbacks. | One server call (`syncCourse`); buttons disabled while running and re-enabled after. |
| 15 | `sidebar.html:746-758` | Results vanished after 3 seconds; errors were `alert()` pop-ups (blocked or ignored in many Sheets setups); buttons could be clicked twice. | Inline status area (`role="status"`) that stays; busy state. |
| 16 | `settings.html:378` | `confirm()` for "Reset to Defaults". | Inline confirmation. |
| 17 | `Code.gs:44` | `setWidth(400)` on the sidebar (Sheets sidebars are always 300 px). | Removed; layout checked at 300 px. |
| 18 | `Code.gs:888` | Unused `include()`. | Removed. |
| 19 | `Code.gs:` `saveGradeSyncSettings` | A template longer than about 9 KB made `setProperty` fail with a raw error. | Length checked with a readable message. |
| 20 | `Code.gs:287-291` | `COURSE_<id>` kept a `lastSync` that nothing displayed. | It is now written only after a successful write and shown as "Last synced" in the sidebar. |

## Features of the owner's version kept

Menu (Open, Quick Sync, Send Reminders, Settings, Help), the sidebar sections (connection status, courses with
four actions, missing assignments, progress reports, statistics), the 60-assignment cap, the `COURSE_<id>`
document property, the template variables, the settings validation (teacher and school name required),
`MailApp` with a daily-quota check, `userinfo.email` for `{{TEACHER_EMAIL}}`. Nothing of the owner's was removed.

## Checkers

Owner's checkers (`tools/*.js` from `/home/user/gsheet/tools`, run on the final `src/`): wiring, smoke, ux,
xss, honesty, callgraph, scopes, apisig, run, idtest, crud, formula, injection, undo, finance, logic, tz,
locale, silent, stub, dead, blast: all clean. Notes:

- Their `run.js` mock has no advanced services, so any zero-argument `list`/`get`/`fetch` helper that calls
  `Classroom` fails there with `Classroom is not defined`, which is why the course reader is named
  `readTeacherCourses_` (the getters that call it catch the error themselves). Real Apps Script defines
  `Classroom` from the manifest.
- Their `scopes.js` accepts any `classroom.*` scope; the narrowest set for the calls made (read-only
  courses, rosters, coursework.students.readonly, profile.emails) was chosen from the Classroom API reference.
- `finance.js`/`logic.js` do not exercise GradeSync (no grading scale is configured); the grade average is
  covered by unit tests 6 and 7.

## Known limitations

- The gas-mock does not know Classroom (its advanced services are permissive recorders), so the unit tests use
  a fake that follows the documented v1 response shapes. Nothing has been run against the real Classroom API
  from here; see the manual checklist.
- The mock ignores `setNumberFormat('@')`, so text columns use the leading-apostrophe method (which Sheets
  hides) rather than a plain-text format.
- Sync is read-only; grades are never written back to Classroom, parents are not emailed, rubrics are not imported.
- At most 60 assignments per course are read (most recently updated first). A student appears once per course
  in the progress-report list. Due dates without a time are treated as the end of that UTC day for "missing".
- Anyone who can edit the spreadsheet can use the add-on's menu and read the synced data and the saved templates.
  Mail goes out from the account of whoever clicks the confirmation.

## Manual checklist in real Google Sheets (use a Classroom test course with a student you control)

1. Install the test deployment; **Extensions › GradeSync** shows Open GradeSync, Quick Sync Classes, Send Missing
   Work Reminders, Settings, Help. Authorize; the consent screen lists Classroom (read-only), Sheets (this
   spreadsheet only), mail sending and the email address.
2. Open GradeSync: your courses appear (not courses where you are a student); a Cloud project without the
   Classroom API gives the "not enabled" message instead of fake data.
3. Import Roster: the user IDs show in full (no `E+20`), names and emails match Classroom.
4. Sync Assignments: due dates match Classroom in the spreadsheet's time zone (File › Settings), counts match
   the Classroom "Turned in / Assigned" numbers. An assignment due at a time that crosses midnight in UTC shows
   the right local day.
5. Sync Grades: grade a submission in Classroom, sync again: only that cell changes; ungraded cells are blank.
6. Create a second sheet named like a synced one before syncing, and two courses with the same name: both
   survive; GradeSync's new sheets end in ` (2)`.
7. Name a student `=1+1` (or an assignment `+cmd`) in a test course: the sheet shows the text.
8. Missing Assignments lists an overdue, not-turned-in submission; turn it in and refresh: it disappears.
9. Send Reminders: the box states the number of emails; Cancel sends nothing; confirm: the test student gets one
   email with your template; the result says "Sent 1". The same from the menu with the YES/NO dialog.
10. Progress report for a student, then Email Report: the confirmation names the address; the email arrives.
11. Settings: save names and templates, reopen: they are back; Reset to Defaults asks first.
12. In a course with more than 60 assignments the results mention the limit.
13. Open the sidebar in a spreadsheet you can only view and try a sync: it should report an error (the sheets
    cannot be written) rather than claim success.
14. `LIVE_TEST_FINDINGS.md` has no GradeSync entry; its portfolio-wide lessons (formulas preserved, menu items
    that do nothing say nothing, writes stay in their sheets, formula injection) are items 6 to 7 above and
    the `silent`, `injection`, `formula` and `blast` checkers.
