# Content the Agentbase crawler would ingest from https://notemaker.autobot360.com

23 pages from sitemap.xml (robots.txt disallows applied). Plain-text extraction of each page's main content.

## Page index

| Page | Title | Chars |
|---|---|---|
| / | Notemaker: AI meeting notes that make sure the work gets don | 8640 |
| /pricing | Pricing: free plan, Pro $12 and Business $25 per user | Note | 1870 |
| /docs | Docs: REST API, webhooks, MCP server and integration setup | | 19132 |
| /connect | Integrations: Jira, Asana, Trello, Notion, Slack, Microsoft  | 1450 |
| /guides | Guides: meeting action items, follow-up and decision logs |  | 1142 |
| /signup | Create your free account | Notemaker | 537 |
| /privacy | Privacy Policy | Notemaker | 3495 |
| /terms | Terms of Service | Notemaker | 2589 |
| /guides/turn-meeting-notes-into-action-items | How to turn meeting notes into action items (5-step method)  | 2590 |
| /guides/meeting-follow-up-email-template | Meeting follow-up: what to send, when, and a template | Note | 2080 |
| /guides/how-to-keep-a-decision-log | How to keep a decision log (with a simple template) | Notema | 1782 |
| /guides/recording-meetings-consent-privacy | Recording meetings: consent, notices and privacy basics | No | 2339 |
| /guides/hinglish-meeting-notes-ai | Hinglish meeting notes: how AI handles mixed Hindi and Engli | 2034 |
| /connect/jira | Send meeting action items to Jira automatically | Notemaker | 1278 |
| /connect/notion | Send meeting action items to Notion automatically | Notemake | 1257 |
| /connect/asana | Send meeting action items to Asana automatically | Notemaker | 866 |
| /connect/trello | Send meeting action items to Trello automatically | Notemake | 843 |
| /connect/clickup | Send meeting action items to ClickUp automatically | Notemak | 749 |
| /connect/sheets | Send meeting action items to Google Sheets automatically | N | 1039 |
| /connect/slack | Meeting summaries and task reminders in Slack | Notemaker | 1364 |
| /connect/teams | Meeting summaries and task reminders in Microsoft Teams | No | 963 |
| /connect/whatsapp | Meeting summaries and task reminders in WhatsApp | Notemaker | 954 |
| /connect/google-calendar | Google Calendar integration | Notemaker | 933 |

Total characters: 59926


---

## Notemaker: AI meeting notes that make sure the work gets done
URL: https://notemaker.autobot360.com/  (8640 chars)

New: MCP server for Claude & Cursor 
# Every promise made in a meeting gets done.
Notemaker is an AI meeting follow-up tool. It finds the action items in your meetings, gives each an owner and a deadline, puts them in Jira, Asana, Trello, Notion or your tool of choice, and reminds people until they're done. Works in English, Hindi and Hinglish.
Start freeSee how it works
Free for 5 meetings a month · no card needed

Weekly product sync 4 tasks foundExampleOwnerTaskDuePriorityFrom the transcriptStatus
PPriyaFinalize pricing pageWedHigh“I'll finalize it by Wednesday”Approved
RRahulSend revised API docs to partnersTomorrowMedium“main kal tak bhej dunga”Synced · Jira
RRahulInvestigate failing webhook retriesThuHigh“check kar lena, Thursday tak”Approved
?Needs ownerTalk to legal about data retention—Medium“someone needs to talk to legal”Needs review

What is Notemaker?

## An AI meeting follow-up tool, not just a notetaker
Notemaker is an AI meeting follow-up tool: it turns meeting transcripts and recordings into action items with owners and deadlines, syncs them to Jira, Asana, Trello, Notion and other tools, and reminds people until the work is done, in English, Hindi and Hinglish.
10task tools synced both ways
6 + emailchat channels for reminders
3languages: English, Hindi, Hinglish
1 callper meeting for AI extraction

Works with the tools your team already uses
• Jira
• Asana
• Trello
• Notion
• ClickUp
• Google Sheets
• Slack
• Microsoft Teams
• WhatsApp
• Google Calendar
• Google Meet
• Zoom
See every integration

How it works

## From a meeting to a finished task in three steps
Capture the meeting, approve what the AI found, and let the system follow up in the tools your team already uses.
Google Meet · live
Notemaker Notetaker joined recording
Recording notice posted in chat
Transcribing · 3 speakers hi · en

### 1. Capture the meeting
A bot joins Google Meet, Zoom or Teams under a visible name and posts a recording notice. Or paste a transcript, or upload audio.

Finalize pricing pagePriya · Wed
Send API docs to partnersRahul · Tomorrow
Talk to legal · no owner, review

### 2. Approve in one click
Every task shows the exact quote and a confidence score. Unclear owners and dates are flagged for you, never guessed.

JJira OPS-142 created
NNotion Row added to Tasks
AAsana Task assigned to Priya

### 3. Synced and followed up
Tasks land in your tool. Mark one done there and it's done here, and reminders stop.

Inside the system

## Watch a meeting turn into finished work
One pipeline, six stages. Each one is automatic until it needs a human decision.
• 1
Meeting
Meet · Zoom · Teams

• 2
Bot
joins & records

• 3
Transcript
en · hi · Hinglish

• 4
AI extraction
owner · due · quote

• 5
Review
approve in a click

• 6
Follow-up
sync & reminders

The bot

## A visible notetaker, not a hidden recorder
Notemaker joins under its own name, posts a recording notice, and leaves when the meeting ends. It never records silently.

• Joining
• Recording
• Transcribing
• Extracting
• Done
Self-hosted · MP3 audio · speaker labels

Live transcript
Priya · I'll finalize the pricing page by Wednesday.
Rahul · Main kal tak API docs bhej dunga.
Priya · Someone needs to talk to legal.
Extracted
Finalize pricing pagePriya · Wed
Send API docs to partnersRahul · Tomorrow
Talk to legalNo owner · needs review

Follow-through

## Reminders with manners, escalation with context
Slack · direct message
⏰ Due tomorrow: Send API docs to partners
“main kal tak bhej dunga” · Weekly product sync
✓ DoneSnooze 24hReassignNeed help

### Reminders where your team already talks
Slack, Microsoft Teams, WhatsApp or email. Working hours, quiet hours and time zones are respected.

24h before dueReminder sent
Due dateReminder sent
Overdue +1 dayOwner nudged
Overdue +48hOrganizer alerted

### Escalates before it slips
Overdue tasks nudge the owner, then notify the organizer. A weekly report shows promises made versus kept, by person.

What did we decide about the mobile release?
“Postpone the mobile release to next month” · Anita, Weekly product sync

### A decision log you can search
Every decision from every meeting, with who decided and where. Assistants can query it too through the MCP server.

curl $APP/api/v1/tasks \
 -H "Authorization: Bearer af_…" \
 -d '{"title":"Send Q4 deck",
 "owner_email":"priya@acme.com",
 "due_date":"2026-11-02"}'
### Built to be built on
A REST API with an OpenAPI spec, signed webhooks, an MCP server and a calendar feed. Zapier, Make and n8n work through the webhooks and API.

Guides

## Run better meetings

### How to turn meeting notes into action items
A practical 5-step method to convert meeting notes into action items with clear owners and deadlines, plus how to automate it with AI.

### Meeting follow-up: what to send, when, and a template
How to write a meeting follow-up that gets things done: what to include, when to send it, a copy-paste template, and how to automate reminders.

