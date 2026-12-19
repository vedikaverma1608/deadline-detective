# Deadline Detective 🕵️‍♀️

An academic command center that collects **assignment deadlines**, **exam dates**, **project updates**, **college announcements**, and **attendance records** — then generates a **prioritized action plan** and **75% attendance recovery/skip insights**.

## Run Locally

```bash
npm start
```

Open http://localhost:8080 in your browser.

Optional: set `GEMINI_API_KEY` to enable Gemini 2.5 Flash extraction (otherwise the built-in Smart Parser handles extraction automatically):

```bash
GEMINI_API_KEY=your_key_here npm start
```

## Deploy to Google Cloud Run

From your project folder (or Google Cloud Shell):

```bash
gcloud run deploy deadline-detective \
  --source . \
  --region us-central1 \
  --allow-unauthenticated
```

To enable Gemini 2.5 Flash on Cloud Run, add `--set-env-vars GEMINI_API_KEY=your_key_here`.
