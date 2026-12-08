// Unit tests for GradeSync, run against the gas-mock Apps Script runtime. The mock gives enabled
// advanced services as permissive recorders, so every test installs a fake Classroom service
// (courses, rosters, coursework, submissions, with paging like the real API) and checks what
// GradeSync asks for and what it writes. Spreadsheet time zone: America/New_York.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const TZ = 'America/New_York';
const LONG_ID = '104738291047382910473';
const PAST = { year: 2020, month: 3, day: 9 };
const FUTURE = { year: 2999, month: 1, day: 5 };

/** A fake Classroom v1 advanced service backed by plain data, with paging (pageSize 2). */
function fakeClassroom(data = {}) {
  const calls = [];
  const fail = data.failWith;
  const page = (items, options, key) => {
    const start = Number(options?.pageToken || 0);
    const size = 2;
    const rest = start + size < items.length;
    return { [key]: items.slice(start, start + size), nextPageToken: rest ? String(start + size) : undefined };
  };
  const guard = () => {
    if (fail) throw new Error(fail);
  };
  const service = {
    Courses: {
      list: options => {
        calls.push({ api: 'courses.list', ...options });
        guard();
        return page(data.courses ?? [], options, 'courses');
      },
      get: id => {
        calls.push({ api: 'courses.get', id });
        guard();
        const course = (data.courses ?? []).find(c => c.id === id);
        if (!course) throw new Error('Requested entity was not found. (404)');
        return course;
      },
      Students: {
        list: (courseId, options) => {
          calls.push({ api: 'students.list', courseId, ...options });
          guard();
          if (data.failCourse === courseId) throw new Error('Permission denied (403)');
          return page(data.students?.[courseId] ?? [], options, 'students');
        },
      },
      CourseWork: {
        list: (courseId, options) => {
          calls.push({ api: 'courseWork.list', courseId, ...options });
          guard();
          return page(data.courseWork?.[courseId] ?? [], options, 'courseWork');
        },
        StudentSubmissions: {
          list: (courseId, courseWorkId, options) => {
            calls.push({ api: 'submissions.list', courseId, courseWorkId, ...options });
            guard();
            assert.equal(courseWorkId, '-', 'submissions are listed for the whole course with the "-" wildcard');
            const all = (data.submissions?.[courseId] ?? []).filter(s => !options?.userId || s.userId === options.userId);
            return page(all, options, 'studentSubmissions');
          },
        },
      },
    },
  };
  return { service, calls, count: api => calls.filter(c => c.api === api).length };
}

const student = (userId, fullName, emailAddress) => ({ userId, profile: { name: { fullName }, ...(emailAddress ? { emailAddress } : {}) } });
const work = (id, title, extra = {}) => ({ id, title, maxPoints: 10, workType: 'ASSIGNMENT', ...extra });
const sub = (courseWorkId, userId, extra = {}) => ({ courseWorkId, userId, state: 'NEW', ...extra });

const MATH = { id: 'c1', name: 'Math 7', section: 'Period 2', enrollmentCode: 'abc123' };
const ART = { id: 'c2', name: 'Art', section: '', enrollmentCode: 'zzz999' };

function mathData(extra = {}) {
  return {
    courses: [MATH, ART],
    students: {
      c1: [student(LONG_ID, 'Ada Lovelace', 'ada@school.test'), student('u2', 'Bo Chen', ''), student('u3', 'Cy Young', 'cy@school.test')],
      c2: [student('u9', 'Di Vinci', 'di@school.test')],
    },
    courseWork: {
      c1: [
        work('w1', 'Quiz 1', { dueDate: PAST, dueTime: { hours: 15, minutes: 30 } }),
        work('w2', 'Essay', { dueDate: PAST, maxPoints: 20 }),
        work('w3', 'Project', { dueDate: FUTURE }),
        work('w4', 'Reading log', { maxPoints: undefined }),
      ],
      c2: [work('a1', 'Sketch', { dueDate: PAST })],
    },
    submissions: {
      c1: [
        sub('w1', LONG_ID, { state: 'RETURNED', assignedGrade: 9 }),
        sub('w1', 'u2', { state: 'NEW' }),
        sub('w1', 'u3', { state: 'TURNED_IN', late: true }),
        sub('w2', LONG_ID, { state: 'RETURNED', assignedGrade: 15, late: true }),
        sub('w2', 'u2', { state: 'RECLAIMED_BY_STUDENT' }),
        sub('w2', 'u3', { state: 'CREATED' }),
        sub('w3', LONG_ID, { state: 'NEW' }),
        sub('w3', 'u2', { state: 'NEW' }),
        sub('w4', LONG_ID, { state: 'RETURNED', assignedGrade: 3 }),
      ],
      c2: [sub('a1', 'u9', { state: 'CREATED' })],
    },
    ...extra,
  };
}

