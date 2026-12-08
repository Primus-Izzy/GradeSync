// Browser test of GradeSync's main flows, driven step by step (the generic ui.test.mjs clicks
// buttons at random): the sidebar lists real courses, students and missing work, syncs a course,
// asks for confirmation before any e-mail is sent, builds and e-mails a progress report, shows
// errors inline instead of pop-ups and escapes Classroom data; the settings dialog loads its
// defaults from the server. google.script.run is wired to the real server code running in
// tools/gas-mock, with a fake Classroom service behind it.
//
// Requires Playwright with Chromium: npx playwright install chromium
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';
import { loadPlaywright } from '../tools/ui-harness.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const pw = loadPlaywright();

function bridgeScript(serverFunctions) {
  return `(() => {
    const names = ${JSON.stringify(serverFunctions)};
    window.__pending = 0;
    const runner = (success, failure) => {
      const r = { withSuccessHandler: fn => runner(fn, failure), withFailureHandler: fn => runner(success, fn), withUserObject: () => r };
      for (const name of names) {
        r[name] = (...args) => {
          window.__pending++;
          window.__gasCall(name, JSON.stringify(args)).then(raw => {
            const res = JSON.parse(raw);
            setTimeout(() => {
              window.__pending--;
              if (res.ok) { if (success) success(res.value); }
              else if (failure) failure(new Error(res.error));
              else console.error('google.script.run.' + name + ' failed without a failure handler: ' + res.error);
            }, 0);
          });
        };
      }
      return r;
    };
    window.google = { script: { run: runner(null, null), host: { close: () => {}, setHeight() {}, setWidth() {} } } };
  })();`;
}

