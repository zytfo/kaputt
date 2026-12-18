# Kaputt demo script (about 4 minutes)

One line: **a resident snaps a photo, an AI agent files it with the right Vienna department,
chases them by letter and by phone until it is fixed, and records every step on a public
blockchain.** Sag's Wien takes complaints. Kaputt gets them fixed.

## Roles

| Who | Device | Opens |
|---|---|---|
| **Presenter** | phone (mirrored to the screen) | https://kaputt.wildpost.win (resident) |
| **Second resident** | phone | https://kaputt.wildpost.win |
| **Operator** | laptop on the projector | https://kaputt-admin.wildpost.win (Operator tab: map, live feed, **+7 days**) |
| **Department** (MA 28 staff) | laptop with a headset | backend `/voice-test` page, "department phone" |
| **Worker** | phone | https://kaputt.wildpost.win/worker |

On the venue Wi-Fi the `wildpost.win` addresses may not resolve (the venue DNS fails
for that domain). Use mobile data, Private DNS `dns.google`, or the
`kaputt-client.vercel.app` / `kaputt-admin.vercel.app` addresses.

## Before going on stage (10 minutes before)

- [ ] Backend running on the laptop, ngrok up: `GET /api/health` answers with `report_preview: true`.
- [ ] `GET /api/voice/status` answers with `show_and_tell: true` and `live_department_calls: true`.
- [ ] `GET /api/chain/departments` answers with `network: fuji` (the agent wallet has test AVAX).
- [ ] Admin: **Reset demo** (fresh seed data, clock back to today). The chain keeps the old
      records; that is fine and even a talking point ("nothing can be deleted").
- [ ] Props: something broken to photograph (a dented can, a "broken" bin sign), and the same
      object for the second resident. A second, "fixed" version for the after photo.
- [ ] Phones: location allowed, camera and microphone allowed for the site.
- [ ] Department laptop: `/voice-test` open, headset on, microphone allowed.
- [ ] Snowtrace tab ready: https://testnet.snowtrace.io/address/0x876a756B2C6c2e207631e6fC26B9b629392D5744

## The script

### 1. The problem (20 s)
"Vienna has Sag's Wien for complaints. You report a broken bench, and then nothing: no
idea who has it, no follow-up, no proof it was fixed. Kaputt is an agent that does the
chasing for you."

### 2. Report by photo (40 s)
Presenter takes a photo of the broken bin.
- The app shows up to three guesses of what is in the photo (preview). Pick one, send.
- On the projector the live feed shows: classified → routed to **MA 48** → German letter
  drafted → submitted. Open the report: the letter in German, the department, the due date.
- "The resident wrote one word. The agent knew which of Vienna's departments is in charge,
  and wrote the formal letter."

### 3. A neighbour reports the same thing (20 s)
Second resident photographs the same bin from where they stand.
- Their phone: "2 people already reported this. We added your voice."
- Feed: **duplicate merged, priority raised**. One report, two residents following it.

### 4. Show & tell: report by video call (40 s)
Presenter opens the video call and points the camera at a dark street lamp / a pothole sign.
- Percept-1 (Mazed) looks through the camera, asks at most one question, files the report
  itself, says goodbye and hangs up. A pin appears on the map.
- Optional: ask "What happened with my reports?" — it reads the status and any promised date.
- Speak English with the agent.

### 5. The department stays silent: +7 days (50 s)
Operator presses **+7 days** (say it: "we fast-forward a week").
- Feed: reminder letters to departments that have not reacted, then **Calling MA 28**.
- The department laptop shows the incoming call; the "MA 28 staff member" answers.
- The agent explains the pothole in two sentences and asks when it will be fixed.
  Answer: **"We'll fix it by Thursday."** The agent thanks, says goodbye and hangs up.
- Feed: `call_finished`, report **in progress, fix promised Thursday**. The resident's app
  shows it too.

### 6. A worker fixes it, the resident confirms (40 s)
Worker opens `/worker`, takes the job (**claim**), photographs the fixed spot (**proof**).
- The AI checks the before and after photos and gives its opinion.
- The resident gets "Was it fixed?" with the worker's photo → **Confirm**.
- Status **verified, Erledigt ✓**. (If the worker had not done it, the resident returns the job
  with a note and it goes back to the same worker.)

### 7. Proof on the blockchain (40 s)
- Open the report's on-chain trail (`/api/reports/{id}/chain`, or the badge if the app has it):
  filed, in progress, resolved, verified, each a transaction on **Avalanche Fuji**, and
  "not changed since it was filed". Click one into Snowtrace.
- Open the department stats (`/api/chain/departments`): **"MA 48 fixes in 8.7 days on average,
  MA 33 in 20"**, computed only from the public contract events. "Anyone can check this,
  not just us. The city cannot quietly delete a report or change a date."
- Privacy: on-chain there is only a fingerprint of the report and a 1 km area. No photo,
  no name, no exact location. GDPR-friendly.

### 8. Close (10 s)
"Sag's Wien takes complaints. **Kaputt gets them fixed.**"

## Say openly
- The department is simulated (a teammate answers the phone) and time was fast-forwarded.
- The blockchain is the Avalanche testnet (Fuji), the agent wallet is the only writer.
- The voice agent speaks English only.

## If something breaks
| Problem | Fallback |
|---|---|
| Photo preview is slow | Skip it: send the photo directly, the agent still classifies it. |
| Voice call does not connect | Skip step 4, or show a report filed by voice earlier (source `voice`). |
| The department call does not ring | The call is retried; press **+7 days** again, or show the reminder letters in the feed. |
| Chain trail still "being recorded" | Wait 5 s (one block), or show an older report's trail. |
| Venue Wi-Fi down | Phones on mobile data; the backend laptop on a phone hotspot (ngrok keeps the same URL). |
| A wrong classification | Operator re-routes it in the admin; mention the human stays in the loop. |

## Not built yet (do not promise on stage)
- The department phone inside the admin app (use `/voice-test`).
- On-chain badge and the department stats page in the apps (show the API / Snowtrace).
- Manual merge button in the admin (the endpoint exists).
- GRAETZL rewards (pitch only: "next, residents earn tokens when a fix is verified").
