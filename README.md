# GradeSync

**Bring your Google Classroom rosters, assignments and grades into Google Sheets, and follow up on missing work.**

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy) · Repository: <https://github.com/Primus-Izzy/GradeSync> · Website: <https://primus-izzy.github.io/GradeSync/>

GradeSync is a Google Sheets editor add-on for teachers. It reads your Google Classroom courses with your
own account (the Classroom advanced service) and writes the roster, assignments and grades of each course
into sheets of your spreadsheet. It also lists missing work, emails reminders and emails progress reports
to students, after you confirm how many emails will go out. GradeSync only **reads** Classroom: it never
changes a grade, assignment or roster there. Nothing is generated or simulated: if Classroom cannot be
reached you get the reason and nothing is written.

## Features

- **Courses**: lists your active Google Classroom courses (those where you are a teacher), with section,
  enrollment code and when each course was last synced to this spreadsheet.
- **Roster**: *Import Roster* writes `<Course> - Roster` (Classroom user ID, name, email). The ID column is
  kept as exact text.
- **Assignments**: *Sync Assignments* writes `<Course> - Assignments` (ID, title, due date, max points, type,
  turned in and graded counts). Due dates come from Classroom in UTC and are shown in the spreadsheet's time
  zone (assignments with a date but no time show the date only).
- **Grades**: *Sync Grades* writes `<Course> - Grades`, one row per student and one column per assignment.
  Only grades you assigned in Classroom are written; an ungraded submission is a blank cell. *Average %* is
  points earned divided by points possible over the assignments that have both, blank when there are none.
- **Sync All / Quick Sync**: one button syncs a course (roster, assignments, grades from a single read of
  Classroom) or every course. A long Quick Sync stops starting new courses after about 4.5 minutes and lists
  the courses left for the next run.
- **Missing work**: a submission is missing when the due date has passed and the student has not turned it
  in, it has not been returned and it has no grade. Assignments without a due date are never missing.
- **Reminders**: emails each student with missing work (one per course) using your template. You see how many
  emails will be sent, and how many students have no email address in Classroom, and confirm first (a dialog
  from the menu, a confirmation box in the sidebar). The result reports the number actually sent, who was
  skipped (no address, daily mail quota) and any failures.
- **Progress reports**: per student, the course, current percentage from graded work, every graded
  assignment with score and late flag, and missing work. Email it to the student (you confirm the address
  first) with your report template.
- **Settings**: teacher name, school name and the two message templates (`{{STUDENT_NAME}}`, `{{COURSE_NAME}}`
  and so on). The dialog shows the same default text GradeSync uses when you have not saved your own.

How sheets are written: GradeSync remembers which sheet it made for which course and only rewrites those. If
a sheet with the wanted name already exists and is not one of GradeSync's, or two courses share a name, the
new sheet gets a ` (2)`, ` (3)` suffix; your own sheets are never cleared. You can rename GradeSync's sheets.
Each sync clears and rewrites its three sheets, so keep your own notes and formulas on other sheets (a sheet
can reference the synced ones). Classroom reads are limited to the 60 most recently updated assignments per
course; when a course has more, the result says so.

## Install

**Google Workspace Marketplace:** coming soon.

### Try it from source

**(a) Without tools**