async function openUi(browser, rt, ui) {
  const page = await browser.newPage({ viewport: { width: 300, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(`${error.name}: ${error.message}`));
  page.on('console', message => message.type() === 'error' && !/Failed to load resource|net::ERR_/.test(message.text()) && errors.push(message.text()));
  page.on('dialog', dialog => {
    errors.push(`unexpected pop-up: ${dialog.message()}`);
    dialog.dismiss();
  });
  await page.route('**/*', route => (/^(data:|about:blank)/.test(route.request().url()) ? route.continue() : route.abort()));
  await page.exposeBinding('__gasCall', async (_source, name, json) => {
    try {
      const value = rt.callFromClient(name, ...JSON.parse(json));
      for (const problem of rt.state.clientProblems.splice(0)) errors.push(`unsendable return value from ${problem.fn}()`);
      return JSON.stringify({ ok: true, value: value === undefined ? null : value });
    } catch (error) {
      return JSON.stringify({ ok: false, error: String(error.message) });
    }
  });
  const html = ui.html.replace(/<head[^>]*>/i, head => `${head}<script>${bridgeScript(rt.functionNames().filter(n => !n.endsWith('_')))}</script>`);
  await page.setContent(html, { waitUntil: 'load' });
  await settle(page);
  return { page, errors };
}

async function settle(page) {
  await page.waitForTimeout(60);
  for (let i = 0; i < 100 && (await page.evaluate(() => window.__pending).catch(() => 0)); i++) await page.waitForTimeout(30);
  await page.waitForTimeout(60);
}


const page1 = (items, token, key) => {
  const start = Number(token || 0);
  return { [key]: items.slice(start, start + 2), nextPageToken: start + 2 < items.length ? String(start + 2) : undefined };
};

function classroom(data) {
  return {
    Courses: {
      list: o => (data.fail ? (() => { throw new Error(data.fail); })() : page1(data.courses, o.pageToken, 'courses')),
      get: id => data.courses.find(c => c.id === id),
      Students: { list: (c, o) => page1(data.students[c] ?? [], o.pageToken, 'students') },
      CourseWork: {
        list: (c, o) => page1(data.courseWork[c] ?? [], o.pageToken, 'courseWork'),
        StudentSubmissions: { list: (c, w, o) => page1((data.submissions[c] ?? []).filter(s => !o.userId || s.userId === o.userId), o.pageToken, 'studentSubmissions') },
      },
    },
  };
}

const person = (userId, fullName, emailAddress) => ({ userId, profile: { name: { fullName }, ...(emailAddress ? { emailAddress } : {}) } });
const DATA = () => ({
  courses: [{ id: 'c1', name: 'Math 7', section: 'Period 2', enrollmentCode: 'abc123' }],
  students: { c1: [person('u1', 'Ada Lovelace', 'ada@school.test'), person('u2', 'Bo Chen', 'bo@school.test'), person('u3', 'Cy <img src=x onerror="window.__xss=1">', '')] },
  courseWork: { c1: [{ id: 'w1', title: 'Quiz 1', maxPoints: 10, workType: 'ASSIGNMENT', dueDate: { year: 2020, month: 3, day: 9 } }] },
  submissions: { c1: [
    { courseWorkId: 'w1', userId: 'u1', state: 'RETURNED', assignedGrade: 9 },
    { courseWorkId: 'w1', userId: 'u2', state: 'NEW' },
    { courseWorkId: 'w1', userId: 'u3', state: 'NEW' },
  ] },
});

function newRuntime(data = DATA()) {
  const rt = createAddonRuntime(SRC, { timeZone: 'America/New_York', spreadsheet: { name: 'Gradebook', sheets: { Notes: [['keep']] } } });
  assert.equal(rt.loadError, null);
  rt.context.Classroom = classroom(data);
  rt.open('FULL');
  return rt;
}

test('sidebar: courses, students and missing work load; Classroom text is escaped; a course syncs; errors stay inline', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async t => {
  const browser = await pw.chromium.launch();
  const rt = newRuntime();
  try {
    rt.call('openSidebar');
    const { page, errors } = await openUi(browser, rt, rt.lastUi());
    const status = () => page.locator('#status').innerText();

    await t.test('the sidebar shows the real courses, students, missing work and counts', async () => {
      assert.match(await page.locator('#connectionText').innerText(), /Google Classroom connected \(1 active\)/);
      assert.match(await page.locator('#coursesContainer').innerText(), /Math 7[\s\S]*Section: Period 2 \| Code: abc123[\s\S]*Last synced: not yet/);
      const options = await page.locator('#studentSelect option').allInnerTexts();
      assert.equal(options.length, 4);
      assert.match(options[1], /Ada Lovelace — Math 7/);
      assert.match(await page.locator('#missingContainer').innerText(), /Bo Chen — Math 7[\s\S]*Missing: Quiz 1/);
      assert.equal(await page.locator('#totalCourses').innerText(), '1');
      assert.equal(await page.locator('#totalStudents').innerText(), '3');
      assert.equal(await page.locator('#studentsWithMissing').innerText(), '2');
    });

    await t.test('names from Classroom are shown as text, never run as HTML', async () => {
      assert.match(await page.locator('#missingContainer').innerText(), /Cy <img src=x onerror="window.__xss=1">/);
      assert.equal(await page.evaluate(() => window.__xss ?? null), null);
      assert.equal(await page.locator('#missingContainer img').count(), 0);
    });

    await t.test('Sync All writes the three sheets, shows the result in the sidebar and updates "Last synced"', async () => {
      await page.click('button[data-action="syncAll"]');
      await settle(page);
      assert.match(await status(), /Synced "Math 7": 3 students, 1 assignment\./);
      assert.deepEqual(rt.sheetNames().sort(), ['Math 7 - Assignments', 'Math 7 - Grades', 'Math 7 - Roster', 'Notes']);
      assert.match(await page.locator('#coursesContainer').innerText(), /Last synced: \d{4}-\d\d-\d\d \d\d:\d\d/);
      assert.equal(await page.locator('button:disabled').count(), 0, 'buttons are usable again');
    });

    await t.test('Import Roster and Sync Grades report their own results', async () => {
      await page.click('button[data-action="importRoster"]');
      await settle(page);
      assert.match(await status(), /Imported 3 students to "Math 7 - Roster" \(1 without an email address\)/);
      await page.click('button[data-action="syncGrades"]');
      await settle(page);
      assert.match(await status(), /Synced grades for 3 students across 1 assignment/);
      assert.deepEqual(rt.values('Math 7 - Grades')[1], ['Ada Lovelace', 9, 90]);
    });

    await t.test('Quick Sync All shows the per-course outcome', async () => {
      await page.click('button:has-text("Quick Sync All")');
      await settle(page);
      assert.match(await status(), /Synced 1 of 1 classes[\s\S]*✓ Math 7: synced/);
    });

    await t.test('a Classroom failure is shown inline and no pop-up appears', async () => {
      rt.context.Classroom = classroom({ ...DATA(), fail: 'Permission denied (403)' });
      await page.click('button:has-text("Refresh") >> nth=0');
      await settle(page);
      assert.match(await page.locator('#coursesContainer').innerText(), /Google Classroom denied access with this account/);
      assert.match(await page.locator('#connectionText').innerText(), /Google Classroom unavailable/);
      await page.click('button:has-text("Quick Sync All")');
      await settle(page);
      assert.match(await status(), /Google Classroom denied access/);
    });

    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
  }
});

test('reminders and progress reports ask first and send only what was confirmed', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async t => {
  const browser = await pw.chromium.launch();
  const rt = newRuntime();
  try {
    rt.call('openSidebar');
    const { page, errors } = await openUi(browser, rt, rt.lastUi());
    const status = () => page.locator('#status').innerText();

    await t.test('Send Reminders first shows how many emails will go out; Cancel sends nothing', async () => {
      await page.click('button:has-text("Send Reminders")');
      assert.match(await page.locator('#reminderConfirm').innerText(), /Send 1 reminder email from your Google account[\s\S]*1 student has no email address and will be skipped/);
      await page.click('#cancelRemindersBtn');
      assert.equal(await page.locator('#reminderConfirm').innerText(), '');
      assert.deepEqual(rt.state.emails, []);
    });

    await t.test('confirming sends exactly the confirmed emails and reports them', async () => {
      await page.click('button:has-text("Send Reminders")');
      await page.click('#confirmRemindersBtn');
      await settle(page);
      assert.deepEqual(rt.state.emails.map(e => e.to), ['bo@school.test']);
      assert.match(await status(), /Sent 1 reminder\.[\s\S]*Cy .* \(no email address in Classroom\)/);
    });

    await t.test('a progress report is shown, and emailing it names the address and waits for a click', async () => {
      await page.selectOption('#studentSelect', { label: 'Ada Lovelace — Math 7' });
      await page.click('#generateReportBtn');
      await settle(page);
      assert.match(await page.locator('#reportResult').innerText(), /Ada Lovelace - Progress Report[\s\S]*Current Grade: 90%[\s\S]*Quiz 1: 9\/10/);
      await page.click('#emailReportBtn');
      assert.match(await page.locator('#emailConfirm').innerText(), /Email this report to Ada Lovelace at ada@school\.test\?/);
      assert.equal(rt.state.emails.length, 1, 'nothing sent yet');
      await page.click('#emailConfirmNo');
      assert.equal(rt.state.emails.length, 1);
      await page.click('#emailReportBtn');
      await page.click('#emailConfirmYes');
      await settle(page);
      assert.equal(rt.state.emails.length, 2);
      assert.equal(rt.state.emails[1].to, 'ada@school.test');
      assert.match(await status(), /Progress report emailed to Ada Lovelace at ada@school\.test/);
    });

    await t.test('a student without an email address cannot be emailed', async () => {
      await page.selectOption('#studentSelect', { index: 3 });
      await page.click('#generateReportBtn');
      await settle(page);
      assert.equal(await page.locator('#emailReportBtn').isDisabled(), true);
      assert.match(await page.locator('#emailReportBtn').innerText(), /No email address on file/);
    });

    await t.test('selecting nobody asks for a student', async () => {
      await page.selectOption('#studentSelect', { index: 0 });
      await page.click('#generateReportBtn');
      assert.match(await status(), /Please select a student/);
    });

    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
  }
});

test('settings dialog: defaults come from the server, resetting asks inline, saving is validated', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async t => {
  const browser = await pw.chromium.launch();
  const rt = newRuntime();
  try {
    rt.call('showSettings');
    const { page, errors } = await openUi(browser, rt, rt.lastUi());
    const result = () => page.locator('#settingsResult').innerText();

    await t.test('the templates start as the same defaults the server uses for e-mails', async () => {
      assert.match(await page.inputValue('#emailTemplate'), /Dear \{\{STUDENT_NAME\}\},[\s\S]*may affect your overall grade/);
      assert.match(await page.inputValue('#reportTemplate'), /^PROGRESS REPORT/);
    });

    await t.test('saving needs a teacher and school name, then stores everything', async () => {
      await page.click('button:has-text("Save Settings")');
      assert.match(await result(), /Teacher name is required/);
      await page.fill('#teacherName', 'Ms. Okafor');
      await page.fill('#schoolName', 'Hillside <b>High</b>');
      await page.fill('#emailTemplate', 'Hi {{STUDENT_NAME}}, please hand in: {{MISSING_ASSIGNMENTS}}');
      await page.click('button:has-text("Save Settings")');
      await settle(page);
      assert.match(await result(), /Settings saved successfully/);
      const saved = rt.callFromClient('getGradeSyncSettings');
      assert.equal(saved.teacherName, 'Ms. Okafor');
      assert.equal(saved.schoolName, 'Hillside <b>High</b>');
      assert.match(saved.emailTemplate, /^Hi \{\{STUDENT_NAME\}\}/);
      assert.equal(await page.locator('#settingsResult b').count(), 0);
    });

    await t.test('Reset to Defaults asks inline first and only then replaces the text', async () => {
      await page.click('button:has-text("Reset to Defaults")');
      assert.match(await result(), /Replace both templates with the defaults\?/);
      await page.click('#cancelResetBtn');
      assert.match(await page.inputValue('#emailTemplate'), /^Hi \{\{STUDENT_NAME\}\}/);
      await page.click('button:has-text("Reset to Defaults")');
      await page.click('#confirmResetBtn');
      assert.match(await page.inputValue('#emailTemplate'), /^Dear \{\{STUDENT_NAME\}\},/);
      assert.match(await result(), /Templates reset to defaults/);
    });

    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
  }
});