function setUp(data = mathData(), { uiResponses, mailQuota, spreadsheet } = {}) {
  const rt = createAddonRuntime(SRC, {
    timeZone: TZ,
    uiResponses,
    mailQuota,
    spreadsheet: spreadsheet ?? { name: 'Gradebook', sheets: { Notes: [['My notes'], ['keep me']] } },
  });
  assert.equal(rt.loadError, null);
  const classroom = fakeClassroom(data);
  rt.context.Classroom = classroom.service;
  return { rt, classroom };
}

const client = (rt, fn, ...args) => rt.callFromClient(fn, ...args);
/** Arrays and objects made inside the mock's script context have another realm's prototypes. */
const plain = value => JSON.parse(JSON.stringify(value));

// ---------------------------------------------------------------------------

test('the menu is built with createAddonMenu in AuthMode.NONE and the manifest asks for read-only Classroom scopes', () => {
  const rt = createAddonRuntime(SRC);
  rt.open('NONE');
  assert.deepEqual(rt.menuItems().map(i => i.caption), ['Open GradeSync', 'Quick Sync Classes', 'Send Missing Work Reminders', 'Settings', 'Help']);
  assert.ok(rt.state.menus.some(m => m.isAddon));
  const manifest = JSON.parse(fs.readFileSync(new URL('../src/appsscript.json', import.meta.url), 'utf8'));
  assert.equal(manifest.timeZone, 'Etc/UTC');
  assert.deepEqual(manifest.dependencies.enabledAdvancedServices, [{ userSymbol: 'Classroom', serviceId: 'classroom', version: 'v1' }]);
  assert.deepEqual(manifest.oauthScopes.filter(s => s.includes('classroom')).sort(), [
    'https://www.googleapis.com/auth/classroom.courses.readonly',
    'https://www.googleapis.com/auth/classroom.coursework.students.readonly',
    'https://www.googleapis.com/auth/classroom.profile.emails',
    'https://www.googleapis.com/auth/classroom.rosters.readonly',
  ]);
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.send_mail'));
  assert.ok(!manifest.oauthScopes.some(s => /gmail|drive|\.students$/.test(s)), 'no Gmail, Drive or read-write coursework scope');
  const code = fs.readFileSync(new URL('../src/Code.gs', import.meta.url), 'utf8');
  assert.ok(!/Africa\/|America\/|Europe\/|Asia\//.test(code), 'no hard-coded time zone');
});

test('the course list comes from the real Classroom service: active courses of this teacher, all pages', () => {
  const { rt, classroom } = setUp(mathData({ courses: [MATH, ART, { id: 'c3', name: 'Music' }] }));
  const result = client(rt, 'getClassroomCourses');
  assert.equal(result.success, true);
  assert.deepEqual(result.courses.map(c => [c.id, c.name, c.section, c.enrollmentCode, c.lastSync]), [
    ['c1', 'Math 7', 'Period 2', 'abc123', ''],
    ['c2', 'Art', '', 'zzz999', ''],
    ['c3', 'Music', '', '', ''],
  ]);
  const calls = classroom.calls.filter(c => c.api === 'courses.list');
  assert.equal(calls.length, 2, 'both pages were read');
  assert.deepEqual(plain(calls[0].courseStates), ['ACTIVE']);
  assert.equal(calls[0].teacherId, 'me');
  assert.match(result.message, /Found 3 active courses/);
});

test('a teacher without courses is told so; API failures become readable messages and nothing is written', () => {
  const empty = setUp({ courses: [] });
  const none = client(empty.rt, 'getClassroomCourses');
  assert.equal(none.success, true);
  assert.deepEqual(none.courses, []);
  assert.match(none.message, /No active Google Classroom courses/);

  for (const [failWith, expected] of [
    ['Classroom API has not been used in project 123 before or it is disabled.', /Classroom API is not enabled/],
    ['Permission denied (403)', /denied access with this account/],
    ['Quota exceeded (429)', /rate limit/],
    ['Requested entity was not found. (404)', /could not find that course/],
    ['Backend Error', /GradeSync could not finish: Backend Error/],
  ]) {
    const { rt } = setUp(mathData({ failWith }));
    const result = client(rt, 'getClassroomCourses');
    assert.equal(result.success, false);
    assert.match(result.error, expected);
    const sync = client(rt, 'syncGrades', 'c1', 'Math 7');
    assert.equal(sync.success, false);
    assert.match(sync.error, expected);
    assert.deepEqual(rt.sheetNames(), ['Notes'], 'a failed sync writes nothing');
  }
});

test('importClassRoster writes the real roster; long Classroom IDs stay exact text', () => {
  const { rt } = setUp();
  const result = client(rt, 'importClassRoster', 'c1', 'Math 7');
  assert.equal(result.success, true);
  assert.equal(result.sheetName, 'Math 7 - Roster');
  assert.match(result.message, /Imported 3 students .*\(1 without an email address\)/);
  assert.deepEqual(rt.values('Math 7 - Roster'), [
    ['Classroom User ID', 'Student Name', 'Email'],
    [LONG_ID, 'Ada Lovelace', 'ada@school.test'],
    ['u2', 'Bo Chen', ''],
    ['u3', 'Cy Young', 'cy@school.test'],
  ]);
  assert.equal(typeof rt.values('Math 7 - Roster')[1][0], 'string', 'a 21-digit ID is text, not a rounded number');
});

test('syncAssignments: due dates are UTC moments shown in the spreadsheet time zone, counts come from submissions', () => {
  const { rt } = setUp();
  const result = client(rt, 'syncAssignments', 'c1', 'Math 7');
  assert.equal(result.success, true);
  assert.equal(result.assignmentCount, 4);
  assert.deepEqual(rt.values('Math 7 - Assignments'), [
    ['Assignment ID', 'Title', 'Due Date', 'Max Points', 'Type', 'Turned In', 'Graded'],
    ['w1', 'Quiz 1', '2020-03-09 11:30', 10, 'ASSIGNMENT', '2 of 3', '1 of 3'],
    ['w2', 'Essay', '2020-03-09', 20, 'ASSIGNMENT', '1 of 3', '1 of 3'],
    ['w3', 'Project', '2999-01-05', 10, 'ASSIGNMENT', '0 of 3', '0 of 3'],
    ['w4', 'Reading log', '', '', 'ASSIGNMENT', '1 of 3', '1 of 3'],
  ]);
});

test('syncGrades writes only grades teachers assigned; blanks stay blank; average is points earned over points possible', () => {
  const { rt } = setUp();
  const result = client(rt, 'syncGrades', 'c1', 'Math 7');
  assert.equal(result.success, true);
  assert.match(result.message, /Blank cells mean no grade has been assigned/);
  assert.deepEqual(rt.values('Math 7 - Grades'), [
    ['Student Name', 'Quiz 1', 'Essay', 'Project', 'Reading log', 'Average %'],
    ['Ada Lovelace', 9, 15, '', 3, 80],
    ['Bo Chen', '', '', '', '', ''],
    ['Cy Young', '', '', '', '', ''],
  ]);
});

test('an average ignores assignments without points; a course with nothing yet gives friendly empty results', () => {
  const data = mathData({
    courses: [MATH],
    students: { c1: [student('u1', 'Ada', 'a@x.test')] },
    courseWork: { c1: [work('w1', 'Ungraded points', { maxPoints: undefined }), work('w2', 'Zero points', { maxPoints: 0 })] },
    submissions: { c1: [sub('w1', 'u1', { assignedGrade: 5 }), sub('w2', 'u1', { assignedGrade: 4 })] },
  });
  const { rt } = setUp(data);
  client(rt, 'syncGrades', 'c1', 'Math 7');
  assert.equal(rt.values('Math 7 - Grades')[1][3], '', 'no points possible: blank, not 0 or NaN');

  const bare = setUp({ courses: [MATH], students: {}, courseWork: {}, submissions: {} });
  for (const fn of ['importClassRoster', 'syncAssignments', 'syncGrades', 'syncCourse']) {
    const result = client(bare.rt, fn, 'c1', 'Math 7');
    assert.equal(result.success, true, fn);
  }
  assert.equal(client(bare.rt, 'syncGrades', 'c1', 'Math 7').studentCount, 0);
  assert.match(client(bare.rt, 'syncAssignments', 'c1', 'Math 7').message, /No published assignments/);
  assert.deepEqual(rt.sheetNames().sort(), ['Math 7 - Grades', 'Notes']);
});

test('names and titles that look like formulas are written as text', () => {
  const data = mathData({
    courses: [MATH],
    students: { c1: [student('u1', '=HYPERLINK("https://evil.test","Click")', '')] },
    courseWork: { c1: [work('w1', '+cmd|calc!A0', { dueDate: PAST })] },
    submissions: { c1: [sub('w1', 'u1', { assignedGrade: 5 })] },
  });
  const { rt } = setUp(data);
  client(rt, 'importClassRoster', 'c1', 'Math 7');
  client(rt, 'syncGrades', 'c1', 'Math 7');
  client(rt, 'syncAssignments', 'c1', 'Math 7');
  assert.deepEqual(rt.formulas('Math 7 - Roster'), []);
  assert.deepEqual(rt.formulas('Math 7 - Grades'), []);
  assert.deepEqual(rt.formulas('Math 7 - Assignments'), []);
  assert.match(String(rt.values('Math 7 - Roster')[1][1]), /HYPERLINK/);
  assert.match(String(rt.values('Math 7 - Grades')[0][1]), /cmd/);
});

test('re-syncing rewrites GradeSync\'s own sheet; other sheets, even with the wanted name, are never cleared', () => {
  const { rt, classroom } = setUp(mathData(), {
    spreadsheet: { name: 'Gradebook', sheets: { Notes: [['n']], 'Math 7 - Roster': [['my own roster notes'], ['do not delete']] } },
  });
  const first = client(rt, 'importClassRoster', 'c1', 'Math 7');
  assert.equal(first.sheetName, 'Math 7 - Roster (2)', 'the user\'s sheet of that name is left alone');
  assert.deepEqual(rt.values('Math 7 - Roster'), [['my own roster notes'], ['do not delete']]);

  classroom.service.Courses.Students.list = () => ({ students: [student('u1', 'Only One', 'o@x.test')] });
  const second = client(rt, 'importClassRoster', 'c1', 'Math 7');
  assert.equal(second.sheetName, 'Math 7 - Roster (2)', 'the same sheet is reused');
  assert.equal(rt.values('Math 7 - Roster (2)').length, 2);
  assert.deepEqual(rt.sheetNames().sort(), ['Math 7 - Roster', 'Math 7 - Roster (2)', 'Notes']);

  rt.eval(`SpreadsheetApp.getActive().getSheetByName('Math 7 - Roster (2)').setName('Renamed by teacher')`);
  const third = client(rt, 'importClassRoster', 'c1', 'Math 7');
  assert.equal(third.sheetName, 'Renamed by teacher', 'a renamed sheet is still found by its id');
  assert.deepEqual(rt.sheetNames().sort(), ['Math 7 - Roster', 'Notes', 'Renamed by teacher']);
});

test('two courses with the same name each get their own sheets', () => {
  const data = mathData({ courses: [MATH, { id: 'c9', name: 'Math 7', section: 'Period 5' }], students: { c1: [student('a', 'Ann', '')], c9: [student('b', 'Ben', '')] } });
  const { rt } = setUp(data);
  client(rt, 'importClassRoster', 'c1', 'Math 7');
  client(rt, 'importClassRoster', 'c9', 'Math 7');
  assert.deepEqual(rt.values('Math 7 - Roster')[1], ['a', 'Ann', '']);
  assert.deepEqual(rt.values('Math 7 - Roster (2)')[1], ['b', 'Ben', '']);
});

test('syncCourse reads each Classroom list once for the whole course (submissions with the "-" wildcard) and writes three sheets', () => {
  const { rt, classroom } = setUp();
  const result = client(rt, 'syncCourse', 'c1', 'Math 7');
  assert.equal(result.success, true);
  assert.match(result.message, /Synced "Math 7": 3 students, 4 assignments/);
  assert.deepEqual(rt.sheetNames().sort(), ['Math 7 - Assignments', 'Math 7 - Grades', 'Math 7 - Roster', 'Notes']);
  assert.equal(classroom.calls.filter(c => c.api === 'courseWork.list').length, 2, 'coursework: 4 items = 2 pages, read once');
  assert.equal(classroom.calls.filter(c => c.api === 'submissions.list').length, 5, '9 submissions = 5 pages, read once');
  assert.ok(classroom.calls.filter(c => c.api === 'courseWork.list').every(c => plain(c.courseWorkStates).includes('PUBLISHED')));
});

test('the course list shows when each course was last synced, in the spreadsheet time zone', () => {
  const { rt } = setUp();
  assert.equal(client(rt, 'getClassroomCourses').courses[0].lastSync, '');
  client(rt, 'syncCourse', 'c1', 'Math 7');
  const stamp = client(rt, 'getClassroomCourses').courses[0].lastSync;
  assert.match(stamp, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  const expected = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short' }).format(new Date());
  assert.ok(stamp.startsWith(expected), `${stamp} should be today in ${TZ}`);
  assert.equal(client(rt, 'getClassroomCourses').courses[1].lastSync, '');
});

test('courses with more coursework than the cap say that older items were left out', () => {
  const many = Array.from({ length: 65 }, (_, i) => work(`w${i}`, `Task ${i}`));
  const { rt } = setUp(mathData({ courseWork: { c1: many }, submissions: { c1: [] } }));
  const result = client(rt, 'syncAssignments', 'c1', 'Math 7');
  assert.equal(result.assignmentCount, 60);
  assert.match(result.message, /Only the 60 most recently updated assignments were read/);
  assert.equal(rt.values('Math 7 - Assignments').length, 61);
});

test('syncAllCourses syncs every course and reports a failing course instead of hiding it', () => {
  const { rt } = setUp(mathData({ failCourse: 'c2' }));
  const result = client(rt, 'syncAllCourses');
  assert.equal(result.success, false);
  assert.equal(result.synced, 1);
  assert.equal(result.total, 2);
  assert.match(result.message, /Synced 1 of 2 classes/);
  assert.match(result.message, /✓ Math 7: synced/);
  assert.match(result.message, /✗ Art: Google Classroom denied access/);

  const ok = setUp();
  const all = client(ok.rt, 'syncAllCourses');
  assert.equal(all.success, true);
  assert.match(all.message, /Synced 2 of 2 classes/);
  ok.rt.call('quickSyncClasses');
  assert.match(ok.rt.state.alerts.at(-1).prompt, /Synced 2 of 2 classes/);
});

test('syncAllCourses stops starting new courses when the time budget is used up and says which were left', () => {
  const { rt } = setUp();
  rt.eval('(() => { const real = Date.now; let n = 0; Date.now = () => real() + (n++ >= 2 ? 6 * 60 * 1000 : 0); })()');
  const result = client(rt, 'syncAllCourses');
  assert.equal(result.synced, 1);
  assert.equal(result.notStarted, 1);
  assert.match(result.message, /Art: not started \(time limit reached, run Quick Sync again\)/);
});

test('missing work: overdue and not handed in, returned or graded; no due date is never missing', () => {
  const { rt } = setUp();
  const result = client(rt, 'getMissingAssignments');
  assert.equal(result.success, true);
  const byName = Object.fromEntries(result.missingAssignments.map(m => [`${m.course}/${m.student}`, m]));
  assert.deepEqual(Object.keys(byName).sort(), ['Art/Di Vinci', 'Math 7/Bo Chen', 'Math 7/Cy Young']);
  assert.deepEqual(byName['Math 7/Bo Chen'].assignments, ['Quiz 1', 'Essay'], 'future Project and undated Reading log are not missing');
  assert.deepEqual(byName['Math 7/Cy Young'].assignments, ['Essay'], 'turned-in Quiz 1 (late) is not missing');
  assert.equal(byName['Math 7/Bo Chen'].email, '');
  assert.deepEqual(result.truncatedCourses, []);
});

test('a graded submission that was never "returned" is not reported missing', () => {
  const data = mathData({ courses: [MATH], submissions: { c1: [sub('w1', 'u2', { state: 'NEW', assignedGrade: 4 })] } });
  const { rt } = setUp(data);
  assert.deepEqual(client(rt, 'getMissingAssignments').missingAssignments, []);
});

test('reminders go only to students with an email address, after the teacher confirmed the number', () => {
  const { rt } = setUp(mathData(), { uiResponses: { alert: 'YES' } });
  rt.call('sendMissingWorkRemindersFromMenu');
  assert.deepEqual(rt.state.emails.map(e => e.to).sort(), ['cy@school.test', 'di@school.test']);
  assert.ok(rt.state.emails.every(e => e.subject === 'Missing Assignment Reminder'));
  const cy = rt.state.emails.find(e => e.to === 'cy@school.test');
  assert.match(cy.body, /Dear Cy Young,/);
  assert.match(cy.body, /missing assignments in Math 7/);
  assert.match(cy.body, /• Essay/);
  assert.ok(!/\{\{/.test(cy.body), 'every placeholder is filled');
  const confirm = rt.state.alerts.find(a => a.title === 'Send missing work reminders?');
  assert.match(confirm.prompt, /send 2 emails .*1 student has no email address/);
  const outcome = rt.state.alerts.at(-1).prompt;
  assert.match(outcome, /Sent 2 reminders/);
  assert.match(outcome, /Bo Chen \(no email address in Classroom\)/);
});

test('answering No in the menu sends nothing', () => {
  const { rt } = setUp(mathData(), { uiResponses: { alert: 'NO' } });
  rt.call('sendMissingWorkRemindersFromMenu');
  assert.deepEqual(rt.state.emails, []);
  assert.match(rt.state.alerts.at(-1).prompt, /Cancelled. No reminders were sent/);
});

test('the sidebar sends reminders only when the confirmed number still matches; the count reported is the number actually sent', () => {
  const { rt } = setUp();
  const stale = client(rt, 'sendMissingWorkReminders', 5);
  assert.equal(stale.success, false);
  assert.match(stale.error, /The list changed since you reviewed it/);
  assert.deepEqual(rt.state.emails, []);

  const sent = client(rt, 'sendMissingWorkReminders', 2);
  assert.equal(sent.success, true);
  assert.equal(sent.emailsSent, 2);
  assert.equal(rt.state.emails.length, 2);
  assert.match(sent.message, /Sent 2 reminders\./);
});

test('reminders stop at the daily mail quota and say who was skipped', () => {
  const { rt } = setUp(mathData(), { mailQuota: 1 });
  const result = client(rt, 'sendMissingWorkReminders', 2);
  assert.equal(result.emailsSent, 1);
  assert.equal(rt.state.emails.length, 1);
  assert.match(result.message, /daily mail quota reached/);
});

test('with nothing missing no mail is sent and the teacher is told', () => {
  const { rt } = setUp(mathData({ submissions: { c1: [], c2: [] } }), { uiResponses: { alert: 'YES' } });
  assert.match(client(rt, 'sendMissingWorkReminders').message, /No missing work found, so no reminders were sent/);
  rt.call('sendMissingWorkRemindersFromMenu');
  assert.deepEqual(rt.state.emails, []);
});

test('a progress report is built from one student\'s submissions: grade, graded work, missing work, date in the spreadsheet time zone', () => {
  const { rt, classroom } = setUp();
  const result = client(rt, 'generateProgressReport', 'c1', LONG_ID);
  assert.equal(result.success, true);
  const report = result.reportData;
  assert.equal(report.studentName, 'Ada Lovelace');
  assert.equal(report.studentEmail, 'ada@school.test');
  assert.equal(report.courseName, 'Math 7');
  assert.equal(report.currentGrade, '80%', '(9 + 15 + 3 graded; only assignments with points count: 24 of 30)');
  assert.deepEqual(report.assignments.map(a => [a.name, a.grade, a.outOf, a.late]), [['Quiz 1', 9, 10, false], ['Essay', 15, 20, true], ['Reading log', 3, null, false]]);
  assert.deepEqual(report.missingAssignments, []);
  assert.equal(report.generatedDate, new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short' }).format(new Date()));
  assert.equal(classroom.calls.find(c => c.api === 'submissions.list').userId, LONG_ID, 'only this student\'s submissions are requested');

  const bo = client(rt, 'generateProgressReport', 'c1', 'u2').reportData;
  assert.equal(bo.currentGrade, 'No graded work yet');
  assert.deepEqual(bo.missingAssignments, ['Quiz 1', 'Essay']);

  assert.match(client(rt, 'generateProgressReport', 'c1', 'gone').error, /no longer enrolled/);
  assert.match(client(rt, 'generateProgressReport', '', '').error, /Select a student/);
});

test('emailing a report uses the teacher\'s template and settings; a student without an address gets nothing', () => {
  const { rt } = setUp();
  client(rt, 'saveGradeSyncSettings', {
    teacherName: 'Ms. Okafor', schoolName: 'Hillside', emailTemplate: '', reportTemplate: 'Report for {{STUDENT_NAME}} ({{COURSE_NAME}}), {{CURRENT_GRADE}}\n{{ASSIGNMENT_DETAILS}}\nMissing: {{MISSING_ASSIGNMENTS}}\nFrom {{TEACHER_NAME}} at {{SCHOOL_NAME}}',
  });
  const result = client(rt, 'emailProgressReport', 'c1', LONG_ID);
  assert.equal(result.success, true);
  assert.equal(rt.state.emails.length, 1);
  assert.equal(rt.state.emails[0].to, 'ada@school.test');
  assert.equal(rt.state.emails[0].subject, 'Progress Report - Math 7');
  assert.match(rt.state.emails[0].body, /Report for Ada Lovelace \(Math 7\), 80%\n• Quiz 1: 9\/10\n• Essay: 15\/20 \(late\)\n• Reading log: 3\nMissing: None\.\nFrom Ms\. Okafor at Hillside/);

  const noMail = client(rt, 'emailProgressReport', 'c1', 'u2');
  assert.equal(noMail.success, false);
  assert.match(noMail.error, /Bo Chen has no email address in Google Classroom, so no report was sent/);
  assert.equal(rt.state.emails.length, 1);
});

test('settings: saved per spreadsheet, the dialog and the e-mails share one default text, and oversized templates are refused', () => {
  const { rt } = setUp(mathData(), { uiResponses: { alert: 'YES' } });
  const initial = client(rt, 'getGradeSyncSettings');
  assert.equal(initial.emailTemplate, '');
  assert.match(initial.defaultEmailTemplate, /may affect your overall grade/);
  assert.match(initial.defaultReportTemplate, /PROGRESS REPORT/);

  rt.call('sendMissingWorkRemindersFromMenu');
  assert.ok(rt.state.emails.every(e => e.body.includes('may affect your overall grade')));

  const saved = client(rt, 'saveGradeSyncSettings', { teacherName: 'T', schoolName: 'S', emailTemplate: 'Hi {{STUDENT_NAME}}', reportTemplate: 'R' });
  assert.equal(saved.success, true);
  assert.deepEqual(
    (({ teacherName, schoolName, emailTemplate, reportTemplate }) => ({ teacherName, schoolName, emailTemplate, reportTemplate }))(client(rt, 'getGradeSyncSettings')),
    { teacherName: 'T', schoolName: 'S', emailTemplate: 'Hi {{STUDENT_NAME}}', reportTemplate: 'R' });

  const tooLong = client(rt, 'saveGradeSyncSettings', { emailTemplate: 'x'.repeat(9000) });
  assert.equal(tooLong.success, false);
  assert.match(tooLong.error, /template is too long/);
  assert.equal(client(rt, 'getGradeSyncSettings').emailTemplate, 'Hi {{STUDENT_NAME}}');
});

test('everything the sidebar calls returns plain data (no Dates or Apps Script objects)', () => {
  const { rt } = setUp();
  for (const [fn, args] of [
    ['getClassroomCourses', []], ['getAllStudents', []], ['getMissingAssignments', []], ['getGradeSyncSettings', []],
    ['importClassRoster', ['c1', 'Math 7']], ['syncAssignments', ['c1', 'Math 7']], ['syncGrades', ['c1', 'Math 7']],
    ['syncCourse', ['c1', 'Math 7']], ['syncAllCourses', []], ['generateProgressReport', ['c1', 'u2']],
  ]) {
    const value = client(rt, fn, ...args);
    assert.notEqual(value, null, fn);
    assert.equal(value.success !== false, true, `${fn}: ${value?.error}`);
  }
  assert.deepEqual(rt.state.clientProblems, []);
  const students = client(rt, 'getAllStudents').students;
  assert.equal(students.length, 4);
  assert.deepEqual(students[0], { courseId: 'c1', courseName: 'Math 7', userId: LONG_ID, name: 'Ada Lovelace', email: 'ada@school.test' });
});

test('help and settings open; the settings dialog is filled from the server', () => {
  const { rt } = setUp();
  rt.call('showHelp');
  assert.match(rt.state.alerts.at(-1).prompt, /never changes grades/);
  rt.call('showSettings');
  assert.equal(rt.lastUi().type, 'modal');
  rt.call('openSidebar');
  assert.equal(rt.lastUi().type, 'sidebar');
});