### How to keep a decision log
What a decision log is, why teams keep one, the fields to record, and a simple template, plus how to build one automatically from meetings.

Questions

## Frequently asked questions

### What is Notemaker?
+Notemaker is an AI meeting follow-up tool: it turns meeting transcripts and recordings into action items with owners and deadlines, syncs them to Jira, Asana, Trello, Notion and other tools, and reminds people until the work is done, in English, Hindi and Hinglish.

### How does it turn a meeting into action items?
+It reads the transcript, finds real commitments (not discussion), and records for each one a title, owner, deadline, priority, a confidence score and the exact sentence it came from. Relative dates like “Friday” or “kal tak” are converted to calendar dates using the meeting date. If the owner or deadline is unclear it leaves the field empty and flags the task for review instead of guessing.

### Does it work with Hindi and Hinglish meetings?
+Yes. Transcription and extraction handle English, Hindi (Devanagari) and Hinglish (Hindi written in Latin script, mixed with English), including meetings where speakers switch languages mid-sentence.

### How does the meeting bot work, and will people know it's there?
+A bot called “Notemaker Bot (recording)” joins Google Meet, Zoom or Microsoft Teams in a browser as a named participant, records the audio, and posts a recording notice in the meeting chat. The host admits it like any guest (invite its email to skip the waiting room). You can also paste a transcript or upload an audio file instead of using the bot.

