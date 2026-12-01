# Tour-de-me

**BUS 43120 — Building an AI Company · Group 1 MVP**
Art Kumthekar · Elisa Razzera Gajardo · Jonathan Schneider · Ron Birman · Vincent Giacalone II

An AI audio walking guide. Tell it where you are, how long you have and what
you are interested in, and it builds a walking tour and narrates each stop —
from sources it will show you, and it says so plainly when it does not know.

The app is designed as a phone app, so it is drawn inside a phone frame. The
panel on the right is not part of the product: it is an inspection panel that
shows every captured signal, every AI request and its cost as they happen.

---

## How to test it

**Allow location when the browser asks.** Everything downstream depends on a
real position. If you decline, the app says so and falls back to a fixed
Chicago start — it still works, but you will be testing the weaker path.

### The two-minute version

1. **Continue as guest** — no account needed.
2. Confirm the location it found.
3. On the preferences screen, change **two things only**: how long you have,
   and one or two interest chips. Tap **Start my tour**.
4. Read the confirmation screen, then **Confirm and build my tour**.
5. The route appears — stops in order, walking times, categories, opening
   hours. Try removing a stop or reordering one. Then **Start the walk**.
6. At the first stop the story is written live. **This takes 12–17 seconds**
   — it is a real API call to Claude Opus 5.5, not a canned response.
7. Tap **Sources** to see the exact article the story came from.
8. Tap **Ask a question** and try one of the suggested questions.
9. Then ask **"what time does it open?"** — this is the behaviour we most
   want you to see. The question is never sent to the model at all.

### What to try if you want to break it

- Ask something the sources cannot answer (*"who was the architect's wife?"*).
  It should say so rather than guess. This is the design decision the whole
  product is built around.
- **Plan a trip** → type any city in the world → it proposes a neighbourhood
  per day, each one geocoded to prove it exists before you are shown it.
  *Known issue: Wikipedia rate-limits us during the lookups a trip plan makes,
  so a three-day plan sometimes returns two days. It tells you it fell short
  rather than quietly giving you less.*
- Press **Shorter**, **Deeper** or one of the **Focus on…** chips to see the
  same material retold at a different length or angle.

---

## What is real and what is not

| | |
|---|---|
| **Real** | Your GPS position, named via OpenStreetMap / Nominatim |
| **Real** | Which stops exist and where — Wikipedia geosearch, live |
| **Real** | The facts narrated — Wikipedia article extracts for that stop |
| **Real** | Every word of narration and every answer — Claude Opus 5.5, live |
| **Real** | Route order, distances and walking times — arithmetic, no model |
| **Simulated** | Opening hours and open/closed status — illustrative, and deliberately never shown to the AI |
| **Simulated** | 29 hand-written Chicago stops, used only within 2.5 km of the Loop |
| **Not built** | Accounts, persistence, audio playback. Refreshing resets everything. |

**No AI is involved in finding, choosing or ordering stops.** That is all real
data and arithmetic — which is why a hallucination cannot send you down the
wrong street. Claude's only job is writing the story at each stop and
answering questions, both strictly from verified passages.

Nothing is fine-tuned. The grounding is the product.

---

## Notes

- Captured feedback is shown on screen as it happens and is **not stored** —
  this is a prototype of the loop, not a database.
- The server holds a daily call cap so a public URL cannot run up a bill.
  If narration stops working and says the cap is reached, that is the guard,
  not a crash.
- Full developer documentation is in `README-developer.md` in this repository.

Place data from OpenStreetMap contributors and Wikipedia (CC BY-SA).
