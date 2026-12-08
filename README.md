# GradeSync

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)

> **Rubric import/export is not implemented.** Everything else described below
> reads live data from Google Classroom through the Classroom Advanced Service
> using your own account. An earlier version of this add-on returned hardcoded
> courses, students and assignments, wrote `Math.random()` grades into teachers'
> spreadsheets, and reported "Successfully sent N missing work reminders" while
> the mail call was commented out. All of that has been replaced with real API
> calls and real sends.

## 1. Summary

GradeSync is a Google Sheets add-on for teachers that pulls Google Classroom
rosters, assignments and grades into a spreadsheet gradebook, reports on missing
work, and emails reminders and progress reports to students.

## 2. Core Features

*   **Classroom Sync** (real, via the `Classroom` Advanced Service)
    *   Lists the active courses where you are a teacher (`Classroom.Courses.list`
        with `teacherId: 'me'`, paginated). A teacher with no courses is told so.
    *   Imports a roster (`Classroom.Courses.Students.list`) into a
        `<Course> - Roster` sheet: Classroom user ID, name, email.
    *   Syncs assignments (`Classroom.Courses.CourseWork.list`) into a
        `<Course> - Assignments` sheet with real due dates, max points, work type,
        and turned-in / graded counts derived from student submissions.
    *   Syncs grades (`Classroom.Courses.CourseWork.StudentSubmissions.list`)
        into a `<Course> - Grades` matrix. **Only grades a teacher has actually
        assigned in Classroom are written.** Ungraded submissions leave the cell
        blank; they are never filled with a placeholder or estimate. The
        `Average %` column is `sum(assigned grades) / sum(max points)` over the
        assignments that have both, and is blank when there are none.
*   **Missing Work Reminders** (real `MailApp.sendEmail`)
    *   A submission counts as missing when its state is neither `TURNED_IN` nor
        `RETURNED` **and** the assignment's due date has passed. Assignments with
        no due date are never counted as missing.
    *   Reminders go to the student's Classroom email address using your email
        template. Students with no email on file, and students skipped because
        the daily mail quota ran out, are listed by name in the result — the
        reported "sent" count is the number of messages that actually went out,
        and any send failure is reported as a failure.
*   **Progress Reports** (real submission data)
    *   Per-student report: course, current percentage from graded work, every
        graded assignment with score and late flag, and the student's missing
        work. Emailable to the student with your report template.

## 3. Not implemented

*   **Rubric import/export.** There is no rubric code in this add-on and no
    menu item claiming it. It was in the original plan and never built.
*   **Writing grades back to Classroom.** GradeSync only reads.
*   **Emailing parents.** GradeSync has access to student email addresses via
    Classroom, not guardian addresses.

## 4. Technical Stack

*   **Backend:** Google Apps Script with the `Classroom` Advanced Service (v1)
    and `MailApp` for sending. No external HTTP calls, no API keys.
*   **Frontend:** Sidebar and settings dialog built with HTML Service.
*   **Data Storage:** All synced data lands in the user's Google Sheet.
    Teacher name, school name and the two message templates live in
    `PropertiesService`.

## 5. Setup

1.  Open the Apps Script editor and confirm the **Classroom** advanced service
    is enabled (it is declared in `appsscript.json` as `enabledAdvancedServices`).
2.  Authorise the add-on. If the Classroom API is not enabled on the underlying
    Cloud project, GradeSync says so explicitly instead of showing sample data.
3.  Fill in **Settings → Teacher Name / School Name** — they are substituted
    into the reminder and report templates.

## 6. OAuth Scopes

| Scope | Used for |
| --- | --- |
| `spreadsheets.currentonly` | Writing roster / assignment / grade sheets |
| `script.container.ui` | Menu, sidebar, settings dialog |
| `classroom.courses.readonly` | `Courses.list`, `Courses.get` |
| `classroom.rosters.readonly` | `Courses.Students.list` |
| `classroom.profile.emails` | Student email addresses (required to send reminders) |
| `classroom.coursework.students` | `CourseWork.list`, `StudentSubmissions.list` |
| `script.send_mail` | `MailApp.sendEmail` for reminders and progress reports |
| `userinfo.email` | The teacher's own address in the `{{TEACHER_EMAIL}}` template variable |

## 7. Quotas and Limits

*   **Classroom API:** grade and missing-work syncs make one
    `StudentSubmissions.list` call per assignment. Coursework is capped at 60
    items per course (`GS_MAX_COURSEWORK` in `Code.gs`) to stay inside the
    6-minute script execution limit; raise it only if your courses are small.
*   **Mail:** consumer accounts get 100 recipients/day, Workspace accounts 1,500.
    GradeSync checks `MailApp.getRemainingDailyQuota()` before each batch and
    names the students it could not reach rather than silently dropping them.
*   **Permissions:** the add-on reads student names, email addresses and grades.
    Treat the resulting sheets as student PII.

## 8. Market and Competition

*   **Target Audience:** Teachers who use Google Classroom.
*   **Key Competitors:** Doctopus and Autocrat, both older and less maintained.
*   **Competitive Advantage:** a focused Classroom-to-gradebook workflow with a
    modern sidebar, and no fabricated data anywhere in the pipeline.