### Which tools does it connect to?
+Task tools: Jira, Asana, Trello, Notion, ClickUp and Google Sheets, synced both ways (mark a task done in Jira and it's done here). Messaging: Slack, Microsoft Teams and WhatsApp and email. Calendar: Google Calendar. There is also a REST API, signed webhooks and an MCP server.

### How does it follow up on tasks?
+Owners are reminded 24 hours before the deadline and on the due date, nudged when a task is overdue, and the meeting organizer is notified after 48 hours. Reminders respect each person's working hours, quiet hours and time zone, and stop automatically when the task is done.

### Is it free?
+The Free plan includes 5 meetings a month and one integration. Pro is $12 per user per month (₹799) with unlimited meetings, all integrations and WhatsApp reminders. Business is $25 per user per month (₹1,999) and adds analytics, an audit log and data-retention policies.

### Is my meeting data secure?
+Transcripts and integration tokens are encrypted at rest with AES-256-GCM, access is role-based (Admin, Member, Viewer), and every change is written to an audit log. You can export all your data, delete transcripts or whole meetings at any time, and (on Business) set automatic retention. API keys are stored hashed.

### How is Notemaker different from a plain AI notetaker?
+A notetaker produces a summary. Notemaker is built around what happens afterwards: assigning an owner and deadline to each commitment, putting it in the tool your team already uses, reminding people until it is finished, escalating when it slips, and reporting promises made versus promises kept.

### Can developers build on it?
+Yes. There is a REST API with an OpenAPI spec, HMAC-signed webhooks for task and meeting events, and an MCP server so assistants such as Claude and Cursor can list, create and complete tasks. Zapier, Make and n8n work through the webhooks and API.

## Stop chasing. Start finishing.
Set up in a couple of minutes. Your first five meetings each month are free.
Create free accountSee pricing

---

## Pricing: free plan, Pro $12 and Business $25 per user | Notemaker
URL: https://notemaker.autobot360.com/pricing  (1870 chars)

Pricing

# Pricing that scales with your team
Start free. Pay per user when you need unlimited meetings and every integration. USD via Stripe, INR via Razorpay.
$ USD₹ INR

### Free
For trying it with one team
$0 forever
• ✓5 meetings per month
• ✓1 integration of your choice
• ✓AI action items from pasted transcripts, uploads or the meeting bot
• ✓Review queue with the source quote for every task
• ✓Decision log, daily digest and calendar feed
• ✓REST API, webhooks and MCP access
Start free
Most popular
### Pro
For teams that run on follow-through
$12 / user / month
• ✓Unlimited meetings
• ✓All task tools and chat channels
• ✓WhatsApp reminders (via Twilio)
• ✓Two-way sync with Jira, Asana, Trello, Notion and more
• ✓Auto-approve and agendas for recurring meetings
• ✓Everything in Free
Get Pro

### Business
For orgs that need control
$25 / user / month
• ✓Everything in Pro
• ✓Analytics: promises made vs kept, by person
• ✓Audit log of every change
• ✓Data-retention policies
• ✓Google and GitHub sign-in (SAML on request)
• ✓Email support
Get Business

CompareFreeProBusiness
Meetings per month5UnlimitedUnlimited
Integrations1AllAll
Meeting bot (Google Meet, Zoom, Teams)✓✓✓
Paste or upload transcripts and audio✓✓✓
Review queue, decision log, digests✓✓✓
REST API, webhooks, MCP server✓✓✓
WhatsApp reminders—✓✓
Analytics dashboard——✓
Audit log——✓
Data-retention policies——✓

## Frequently asked
Is there a free trial?The Free plan is permanent: 5 meetings a month and one integration. Upgrade when you outgrow it.
How is per-user pricing counted?Every member of your workspace is a seat. Viewers count too, so invite only who needs access.
Can I pay in rupees?Yes. Pick INR to pay via Razorpay (UPI, cards, netbanking); USD is billed by Stripe.
What happens if I downgrade?You keep your data. Features above the Free limits pause until you upgrade again.

---

## Docs: REST API, webhooks, MCP server and integration setup | Notemaker
URL: https://notemaker.autobot360.com/docs  (19132 chars)

Documentation

# Build on Notemaker
Notemaker turns meetings into tracked tasks: it extracts decisions and action items from a transcript, lets you review them, pushes them to your project tool, and follows up until they are done. Everything the app does is also available to your own software through a REST API, signed webhooks, and an MCP server for AI assistants.
meeting / transcript ──► AI extraction ──► review ──► Jira · Asana · Trello · Notion …
 │ │
 REST API ◄───────────────┤ ├──► Slack · Teams · WhatsApp · email reminders
 Webhooks ◄───────────────┤ │
 MCP (Claude, Cursor) ◄───┘ status changes sync back both ways
## Quickstart (5 minutes)
• Sign up at /signup (email, or Google/Microsoft) and create your workspace.
• Add a meeting: Meetings → Add meeting. Paste a transcript (Priya: I'll send the deck by Friday), upload a .txt/.vtt/audio file, or send the bot to a live Zoom/Meet/Teams link.
• Review: Review tasks shows each extracted task with owner, deadline, confidence and the exact quote. Approve, edit or delete in one click.
• Connect your tools (see below). Approved tasks are pushed to your default project tool and owners get reminders.
• Integrate your own software: Developers → create an API key.

## Where to connect what
All connections live under Integrations (admins only). Your callback/redirect URLs are your app URL plus the path shown. For this deployment the app URL is https://notemaker.autobot360.com. Self-hosting? Put the credentials in .env (see the README).
Jira Project toolWhere: Integrations → Jira → Connect
• developer.atlassian.com → Create → OAuth 2.0 integration.
• Permissions: Jira API with read:jira-work, write:jira-work, read:jira-user, manage:jira-webhook.
• Authorization: set the callback URL below.
• In Notemaker: Connect, then Settings → Load → pick the default project → Save. Webhooks register automatically on a public URL.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/jira/callback
Self-host env: JIRA_CLIENT_ID, JIRA_CLIENT_SECRET

Notion Project toolWhere: Integrations → Notion → Connect
• notion.so/my-integrations → New integration → type Public, set the redirect URI below.
• Make a tasks database with Name (title), Status (status/select), Owner (people), Due (date), Priority (select), and share it with the integration.
• Connect, pick the database as the default project. Rename properties under Field mapping if yours differ.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/notion/callback
Self-host env: NOTION_CLIENT_ID, NOTION_CLIENT_SECRET

Asana Project toolWhere: Integrations → Asana → Connect
• Asana developer console → create an app, add the redirect URL below.
• Connect, then choose the default project; the webhook is registered for you.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/asana/callback
Self-host env: ASANA_CLIENT_ID, ASANA_CLIENT_SECRET

Trello Project toolWhere: Integrations → Trello → Connect
• trello.com/power-ups/admin → create a Power-Up and copy the API key; add your site to Allowed origins.
• Connect, then choose the list new cards go to.
Callback / webhook URL: https://notemaker.autobot360.com/integrations/trello-callback
Self-host env: TRELLO_API_KEY

ClickUp Project toolWhere: Integrations → ClickUp → Connect
• ClickUp Settings → Apps → create an app with the redirect URL below.
• Connect, then pick the default list.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/clickup/callback
Self-host env: CLICKUP_CLIENT_ID, CLICKUP_CLIENT_SECRET

Calendar feed (Google / Apple / Outlook) CalendarWhere: Settings → My tasks in your calendar
• Settings → Show my calendar link → copy it. In Google Calendar: Other calendars → From URL; in Apple Calendar: File → New Calendar Subscription; in Outlook: Add calendar → From internet.
• Your open tasks with due dates appear as all-day events and refresh about hourly. The link is private: rotate it from the same card if it leaks.

Zapier / Make / n8n AutomationWhere: Developers → Webhooks + API keys
• Trigger: add an Notemaker webhook endpoint (Developers → Webhooks) whose URL is a Zapier 'Catch Hook', Make 'Custom webhook' or n8n Webhook node. Events: task.created, task.updated, task.completed, meeting.processed.
• Action: use the REST API (Developers → API keys, read + write) from a Zapier 'Webhooks by Zapier' step, a Make HTTP module or an n8n HTTP Request node, e.g. POST /api/v1/tasks to create a task from any other tool. See the REST section above for the body.
• That covers hundreds of apps (HubSpot, Salesforce, Airtable, Notion, Sheets, Microsoft Planner…) without a dedicated connector.

Google Sheets Project tool (fallback)Where: Integrations → Google Sheets → Connect
• Google Cloud → enable the Sheets API; add the redirect URI below to your OAuth client.
• Connect, then paste the spreadsheet ID as the default project. One row per task is written to a Tasks tab; status is read back hourly.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/sheets/callback
Self-host env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET

Slack ChatWhere: Integrations → Slack → Connect
• api.slack.com/apps → create an app; bot scopes chat:write, chat:write.public, im:write, users:read, users:read.email, channels:read, groups:read.
• Redirect URL: the callback below. Interactivity → Request URL: /api/slack/interactions on your domain (needs HTTPS).
• Connect, then paste the summary channel ID in Slack's settings card. Owners get DMs with Done / Snooze / Reassign / Need help buttons.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/slack/callback
Self-host env: SLACK_CLIENT_ID, SLACK_CLIENT_SECRET, SLACK_SIGNING_SECRET

Microsoft Teams ChatWhere: Integrations → Microsoft Teams → Enable
• In your Teams channel add an Incoming Webhook (or a Workflows 'post to channel' flow) and copy the URL.
• Enable Teams in Notemaker and paste the URL. Cards carry signed Done / Snooze / Need help links.

WhatsApp Chat (Pro)Where: Integrations → WhatsApp → Enable; Settings → My profile (phone)
• Twilio Console → WhatsApp sender (or sandbox). Set 'When a message comes in' to the URL below.
• Each person adds their number in Settings → My profile. Replying 1 = Done, 2 = Snooze, 3 = Need help updates the task.
Callback / webhook URL: https://notemaker.autobot360.com/api/whatsapp/inbound
Self-host env: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM

Google Calendar CalendarWhere: Integrations → Google Calendar → Connect
• Enable the Google Calendar API and add the redirect URI below.
• After connecting, upcoming meetings with a Zoom/Meet/Teams link appear under Meetings → Upcoming. Flip the toggle to send the bot.
Callback / webhook URL: https://notemaker.autobot360.com/api/integrations/google-calendar/callback
Self-host env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET

Meeting bot RecordingWhere: Meetings → Add meeting → Join now, or the Upcoming toggle
• Self-hosted (no vendor): set WORKER_SECRET in the app's .env, then run the worker: `docker compose up -d bot-worker` (see worker/README.md). It polls the app, joins Zoom/Meet/Teams as a named guest in a headless browser, records audio, transcribes it (Sarvam, Deepgram or Whisper) and sends the transcript back.
• Managed alternative: set RECALL_API_KEY (+ RECALL_WEBHOOK_SECRET and a Recall webhook to /api/webhooks/recall) and Recall's bots join instead.
• Either way the bot is named 'Notemaker Bot (recording)' and posts your consent message in the meeting chat. The host must admit it from the waiting room, and some Google Workspace / Teams tenants block anonymous guests. Google Meet usually blocks anonymous guests entirely: create a dedicated Google account for the bot and follow worker/README.md → 'Meet needs a signed-in bot account' (GOOGLE_STORAGE_STATE_B64).
Self-host env: WORKER_SECRET, ACTIONFLOW_URL (worker), SARVAM_API_KEY / DEEPGRAM_API_KEY / OPENAI_API_KEY (worker)

## REST API
Base URL https://notemaker.autobot360.com/api/v1. JSON in, JSON out. Machine-readable spec: /api/v1/openapi.json (import into Postman, Insomnia, or an SDK generator).

### Authentication
Create a key under Developers → API keys. Send it as a Bearer token. Keys are workspace-scoped; read keys can only GET, read + write keys can also create, update and delete. Keys are shown once and stored hashed. Revoke a key any time.
curl https://notemaker.autobot360.com/api/v1/summary \
 -H "Authorization: Bearer af_YOUR_KEY"
### Conventions
• Errors use one shape: {"error":{"code":"not_found","message":"Task not found"}}. Codes: invalid_request (400), unauthorized (401), plan_limit (402), forbidden (403), not_found (404), unprocessable (422), rate_limited (429), internal (500). Every response has an x-request-id header; quote it in support requests.
• Pagination: list endpoints take limit (1-100, default 25) and cursor; responses contain data, has_more, next_cursor.
• Rate limit: 120 requests/minute per key (429 when exceeded). Dates are YYYY-MM-DD; timestamps are ISO 8601 UTC.
• Plan limits: the Free plan's 5 meetings/month applies to POST /meetings too (402).

### Endpoints
GET/api/v1/tasks List tasks (filter by status, owner, meeting, overdue, text)List tasks (filter by status, owner, meeting, overdue, text). Cursor pagination.
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/tasks?status=TODO&overdue=true&limit=20" \
 -H "Authorization: Bearer af_YOUR_KEY"
POST/api/v1/tasks Create a taskCreate a task. Status TODO pushes it to your PM tool and notifies the owner; PENDING_REVIEW sends it to the review queue.
Scope: write · Returns 201
curl -X POST https://notemaker.autobot360.com/api/v1/tasks \
 -H "Authorization: Bearer af_YOUR_KEY" \
 -H "Content-Type: application/json" \
 -d '{"title":"Send Q3 deck","owner_email":"priya@acme.com","due_date":"2026-11-02","priority":"HIGH"}'
GET/api/v1/tasks/{id} Get one task, including linked PM-tool itemsGet one task, including linked PM-tool items.
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/tasks/task_id" \
 -H "Authorization: Bearer af_YOUR_KEY"
PATCH/api/v1/tasks/{id} Update fields or status (eUpdate fields or status (e.g. `DONE`). Changes sync to the linked PM tool.
Scope: write
curl -X PATCH https://notemaker.autobot360.com/api/v1/tasks/task_id \
 -H "Authorization: Bearer af_YOUR_KEY" \
 -H "Content-Type: application/json" \
 -d '{"status":"DONE"}'
DELETE/api/v1/tasks/{id} Delete a taskDelete a task.
Scope: write
curl -X DELETE "https://notemaker.autobot360.com/api/v1/tasks/task_id" \
 -H "Authorization: Bearer af_YOUR_KEY"
GET/api/v1/meetings List meetings, newest firstList meetings, newest first.
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/meetings?q=roadmap" \
 -H "Authorization: Bearer af_YOUR_KEY"
POST/api/v1/meetings Submit a transcriptSubmit a transcript. AI extraction runs in the background (202). Poll GET /meetings/{id} until `status` is `REVIEW` or `DONE`.
Scope: write · Returns 202
curl -X POST https://notemaker.autobot360.com/api/v1/meetings \
 -H "Authorization: Bearer af_YOUR_KEY" \
 -H "Content-Type: application/json" \
 -d '{"title":"Weekly sync","transcript":"Priya: I'll send the deck by Friday.\nRahul: I will fix the webhook bug tomorrow."}'
GET/api/v1/meetings/{id} Meeting with summary, decisions, open questions, risks and extracted tasksMeeting with summary, decisions, open questions, risks and extracted tasks.
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/meetings/task_id" \
 -H "Authorization: Bearer af_YOUR_KEY"
GET/api/v1/decisions Searchable decision logSearchable decision log.
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/decisions?q=pricing" \
 -H "Authorization: Bearer af_YOUR_KEY"
GET/api/v1/members Workspace members (use `email` as `owner_email` when creating tasks)Workspace members (use `email` as `owner_email` when creating tasks).
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/members" \
 -H "Authorization: Bearer af_YOUR_KEY"
GET/api/v1/summary Counts of open, overdue, awaiting-review and completed tasksCounts of open, overdue, awaiting-review and completed tasks.
Scope: read
curl -X GET "https://notemaker.autobot360.com/api/v1/summary" \
 -H "Authorization: Bearer af_YOUR_KEY"

### Example: push a transcript, then read the tasks (Node 18+)
const H = { Authorization: "Bearer " + process.env.ACTIONFLOW_KEY, "Content-Type": "application/json" };
const api = (p, o) => fetch("https://notemaker.autobot360.com/api/v1" + p, { headers: H, ...o }).then(r => r.json());

const { id } = await api("/meetings", { method: "POST", body: JSON.stringify({
 title: "Sprint planning",
 transcript: "Priya: I'll finalize pricing by Wednesday.\nRahul: I will fix the webhook retries tomorrow.",
})});

let m;
do { await new Promise(r => setTimeout(r, 2000)); m = await api("/meetings/" + id); }
while (m.status === "PROCESSING");
console.log(m.summary, m.tasks);
### Example: complete a task from your own software (Python)
import os, requests
r = requests.patch(f"https://notemaker.autobot360.com/api/v1/tasks/{task_id}",
 headers={"Authorization": f"Bearer {os.environ['ACTIONFLOW_KEY']}"},
 json={"status": "DONE"})
r.raise_for_status() # reminders stop and the linked Jira/Notion item is updated
## Webhooks
Developers → Webhooks → add an HTTPS endpoint and choose events. We POST JSON and expect a 2xx within 8 seconds; failures retry 3 times, and an endpoint is auto-disabled after 20 consecutive failed events (re-enable it in the UI). Use Send test to check your endpoint.
meeting.processedExtraction finished. Payload: meeting id, title, summary, task count.
task.createdA task was approved/created and is now active.
task.updatedA task's status, owner, due date or priority changed.
task.completedA task was marked done (from the app, Slack, WhatsApp, email, your API, or a synced PM tool).

POST /your/endpoint
X-Webhook-Signature: t=1760000000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd
Content-Type: application/json

{
 "id": "evt_9fKq…", "type": "task.completed", "created": "2026-10-16T10:30:00.000Z",
 "data": { "task": { "id": "…", "title": "Send deck", "status": "DONE", "owner": {…}, "due_date": "2026-10-16", … } }
}
### Verify the signature
The signature is HMAC-SHA256(secret, timestamp + "." + rawBody) in hex. Reject requests whose timestamp is more than 5 minutes old. Always verify against the raw body.
// Node / Express
import { createHmac, timingSafeEqual } from "crypto";
app.post("/hooks/notemaker", express.raw({ type: "application/json" }), (req, res) => {
 const [t, v1] = req.get("X-Webhook-Signature").split(",").map(p => p.split("=")[1]);
 const expected = createHmac("sha256", process.env.AF_WEBHOOK_SECRET).update(t + "." + req.body).digest("hex");
 const ok = expected.length === v1.length && timingSafeEqual(Buffer.from(expected), Buffer.from(v1))
 && Math.abs(Date.now() / 1000 - Number(t)) < 300;
 if (!ok) return res.sendStatus(400);
 const event = JSON.parse(req.body); // handle event.type
 res.sendStatus(200);
});# Python / Flask
import hmac, hashlib, time
def verify(secret, header, raw_body: bytes) -> bool:
 parts = dict(p.split("=", 1) for p in header.split(","))
 expected = hmac.new(secret.encode(), f"{parts['t']}.".encode() + raw_body, hashlib.sha256).hexdigest()
 return hmac.compare_digest(expected, parts["v1"]) and abs(time.time() - int(parts["t"])) < 300
## MCP server (for AI assistants)
Notemaker ships a remote Model Context Protocol server so assistants like Claude and Cursor can answer "what's overdue?", "what did we decide about pricing?" and create or complete tasks. Endpoint: https://notemaker.autobot360.com/api/mcp (Streamable HTTP, stateless). Authenticate with the same API key; its scopes limit which tools work, so give assistants a read-only key unless you want them to change things.

### Connect
# Claude Code
claude mcp add --transport http notemaker https://notemaker.autobot360.com/api/mcp \
 --header "Authorization: Bearer af_YOUR_KEY"// Claude Desktop → Settings → Developer → Edit Config
{ "mcpServers": { "notemaker": {
 "command": "npx",
 "args": ["-y", "mcp-remote", "https://notemaker.autobot360.com/api/mcp", "--header", "Authorization: Bearer af_YOUR_KEY"] } } }// Cursor → ~/.cursor/mcp.json
{ "mcpServers": { "notemaker": { "url": "https://notemaker.autobot360.com/api/mcp", "headers": { "Authorization": "Bearer af_YOUR_KEY" } } } }Anything else that speaks MCP over HTTP works the same way. You can also test by hand:
curl https://notemaker.autobot360.com/api/mcp -H "Authorization: Bearer af_YOUR_KEY" -H "Content-Type: application/json" \
 -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
### Tools
get_workspace_summaryCounts of open, overdue, awaiting-review and completed tasks. Good first call to see how the team is doing.
list_tasksList tasks. Filter by status (TODO, IN_PROGRESS, DONE, PENDING_REVIEW), owner_email, meeting_id, overdue=true, or text query q. Returns next_cursor for paging.
get_taskGet one task by id, including the quote it came from and linked Jira/Notion/etc. items.
create_taskCreate a task. status=TODO makes it active immediately (syncs to the PM tool and notifies the owner); status=PENDING_REVIEW queues it for human review. owner_email must be a workspace member; due_date is YYYY-MM-DD.
update_taskUpdate a task's title, description, owner_email, due_date, priority or status. Changes sync to the linked PM tool.
complete_taskMark a task done. Stops reminders and updates the linked PM tool.
list_meetingsList meetings (newest first); optional text query q.
get_meetingGet a meeting's summary, decisions, open questions, risks and extracted tasks.
add_meeting_from_transcriptSubmit a transcript ('Speaker: text' per line). Action items are extracted in the background; call get_meeting a few seconds later until status is REVIEW or DONE.
search_decisionsSearch the decision log across all meetings.
list_membersList workspace members (names, emails, roles). Use emails as owner_email.

### Things to ask
• "What's overdue, and who owns it?"
• "Summarize the last three meetings and list open questions."
• "Create a high-priority task for priya@acme.com to send the Q3 deck by Friday."
• "Here's a transcript… extract the action items."

## Roles, limits and security
• Roles: Admin (everything, incl. integrations, keys, billing), Member (edit tasks, add meetings), Viewer (read only).
• Plans: Free = 5 meetings/month and 1 integration; Pro = unlimited meetings, all integrations, WhatsApp; Business adds analytics, audit log and retention policies. See pricing.
• Data: transcripts and integration tokens are AES-256-GCM encrypted at rest. API keys and webhook secrets are workspace-scoped; keys are stored hashed. Delete transcripts or meetings in Settings; set retention on Business.
• Recording consent: the bot announces itself by name and posts your configurable consent message in the meeting chat.
• AI usage: one compact extraction call per meeting. Settings → AI & services shows the model and monthly token use.

---

## Integrations: Jira, Asana, Trello, Notion, Slack, Microsoft Teams, WhatsApp and more | Notemaker
URL: https://notemaker.autobot360.com/connect  (1450 chars)

Integrations

# Works where your team already works
Tasks go to the tool you use, and reminders go to the chat you read. Anything else connects through the REST API, webhooks, MCP, or Zapier, Make and n8n.

## Task tools

### Jira
Creates a Jira issue per approved task with summary, description (including the meeting quote), assignee, priority and due date.

### Notion
Adds a row to your tasks database with Name, Status, Owner, Due and Priority (property names are configurable).

### Asana
Creates an Asana task in the chosen project with assignee and due date, and the priority in the notes.

### Trello
Adds a card to the chosen list with due date and member.

### ClickUp
Creates a ClickUp task in the chosen list with assignee, priority and due date.

### Google Sheets
Appends one row per task to a Tasks tab: task, owner, due, priority, status, meeting link.

## Messaging

### Slack
Posts the meeting summary to a channel and DMs each owner their tasks with Done, Snooze, Reassign and Need-help buttons.

### Microsoft Teams
Posts the summary and reminder cards to a Teams channel via an incoming webhook, with Done, Snooze and Need-help links.

### WhatsApp
Sends reminders to owners' WhatsApp numbers via Twilio; replying 1, 2 or 3 marks done, snoozes or asks for help.

## Calendars

### Google Calendar
Lists upcoming meetings that have a video link so you can switch the bot on per meeting, and builds agendas for recurring meetings.

---

## Guides: meeting action items, follow-up and decision logs | Notemaker
URL: https://notemaker.autobot360.com/guides  (1142 chars)

Guides

# Make meetings produce results
Short, practical answers on action items, follow-up, decision logs and recording consent.
• 
## How to turn meeting notes into action items
A practical 5-step method to convert meeting notes into action items with clear owners and deadlines, plus how to automate it with AI.
5 min read

• 
## Meeting follow-up: what to send, when, and a template
How to write a meeting follow-up that gets things done: what to include, when to send it, a copy-paste template, and how to automate reminders.
4 min read

• 
## How to keep a decision log
What a decision log is, why teams keep one, the fields to record, and a simple template, plus how to build one automatically from meetings.
4 min read

• 
## Recording meetings: consent, notices and privacy basics
General guidance on getting consent before recording meetings, what to tell participants, and handling transcripts under GDPR and India's DPDP Act.
5 min read

• 
## Hinglish meeting notes with AI
Why mixed Hindi and English meetings are hard for transcription, what to look for in a tool, and how to get accurate action items from Hinglish.
4 min read

---

## Create your free account | Notemaker
URL: https://notemaker.autobot360.com/signup  (537 chars)

NotemakerEvery promise made in a meeting gets done.
• ✓Tasks, owners and deadlines extracted automatically
• ✓Synced to Jira, Notion, GitHub, Linear and more
• ✓Follow-ups on Slack, WhatsApp or email until it's done
• ✓Hindi, Hinglish and English

Encrypted at rest

Notemaker
# Create your account
Start free. Set up your workspace in two minutes.
Continue with GoogleContinue with GitHubor

Already have an account? Log in
Free plan: 5 meetings a month, no card needed. By creating an account you agree to the Terms and Privacy Policy.

---

## Privacy Policy | Notemaker
URL: https://notemaker.autobot360.com/privacy  (3495 chars)

# Privacy Policy
Last updated October 2026
Template provided with the software. Have a lawyer review and complete it for your company, jurisdiction and processors before relying on it. Set COMPANY_NAME and SUPPORT_EMAIL to fill in the placeholders.
Notemaker ("we") provides Notemaker, which turns meeting transcripts into tracked tasks. This policy explains what we collect, why, who processes it, and your rights (including under the GDPR and India's Digital Personal Data Protection Act, 2023).

## What we collect
• Account data: name, email, password hash (never the password), time zone, optional phone number for WhatsApp reminders.
• Meeting data you provide: transcripts, uploaded audio, bot recordings, and the summaries, decisions and tasks derived from them. Audio recorded by the meeting bot is deleted after transcription.
• Integration data: OAuth tokens for the tools you connect (encrypted at rest), and the task data we send to and receive from them.
• Usage and security logs: audit logs of changes in your workspace, request logs, and rate-limit counters.
• Cookies: only essential cookies to keep you signed in. We do not use advertising or cross-site tracking cookies.

## Why we use it
To provide the service you asked for: extract action items, sync them to your tools, send reminders, and secure your account. We do not sell personal data and do not use your meeting content to train models.

## Recording and consent
The meeting bot announces itself by name and posts a recording notice in the meeting chat. You are responsible for having the right to record (including consent of participants where the law requires it) before using the bot or uploading recordings.

## Who processes your data (sub-processors)
Depending on what you enable: hosting and database (Railway), AI extraction (OpenAI and/or Sarvam AI), speech-to-text (Sarvam AI, Deepgram, OpenAI), meeting bot (Recall.ai, if used), email (Resend), messaging (Slack, Microsoft Teams, Twilio/WhatsApp, Discord, Google Chat, Telegram), payments (Stripe, Razorpay), and the project tools you connect. Transcript text is sent to the AI and speech providers you configure so they can return results.

## Security
Transcripts and integration tokens are encrypted at rest (AES-256-GCM); passwords are hashed with scrypt; traffic uses TLS; access is role-based; API keys are stored hashed. No system is perfectly secure; report issues to autobot360.dev@gmail.com.

## Retention and deletion
Workspace admins can delete transcripts or entire meetings at any time and (on Business) set automatic retention. You can export your data and delete your account from Settings → Account. On deletion we remove your account and personal data; some records may persist in backups for up to 30 days and in audit logs where required.

## Your rights
You can access, correct, export and delete your data, withdraw consent, and object to or restrict processing. Under the DPDP Act you may also nominate a representative and seek grievance redressal. Contact autobot360.dev@gmail.com; we respond within 30 days. You may also complain to your data-protection authority.

## International transfers
Our providers may process data outside your country. Where required we rely on appropriate safeguards such as standard contractual clauses.

## Children
Notemaker is for business use and not directed at children under 16.

## Changes and contact
We will notify you of material changes. Questions or requests: autobot360.dev@gmail.com.

---

## Terms of Service | Notemaker
URL: https://notemaker.autobot360.com/terms  (2589 chars)

# Terms of Service
Last updated October 2026
Template provided with the software. Have a lawyer review and complete it for your company, jurisdiction and processors before relying on it. Set COMPANY_NAME and SUPPORT_EMAIL to fill in the placeholders.
These terms govern your use of Notemaker, provided by Notemaker. By creating an account you agree to them on behalf of yourself and your organization.

## The service
Notemaker extracts decisions and action items from meeting transcripts, syncs them to third-party tools and sends reminders. Features and limits depend on your plan (see Pricing).

## Your responsibilities
• Keep your credentials and API keys secret; you are responsible for activity under your workspace.
• Recording: obtain all consents and notices required by law and by meeting platforms before recording or uploading any meeting. Do not use the bot on meetings where recording is prohibited.
• Do not misuse the service: no unlawful content, no attempts to breach security, no automated abuse beyond published API limits, no use to harass or surveil people.
• Comply with the terms of the third-party platforms you connect (Zoom, Google, Microsoft, Slack, etc.).

## AI output
Extraction uses AI and can be wrong or incomplete. Review tasks before relying on them; owner and deadline are flagged when uncertain. You are responsible for decisions you make using the output.

## Your data
You own your content. You grant us a limited licence to process it solely to provide the service. See the Privacy Policy for how data is handled, retained and deleted.

## Plans, billing and cancellation
Paid plans are billed per user per month via Stripe or Razorpay and renew until cancelled. Cancel any time from Billing; access continues until the end of the paid period. Fees are non-refundable except where required by law. We may change prices with 30 days' notice.

## Availability and changes
We aim for high availability but do not guarantee uninterrupted service. We may modify or discontinue features with reasonable notice.

## Disclaimer and liability
The service is provided "as is". To the maximum extent permitted by law, Notemaker is not liable for indirect or consequential damages, and total liability is limited to the fees you paid in the 12 months before the claim.

## Termination
You may stop using the service and delete your account at any time. We may suspend accounts that violate these terms.

## Governing law and contact
These terms are governed by the laws of the jurisdiction in which Notemaker is established. Contact: autobot360.dev@gmail.com.

---

## How to turn meeting notes into action items (5-step method) | Notemaker
URL: https://notemaker.autobot360.com/guides/turn-meeting-notes-into-action-items  (2590 chars)

# How to turn meeting notes into action items
2026-10-16 · 5 min read
To turn meeting notes into action items, pull out every commitment, give each one a single named owner and a specific deadline, write it as a verb-first task, put it in the tool your team already checks, and review it at the next meeting. Most follow-up fails at the owner and deadline step, not at the note-taking step.

## Step 1: Separate commitments from discussion
Notes are mostly discussion. An action item is a promise that someone will do something. Scan for phrases like “I'll”, “can you”, “we need to”, “by Friday”, or in Hinglish “main kal tak bhej dunga”.

## Step 2: Give every item exactly one owner
“The team will review the contract” has no owner, so nobody does it. Pick one accountable person per item. Others can help, but one name goes on the task. If nobody volunteered, the item is not an action yet. Assign it before the meeting ends.

## Step 3: Attach a real deadline
“Soon” and “next week” are not deadlines. Convert relative dates to calendar dates using the meeting date: a meeting on Wednesday 14 October with “by Friday” means 16 October. Write the date down. If no one can commit to a date, record that as a risk.

## Step 4: Write each task so it can be finished
• Start with a verb: “Send revised API docs to partners”, not “API docs”.
• Make the finish line obvious: what does done look like?
• Keep the source: note the sentence from the meeting it came from, so the context is never lost.

## Step 5: Put it where work happens and follow up
Action items in a document get forgotten. Create them in your task tool (Jira, Asana, Trello, Notion and so on), notify the owner directly, and check the open list at the start of the next meeting. Reminders before the deadline and a nudge when something is overdue close the loop.

## Automating the method
Notemaker does steps 1 to 5 automatically: it extracts commitments from the transcript, matches speakers to team members, resolves dates, flags anything with an unclear owner or deadline for a human to decide, syncs approved tasks to your tool and sends the reminders.

## Frequently asked questions

### What makes a good action item?
+A good action item starts with a verb, has exactly one named owner, has a specific calendar date, and states what “done” means. It also links back to the meeting it came from.

### How many action items should a meeting produce?
+There is no fixed number, but if a one-hour meeting produces more than about eight, some are probably discussion points or the work should be split across more owners.

---

## Meeting follow-up: what to send, when, and a template | Notemaker
URL: https://notemaker.autobot360.com/guides/meeting-follow-up-email-template  (2080 chars)

# Meeting follow-up: what to send, when, and a template
2026-10-16 · 4 min read
A good meeting follow-up is sent within a few hours, lists decisions and action items with owner and deadline, and links to anything people need to start. Keep it short enough to read on a phone. The reminders that come afterwards matter more than the email itself.

## What to include
• Decisions made, one line each.
• Action items as a list: task, owner, due date.
• Open questions that still need an answer, and who will answer them.
• Date of the next meeting, or when this topic will be reviewed.

## When to send it
Send it the same day, ideally within two hours. Memory fades quickly and the first day is when people are most willing to commit. If you cannot send it that fast, send only the action items.

## Template
Subject: Follow-up: [meeting name], decisions and next steps
Hi all, thanks for the discussion. Here is what we agreed.
Decisions: 1) [decision]. 2) [decision].
Action items: [Owner]: [task], due [date]. [Owner]: [task], due [date].
Open questions: [question], [who] to answer by [date].
Reply if I got anything wrong. Next check-in: [date].

## Beyond the email
The email is a record, not a nudge. People act on reminders sent where they work: a direct message the day before the deadline, another on the day, and a nudge when it is overdue. Add an escalation to the organizer if something is two days late.

## Automating follow-up
Notemaker sends the summary to Slack, Microsoft Teams or email, messages owners on WhatsApp too, messages each owner their own tasks with Done, Snooze, Reassign and Need-help buttons, and escalates overdue items, respecting working hours and time zones.

## Frequently asked questions

### How soon after a meeting should I send a follow-up?
+Within two hours is ideal and the same day at the latest. Early follow-up gets higher completion because commitments are fresh.

### Should the follow-up include the full notes?
+No. Send decisions, action items and open questions. Link to the full notes or transcript for people who want detail.

---

## How to keep a decision log (with a simple template) | Notemaker
URL: https://notemaker.autobot360.com/guides/how-to-keep-a-decision-log  (1782 chars)

# How to keep a decision log
2026-10-16 · 4 min read
A decision log is a running record of the decisions a team has made: what was decided, by whom, when, and why. It stops teams re-arguing settled questions and lets new people understand why things are the way they are. Record each decision in one or two sentences at the moment it is made.

## What to record
• The decision, in one clear sentence.
• Who made or approved it.
• The date and the meeting it came from.
• The reason, in a line, and the main alternative that was rejected.
• Any follow-up action it creates.

## What not to log
Do not log every opinion or brainstorm. Log a decision only when the group would be surprised if it were reversed without discussion.

## Template
Date: [date]. Decision: [what we decided]. Decided by: [name(s)]. Why: [reason]. Alternatives considered: [option]. Follow-ups: [task, owner, date]. Source: [meeting link].

## Keeping it searchable
A log nobody can search is not used. Keep it in one place, use plain words, and link each entry to the source meeting so the context is a click away.

## Building it automatically
Notemaker extracts decisions from every meeting with who decided and where in the meeting it happened, and makes them searchable in a decision log. Assistants can query it through the MCP server.

## Frequently asked questions

### What is the difference between a decision log and meeting minutes?
+Minutes record what happened in one meeting. A decision log collects only the decisions across all meetings, so it can be searched later without reading every set of minutes.

### Who should own the decision log?
+Whoever runs the meeting should capture decisions, but one person (often a project lead) should own the log's quality and make sure it stays current.

---

## Recording meetings: consent, notices and privacy basics | Notemaker
URL: https://notemaker.autobot360.com/guides/recording-meetings-consent-privacy  (2339 chars)

# Recording meetings: consent, notices and privacy basics
2026-10-16 · 5 min read
Before recording a meeting, tell participants clearly that it is being recorded and why, get consent where the law or the platform requires it, store the recording and transcript securely, and delete it when it is no longer needed. This is general information, not legal advice: rules differ by country and by the people involved.

## Tell people, every time
• Announce the recording at the start and say what it is used for.
• Put a notice in the meeting invite and, if possible, in the chat.
• Let people object or leave. If someone does not agree, do not record.

## Consent rules vary
Some places allow recording if one party consents; others need everyone to agree. When participants are in several countries, follow the strictest rule that applies. Meeting platforms and employers often add their own policies.

## Privacy law basics
Under the EU GDPR and India's Digital Personal Data Protection Act, recordings and transcripts that identify people are personal data. In practice that means having a lawful basis (often consent), using the data only for the stated purpose, keeping it secure, limiting retention, and honouring requests to access or delete it.

## Good practice
• Encrypt recordings and transcripts at rest.
• Limit who can see them to people who need them.
• Set a retention period and delete on schedule.
• Keep a log of who accessed or changed what.
• Avoid recording sensitive conversations (HR, legal, medical) unless truly needed.

## How an AI notetaker should behave
Notemaker's bot joins under a visible name (“Notemaker Bot (recording)”) and posts a recording notice in the meeting chat, encrypts transcripts, deletes the audio after transcription, and lets admins export or delete data. Teams remain responsible for obtaining any consent the law requires.

## Frequently asked questions

### Do I need consent to record a meeting?
+Often yes. Many jurisdictions and companies require that participants are told and agree. Because rules vary, tell everyone and get explicit agreement as a default.

### How long should I keep meeting transcripts?
+Only as long as you need them for the stated purpose. Many teams keep action items and decisions long-term but delete full transcripts after a set period such as 30 to 90 days.

---

## Hinglish meeting notes: how AI handles mixed Hindi and English | Notemaker
URL: https://notemaker.autobot360.com/guides/hinglish-meeting-notes-ai  (2034 chars)

# Hinglish meeting notes with AI
2026-10-16 · 4 min read
Hinglish meeting notes are hard because speakers switch between Hindi and English mid-sentence, and transcripts may be written in Devanagari, in Latin script, or both. Accurate results need a speech model trained on Indian languages and code-mixed speech, and an extractor that understands phrases like “kal tak” and “Friday tak”.

## Why code-switching breaks ordinary tools
• Speech models tuned for one language mis-hear words from the other.
• The same word can appear in Devanagari or Latin script.
• Deadlines are relative: “kal” can mean yesterday or tomorrow, and weekday names are mixed with Hindi grammar.

## What to look for
• Speech-to-text built for Indian languages with automatic language detection.
• Speaker labels, so each commitment is attributed to the right person.
• Date resolution that understands Hindi and Hinglish expressions relative to the meeting date.
• Owner matching that works with first names and nicknames.

## Example
“Haan, main kal tak partners ko API docs bhej dunga” becomes the task “Send API docs to partners”, owner: the speaker, due: the day after the meeting, with the original sentence kept as evidence.

## How Notemaker handles it
Notemaker transcribes with models built for Indian languages, lets the AI extract in English while keeping the original quote, and resolves relative dates in code from the quoted sentence so day-of-week mistakes do not slip through. Anything with an unclear owner or date is flagged for review.

## Frequently asked questions

### Can AI transcribe Hindi and English mixed together?
+Yes, with speech models trained on code-mixed Indian speech. Accuracy depends on audio quality, accents and background noise, so review the output the first few times.

### What does “kal tak” mean in a deadline?
+“Kal” means both yesterday and tomorrow in Hindi, but in a commitment (“kal tak bhej dunga”) it almost always means by tomorrow. Good tools treat it that way and keep the quote so a human can check.

---

## Send meeting action items to Jira automatically | Notemaker
URL: https://notemaker.autobot360.com/connect/jira  (1278 chars)

# Send meeting action items to Jira automatically
Notemaker turns meeting transcripts into action items with owners and deadlines and creates them in Jira, with status synced both ways.

## What syncs
• Creates a Jira issue per approved task with summary, description (including the meeting quote), assignee, priority and due date.
• Status changes in Jira (to Done) mark the task done here; reminders stop.

## How to set it up
• developer.atlassian.com → Create → OAuth 2.0 integration.
• Permissions: Jira API with read:jira-work, write:jira-work, read:jira-user, manage:jira-webhook.
• Authorization: set the callback URL below.
• In Notemaker: Connect, then Settings → Load → pick the default project → Save. Webhooks register automatically on a public URL.

## Questions

### How do I connect Jira to Notemaker?
+developer.atlassian.com → Create → OAuth 2.0 integration. Permissions: Jira API with read:jira-work, write:jira-work, read:jira-user, manage:jira-webhook. Authorization: set the callback URL below. In Notemaker: Connect, then Settings → Load → pick the default project → Save. Webhooks register automatically on a public URL.

### Is the Jira integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Send meeting action items to Notion automatically | Notemaker
URL: https://notemaker.autobot360.com/connect/notion  (1257 chars)

# Send meeting action items to Notion automatically
Notemaker turns meeting transcripts into action items with owners and deadlines and creates them in Notion, with status synced both ways.

## What syncs
• Adds a row to your tasks database with Name, Status, Owner, Due and Priority (property names are configurable).
• Status changes in Notion sync back.

## How to set it up
• notion.so/my-integrations → New integration → type Public, set the redirect URI below.
• Make a tasks database with Name (title), Status (status/select), Owner (people), Due (date), Priority (select), and share it with the integration.
• Connect, pick the database as the default project. Rename properties under Field mapping if yours differ.

## Questions

### How do I connect Notion to Notemaker?
+notion.so/my-integrations → New integration → type Public, set the redirect URI below. Make a tasks database with Name (title), Status (status/select), Owner (people), Due (date), Priority (select), and share it with the integration. Connect, pick the database as the default project. Rename properties under Field mapping if yours differ.

### Is the Notion integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Send meeting action items to Asana automatically | Notemaker
URL: https://notemaker.autobot360.com/connect/asana  (866 chars)

# Send meeting action items to Asana automatically
Notemaker turns meeting transcripts into action items with owners and deadlines and creates them in Asana, with status synced both ways.

## What syncs
• Creates an Asana task in the chosen project with assignee and due date, and the priority in the notes.
• Completing the task in Asana completes it here.

## How to set it up
• Asana developer console → create an app, add the redirect URL below.
• Connect, then choose the default project; the webhook is registered for you.

## Questions

### How do I connect Asana to Notemaker?
+Asana developer console → create an app, add the redirect URL below. Connect, then choose the default project; the webhook is registered for you.

### Is the Asana integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Send meeting action items to Trello automatically | Notemaker
URL: https://notemaker.autobot360.com/connect/trello  (843 chars)

# Send meeting action items to Trello automatically
Notemaker turns meeting transcripts into action items with owners and deadlines and creates them in Trello, with status synced both ways.

## What syncs
• Adds a card to the chosen list with due date and member.
• Marking the card complete or moving it to Done syncs back.

## How to set it up
• trello.com/power-ups/admin → create a Power-Up and copy the API key; add your site to Allowed origins.
• Connect, then choose the list new cards go to.

## Questions

### How do I connect Trello to Notemaker?
+trello.com/power-ups/admin → create a Power-Up and copy the API key; add your site to Allowed origins. Connect, then choose the list new cards go to.

### Is the Trello integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Send meeting action items to ClickUp automatically | Notemaker
URL: https://notemaker.autobot360.com/connect/clickup  (749 chars)

# Send meeting action items to ClickUp automatically
Notemaker turns meeting transcripts into action items with owners and deadlines and creates them in ClickUp, with status synced both ways.

## What syncs
• Creates a ClickUp task in the chosen list with assignee, priority and due date.
• Status changes sync back.

## How to set it up
• ClickUp Settings → Apps → create an app with the redirect URL below.
• Connect, then pick the default list.

## Questions

### How do I connect ClickUp to Notemaker?
+ClickUp Settings → Apps → create an app with the redirect URL below. Connect, then pick the default list.

### Is the ClickUp integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Send meeting action items to Google Sheets automatically | Notemaker
URL: https://notemaker.autobot360.com/connect/sheets  (1039 chars)

# Send meeting action items to Google Sheets automatically
Notemaker turns meeting transcripts into action items with owners and deadlines and creates them in Google Sheets, with status synced both ways.

## What syncs
• Appends one row per task to a Tasks tab: task, owner, due, priority, status, meeting link.
• Edits to the Status column are read back hourly.

## How to set it up
• Google Cloud → enable the Sheets API; add the redirect URI below to your OAuth client.
• Connect, then paste the spreadsheet ID as the default project. One row per task is written to a Tasks tab; status is read back hourly.

## Questions

### How do I connect Google Sheets to Notemaker?
+Google Cloud → enable the Sheets API; add the redirect URI below to your OAuth client. Connect, then paste the spreadsheet ID as the default project. One row per task is written to a Tasks tab; status is read back hourly.

### Is the Google Sheets integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Meeting summaries and task reminders in Slack | Notemaker
URL: https://notemaker.autobot360.com/connect/slack  (1364 chars)

# Meeting summaries and task reminders in Slack
Notemaker connects to Slack so your team gets meeting summaries, task reminders and follow-ups where they already work.

## What syncs
• Posts the meeting summary to a channel and DMs each owner their tasks with Done, Snooze, Reassign and Need-help buttons.
• Button clicks update the task everywhere.

## How to set it up
• api.slack.com/apps → create an app; bot scopes chat:write, chat:write.public, im:write, users:read, users:read.email, channels:read, groups:read.
• Redirect URL: the callback below. Interactivity → Request URL: /api/slack/interactions on your domain (needs HTTPS).
• Connect, then paste the summary channel ID in Slack's settings card. Owners get DMs with Done / Snooze / Reassign / Need help buttons.

## Questions

### How do I connect Slack to Notemaker?
+api.slack.com/apps → create an app; bot scopes chat:write, chat:write.public, im:write, users:read, users:read.email, channels:read, groups:read. Redirect URL: the callback below. Interactivity → Request URL: /api/slack/interactions on your domain (needs HTTPS). Connect, then paste the summary channel ID in Slack's settings card. Owners get DMs with Done / Snooze / Reassign / Need help buttons.

### Is the Slack integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Meeting summaries and task reminders in Microsoft Teams | Notemaker
URL: https://notemaker.autobot360.com/connect/teams  (963 chars)

# Meeting summaries and task reminders in Microsoft Teams
Notemaker connects to Microsoft Teams so your team gets meeting summaries, task reminders and follow-ups where they already work.

## What syncs
• Posts the summary and reminder cards to a Teams channel via an incoming webhook, with Done, Snooze and Need-help links.

## How to set it up
• In your Teams channel add an Incoming Webhook (or a Workflows 'post to channel' flow) and copy the URL.
• Enable Teams in Notemaker and paste the URL. Cards carry signed Done / Snooze / Need help links.

## Questions

### How do I connect Microsoft Teams to Notemaker?
+In your Teams channel add an Incoming Webhook (or a Workflows 'post to channel' flow) and copy the URL. Enable Teams in Notemaker and paste the URL. Cards carry signed Done / Snooze / Need help links.

### Is the Microsoft Teams integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Meeting summaries and task reminders in WhatsApp | Notemaker
URL: https://notemaker.autobot360.com/connect/whatsapp  (954 chars)

# Meeting summaries and task reminders in WhatsApp
Notemaker connects to WhatsApp so your team gets meeting summaries, task reminders and follow-ups where they already work.

## What syncs
• Sends reminders to owners' WhatsApp numbers via Twilio; replying 1, 2 or 3 marks done, snoozes or asks for help.

## How to set it up
• Twilio Console → WhatsApp sender (or sandbox). Set 'When a message comes in' to the URL below.
• Each person adds their number in Settings → My profile. Replying 1 = Done, 2 = Snooze, 3 = Need help updates the task.

## Questions

### How do I connect WhatsApp to Notemaker?
+Twilio Console → WhatsApp sender (or sandbox). Set 'When a message comes in' to the URL below. Each person adds their number in Settings → My profile. Replying 1 = Done, 2 = Snooze, 3 = Need help updates the task.

### Is the WhatsApp integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.

---

## Google Calendar integration | Notemaker
URL: https://notemaker.autobot360.com/connect/google-calendar  (933 chars)

# Google Calendar integration
Notemaker connects to Google Calendar so your team gets meeting summaries, task reminders and follow-ups where they already work.

## What syncs
• Lists upcoming meetings that have a video link so you can switch the bot on per meeting, and builds agendas for recurring meetings.

## How to set it up
• Enable the Google Calendar API and add the redirect URI below.
• After connecting, upcoming meetings with a Zoom/Meet/Teams link appear under Meetings → Upcoming. Flip the toggle to send the bot.

## Questions

### How do I connect Google Calendar to Notemaker?
+Enable the Google Calendar API and add the redirect URI below. After connecting, upcoming meetings with a Zoom/Meet/Teams link appear under Meetings → Upcoming. Flip the toggle to send the bot.

### Is the Google Calendar integration free?
+The Free plan includes one integration of your choice. Pro and Business include all integrations.