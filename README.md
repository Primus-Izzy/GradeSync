# GradeSync

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)

## 1. Summary

GradeSync is a Google Sheets add-on for teachers that streamlines the process of managing and syncing grades between Google Classroom and a Google Sheets gradebook. It provides a suite of tools for importing rosters, syncing assignments and grades, and generating progress reports.

## 2. Core Features

*   **Classroom Sync:**
    *   Import class rosters from Google Classroom into a Google Sheet.
    *   Sync assignments and grades from Google Classroom to the gradebook.
*   **Rubric Import/Export:**
    *   Import rubrics from a Google Sheet into a Google Classroom assignment.
    *   Export assignment rubrics from Google Classroom to a Google Sheet.
*   **Missing Work Reminders:**
    *   Automatically send email reminders to students who have missing assignments.
*   **Progress Reports:**
    *   Generate individual progress reports for each student.
    *   The progress reports can be customized with the teacher's own branding and comments.
    *   Email progress reports to students and parents.

## 3. Technical Stack

*   **Backend:** Google Apps Script, using the `Classroom` Advanced Service and the `Gmail` API.
*   **Frontend:** A sidebar built with HTML Service for managing settings and running the various tools.
*   **Templates:** Google Docs will be used for the progress report templates.
*   **Data Storage:** All data will be stored in the user's Google Sheet.

## 4. Implementation Roadmap

### Phase 1: Core Sync Functionality (MVP)
*   Implement the core functionality of importing rosters and syncing assignments and grades.
*   Create a simple sidebar UI for connecting to Google Classroom and running the sync.

### Phase 2: Progress Reports
*   Add the ability to generate and email progress reports.
*   Create a default progress report template.

### Phase 3: Rubric Management
*   Implement the rubric import/export feature.

### Phase 4: Missing Work Reminders
*   Build the missing work reminder tool.
*   Allow teachers to customize the reminder email.

## 5. Market and Competition

*   **Target Audience:** Teachers who use Google Classroom.
*   **Key Competitors:** There are several existing add-ons for Google Classroom, such as Doctopus and Autocrat. However, many of these are older and have not been updated recently.
*   **Competitive Advantage:**
    *   **Modern UX:** A clean and modern user experience.
    *   **All-in-One Solution:** Consolidates multiple functionalities into a single, easy-to-use add-on.
    *   **Focus on Gradebook:** A specific focus on the gradebook workflow.

## 6. Go-To-Market Strategy

*   **Positioning:** "The gradebook that works for you."
*   **Distribution:** Publish on the Google Workspace Marketplace.
*   **Content:** Create tutorials and guides for teachers on how to use GradeSync to save time and be more effective.

## 7. Technical Feasibility and Quotas

*   The application is technically feasible using Google Apps Script.
*   **Quotas to consider:**
    *   **Classroom API usage:** The number of API calls to the Classroom service is limited.
    *   **Email quota:** The number of emails that can be sent per day is limited.
*   **Important Considerations:**
    *   The add-on will require extensive permissions to the user's Google Classroom data.
    *   The user interface should be designed to be as simple and intuitive as possible for teachers who may not be tech-savvy.