1. Create a Google Sheets spreadsheet and open **Extensions › Apps Script**.
2. Rename the project to *GradeSync* (a bound script's menu is named after the project).
3. Copy [`src/Code.gs`](src/Code.gs) into `Code.gs`, and create two HTML files named `sidebar` and `settings`
   (**+ › HTML**) with the contents of [`src/sidebar.html`](src/sidebar.html) and
   [`src/settings.html`](src/settings.html).
4. Open **Project Settings**, tick **Show "appsscript.json" manifest file in editor**, and replace the
   contents of `appsscript.json` with [`src/appsscript.json`](src/appsscript.json). It enables the
   **Classroom** advanced service (version v1); the editor's **Services** list should show *Google Classroom
   API* with the identifier `Classroom`.
5. Save, reload the spreadsheet and open **Extensions › GradeSync**. Google asks you to authorize the script
   the first time you use it. If it says the Classroom API is not enabled, open the Apps Script project's
   Google Cloud project and enable the **Google Classroom API** there (needed for scripts that use their own
   Cloud project; a published add-on enables it in its own project).

**(b) With clasp**

```bash
npm install
npm run deploy -- login    # sign in to Google once per computer
npm run deploy -- setup    # creates the Apps Script project and .clasp.json
npm run deploy -- push     # uploads src/
```

Then, in the Apps Script editor (`npm run deploy -- open`), choose **Deploy › Test deployments › Install**
and open a spreadsheet to try the add-on. (Turn on the Apps Script API at
<https://script.google.com/home/usersettings> before the first `setup`.)

## Usage

1. Open **Extensions › GradeSync › Settings** and enter your name and school (they fill the templates), and
   edit the reminder and report templates if you like. Save.
2. Open **Extensions › GradeSync › Open GradeSync**. The sidebar lists your courses, students and missing
   work from Classroom.
3. For a course click **Import Roster**, **Sync Assignments**, **Sync Grades**, or **Sync All**. The result
   appears at the top of the sidebar and the sheets appear in the spreadsheet. **Quick Sync All** (or
   **Extensions › GradeSync › Quick Sync Classes**) syncs every course.
4. **Missing Assignments** lists who has overdue work. **Send Reminders** (or **Extensions › GradeSync ›
   Send Missing Work Reminders**) shows how many emails will be sent; confirm to send.
5. **Progress Reports**: pick a student, **Generate Progress Report**, then **Email Report to Student** and
   confirm the address.

## Permissions

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | Write the roster, assignment and grade sheets in the spreadsheet you use GradeSync in, and nothing else. |
| `https://www.googleapis.com/auth/script.container.ui` | Show the Extensions › GradeSync menu, the sidebar and the settings dialog. |
| `https://www.googleapis.com/auth/classroom.courses.readonly` | List your active courses and read a course's name for reports. |
| `https://www.googleapis.com/auth/classroom.rosters.readonly` | Read the students of your courses. |
| `https://www.googleapis.com/auth/classroom.profile.emails` | Read student email addresses, needed to send reminders and reports. |
| `https://www.googleapis.com/auth/classroom.coursework.students.readonly` | Read assignments and student submissions (state, grade, late) to sync grades and find missing work. Read-only: GradeSync never changes Classroom. |
| `https://www.googleapis.com/auth/script.send_mail` | Send reminder and report emails with `MailApp`, from your account (counts against your daily Apps Script mail quota). It cannot read your mail. |
| `https://www.googleapis.com/auth/userinfo.email` | Put your own email address into the report template (`{{TEACHER_EMAIL}}`). |

## Privacy

- Classroom data (names, email addresses, grades, submission states) is read with your own credentials and
  written only to the spreadsheet you use GradeSync in. Anyone who can open that spreadsheet can read it, so
  share it accordingly.
- Teacher name, school name, templates and the sheet bookkeeping (which sheet belongs to which course, last
  sync time) are stored in the spreadsheet's Apps Script document properties; everyone who can edit the
  spreadsheet can run the add-on and read them.
- Emails go to students only when you confirm, are sent from your Google account, and contain only what your
  templates say.
- GradeSync calls no external service besides Google's own Classroom API, and collects no analytics.

## Development

```bash
npm install
npm test          # static checks, runtime smoke tests and unit tests (node:test)
npm run test:ui   # the sidebar and settings dialog in headless Chromium (first run: npx playwright install chromium)
npm run check     # readable static-check report
```

Layout:

- `src/` – the add-on: `Code.gs` (server), `sidebar.html`, `settings.html`, `appsscript.json`.
- `test/` – unit tests (`gradesync.test.mjs`, with a fake Classroom service) plus the generic static and smoke tests.
- `test-ui/` – browser tests, including a step-by-step run of the main flows.
- `tools/` – the Apps Script mock runtime, static checker, browser harness and clasp helper.
- `specs/` – the original design notes (they describe a larger plan than what is implemented).

Not implemented: rubric import/export, writing grades back to Classroom, emailing parents or guardians.

See [TESTING.md](TESTING.md) for the test report and [CHANGELOG.md](CHANGELOG.md) for the changes.

## Contributing

Issues and pull requests are welcome on GitHub: <https://github.com/Primus-Izzy/GradeSync>. Please run
`npm test` and `npm run test:ui` before opening a pull request.

## License

MIT – see [LICENSE](LICENSE).
