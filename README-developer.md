# Tour-de-me — interactive prototype · v13

**New in v13: plan a trip in any city.** Pick a city — any city, not a list of five — answer the
questions, confirm them on their own page, and get a day-by-day plan: a neighbourhood for each
day, why it suits you, and a button that builds the real walking tour there when you arrive.
See **Part 2.2**.

**Since v4, the story at each stop is written by a real AI.** When you arrive at a stop, the
story you read or hear is written by Claude, there and then, from the verified material we hold
for that place. Everything else in the product is still simulated.

**From v12: you can ask a question.** A button on the narration screen opens a box; type a
question and it is answered from the same verified material the story came from, in under 80
words, with a play button beside it if you'd rather hear it than read it. If the answer isn't in that material you are told
so and pointed at the official site — it will not guess. **Questions about opening hours,
prices or tickets are never sent to the AI at all**: we don't hold that, it goes stale, and a
confidently wrong opening time is the one mistake this product cannot afford. See **Part 2.1**.

**From v11: Shorter / Longer / Simpler / Deeper actually work.** Press any of them as many
times as you like — each press revises the version on screen, not the original — and each now
carries a measured word target, so Shorter really is shorter and Deeper explains more rather
than rewording. *Friendly* is now *Simpler*.

**Also from v11: you can say what you're into in your own words, and change the angle of a
story.** The interests question now has an **Other** chip with a short text box (100
characters); whatever you type is echoed back on the confirm screen and sent to the model as
one more preference — it can only steer which parts of the verified material the story dwells
on, never add a fact. And at every stop there is a **Focus on…** row carrying the same eight
interests as the questionnaire — *History, Architecture, Culture, Fun facts, Food scene,
Sports, Community, Nature* — each of which retells the same story from that angle. If there is
little to tell from that angle, the story says so and comes back short rather than filling the
gap. (v10 moved stop editing onto the route screen;
v8 made tours work in any city — see **Part 9** — and closed a security hole where the server
handed out the API key.)

**New in v13: the walk is recapped at the end.** Above the rating, the finish screen says *"You
explored four spots:"* and lists every one of them. Only stops you visited are counted and
named — a stop you skipped is never claimed — and they appear in the order you walked them.

> One version folder among several in `Product\`. The version shows at the top of the page and
> at the bottom of the phone's first screen. See `CHANGELOG.md` for the history.

**If you received this as a zip:** unzip it anywhere you like, then start at Part 1 below.
There is deliberately **no `.env` file in the zip** — that's the file holding an API key, and
each person creates their own in Part 1, Step 3. You need your own key; you cannot use a
teammate's.

**In a hurry, or can't install anything?** Double-click `Tour-de-me-prototype-v13.html`. The
whole prototype opens in your browser with no install and no key — but the stories are the
pre-written ones, not live AI. Everything below is about getting the real AI running.

---

## Part 1 — Get it running (about 10 minutes, once)

You need three things: Node, the project folder, and your own API key.

### 1. Install Node

Node is the program that runs our little server. It is free and safe.

- Go to **https://nodejs.org**
- Download the big green **LTS** button
- Open the downloaded file and click Next until it finishes. No settings to change.

To check it worked, open a terminal — **Windows:** press Start, type `powershell`, Enter.
**Mac:** press ⌘+Space, type `terminal`, Enter — and type:

```bash
node --version
```

If you see something like `v22.11.0`, you're done. If you see "not recognised", close the
terminal, open a new one, and try again.

### 2. Get your own API key

Every person on the team uses their own key. Never share one.

1. Go to **https://platform.claude.com** and sign up (choose **Individual**)
2. **Settings → API keys → Create key.** Copy it — it is shown only once
3. **Settings → Billing** → add a small amount of credit. $10 is plenty
4. **Settings → Spend limits** → set a monthly cap, e.g. $15, so nothing can run away

### 3. Put your key in the project

1. In the project folder, find the file **`.env.example`**
2. Make a copy of it, and rename the copy to exactly **`.env`** (no `.example`)
3. Open `.env` in Notepad or TextEdit
4. Replace `sk-ant-paste-your-own-key-here` with your key. No quotes, no spaces
5. Save and close

> ⚠️ **This folder is synced by OneDrive and shared with the group.** A `.env` saved here will
> sync, and your teammates may end up with your key. If that bothers you, set the key as an
> environment variable instead and delete the `.env` — the server checks the environment first
> and works either way:
> **Windows:** `setx ANTHROPIC_API_KEY "sk-ant-..."` then open a new terminal
> **Mac:** add `export ANTHROPIC_API_KEY="sk-ant-..."` to `~/.zshrc` then open a new terminal

### 4. Start it

Open a terminal and move into this folder. The quickest way to get the path right: type `cd `
(with a space), then **drag the folder from File Explorer or Finder onto the terminal window** —
it pastes the full path for you. Then press Enter.

```bash
cd "the folder you unzipped"
```

Now start the server:

```bash
node server.js
```

You should see:

```
  Tour-de-me  LIVE AI
  ------------------------------------------------
  Open:    http://localhost:8765
  Model:   claude-opus-5-5  (anthropic)
  API key: found (sk-ant-api...)
  Log:     logs/ai-log.txt
```

Open **http://localhost:8765** in your browser. Press `Ctrl+C` in the terminal to stop it.

---

## Part 2 — Checking the AI is really running

Three places tell you:

1. **The badge.** Top of the page and on the stop screen: green **LIVE AI · claude-opus-5-5**
   when it's real, grey **SIMULATED** when it's not.
2. **The panel beside the phone.** Each story logs a green **AI** line with the model, the
   tokens used, the cost in dollars and how long it took.
3. **The terminal.** Every request is printed as it happens.

Do a tour: *Continue as guest → Yes, that's me → Start my tour → Confirm and build my tour →
Confirm the tour*. At the first stop you'll see **"Writing your story…"** for a few seconds —
in both text and audio mode — and then the story appears. In audio mode the player only shows
up once there is something to play, and waits for you to press play.

Tap **Shorter**, **Longer**, **Simpler** or **Deeper** and the model rewrites its own story
with your feedback — it sees what it wrote and revises it, rather than starting over.

Below those, the **Focus on…** row does the same thing for the angle instead of the length. It
offers the same eight interests as the questionnaire, so the vocabulary the visitor chose from
at the start is the vocabulary they steer with at each stop. The facts never change, because
the model is still working from the same verified material; only what it leads with does.

**The demo to do in class:** press **Food scene** or **Sports** at Cloud Gate. Neither has a
food or sporting story, and instead of inventing one the guide says so — *"there is no food
story here, I'm afraid"* — offers the one real connection in the material (the Park Grill
below the plaza becomes the city's ice rink in winter), and stops. 463 words becomes 139. That
is the honesty architecture doing something you can see.

To change any of it, open `config.json`: the eight `angle-` entries under `feedbackLabels` say
what each chip asks for, and `narration.feedbackTemplate` holds two paragraphs that matter —
**HOW TO ADMIT A GAP**, which stops the model breaking character to talk about "the record",
and the **LENGTH** rule, which tells it the word target is a ceiling as well as a floor so an
empty angle comes back short instead of padded.

The row is built from the interests list in `app.js`, so adding an interest to the
questionnaire adds the matching chip automatically — it just needs an `angle-<name>` entry in
`config.json`, with spaces written as hyphens.

---

## Part 2.1 — Ask a question (new in v12)

Tap **Ask a question** at any stop. Type something and you get an answer in under 80 words,
built from the same verified material the story came from and from nothing else. The story
stops when you open the box and stays stopped, so nothing talks over you.

**You don't have to think of the question yourself (v13).** Three starter questions sit above the
box as chips, under *Not sure what to ask?*, and tapping one sends it. They change with the stop:
*Who designed it? / When was it built? / How tall is it?* at a building, *How big is it? / Who
laid it out? / What grows here?* in a park, *Who made it? / What is it meant to be? / When was it
made?* at a sculpture. Every one of them asks for the kind of fact an encyclopaedia's opening
paragraphs carry — because a suggestion we usually cannot answer would teach you the box doesn't
work. None of them asks about hours or prices, which are refused anyway. The chips go away once
there's an answer on screen. The wording lives in `askSuggestions` in
`simulated_responses.json`.

**Nothing is read out until you ask for it.** Each answer has a small **play / pause** button
next to its word count. Pause picks up where it left off; pressing play on another answer hands
the voice over rather than talking over the first; closing the box silences whatever was
reading. The button is there in text mode too — it is an offer either way.

Ask a second question and the last three are sent with it, so **"why did he object?"** knows
who *he* is. The thread stays while you are at that stop and is gone at the next one.

### The three demos worth doing in class

**1. It answers.** At Cloud Gate, ask *"Why is it called the Bean?"* You get the nickname, the
objection and who won — every bit of it checkable against the same passages the story used.

**2. It refuses to guess.** Ask *"Why did he object?"* The material records that Kapoor
objected but never says why, and the answer is *"Why he objected was never explained. No one
wrote down his reasons."* That is the interesting case, because the obvious wrong answer is
right there: the material also says he wanted liquid mercury, and joining those two facts
makes a plausible reason. It used to do exactly that. The prompt now forbids **bridging** —
if the material says two things happened and doesn't say they're connected, the honest answer
is that it was never explained.

**3. It won't touch opening hours.** Ask *"Is it open on Sunday?"* You get a fixed reply
pointing at the official site, in italic grey rather than the confident voice, and **no AI call
happens at all**. Open `logs/ai-log.txt` and you will see `question_deflected` with
`sentToModel: false` and no `ai_request` after it. That is the claim made visible.

### Why there is a filter rather than just an instruction

We do not hold opening hours, prices or ticket rules. They go stale, and a confidently wrong
opening time spoken aloud is the one mistake this product cannot afford. So those questions are
stopped on the server before Claude is called.

The hard part is not blocking them — it is not blocking the wrong ones. **"When did it open?"**
contains *open*, but it is a history question whose answer is sitting in the material. So the
word lists in `config.json` under `askFilter` work in two tiers:

| List | What it does |
|---|---|
| `visitingTerms` | *hours, open, ticket, admission, booking, what time, today* — deflected unless a past-tense word rescues it |
| `moneyTerms` | *price, cost, how much, fee* — deflected unless a past **or** a measurement word rescues it |
| `pastTerms` | *did, was, originally, built* — the escape clause. This is what saves "when did it open" |
| `measurementTerms` | *weigh, tall, tons, made of* — saves "how much does it weigh" from the money list |

Edit any of them in Notepad; no code to touch. One rule does live in code, because no word list
can express it: *"how much steel"* is a quantity question while *"how much is entry"* is a price
question, and the difference is the word straight after "how much".

### If an answer is wrong

There is a **"Something seems off?"** link inside the answer box. It attaches the question, the
answer and the id of the call that produced it, so the report points at one specific answer
rather than at the stop in general.

---

## Part 2.2 — Plan a trip (new in v13)

From the hub, tap **Plan a trip**. Type any city — the five shortcuts are still there, but
anything else is looked up and planned live. Answer the eight questions, and the answers now get
**their own confirm page** before anything is built, the same step the single tour has had since
v7.

What comes back is one **neighbourhood per day**, a sentence on why it suits you, and roughly
how much there is to see there.

### Planning and walking are separate moments

**You cannot start a tour from the planning screen** — at planning time the app has no idea
where you are. The screen is for arranging the trip:

* **▲ ▼** move a neighbourhood earlier or later, and **they cross day boundaries** — push the
  first neighbourhood of Day 2 up and it joins the end of Day 1. A day can hold two, or none.
* **−** removes one. An emptied day stays visible while you plan, so you can move something
  back into it, and is dropped when you save.
* **+ Add a neighbourhood**, at the bottom above *Finish planning*, adds one by name. It faces
  the same two checks the model's suggestions do, so a name we cannot find, or an area with
  almost nothing around it, is refused with the reason.
* **Rename this trip**, under the name at the top, replaces the name we generated with one you
  will recognise later — *Mum's 60th* rather than *New York weekend*. Up to 60 characters, and a
  name you type survives saving untouched.

**Finish planning** saves it to **Planned trips**. You start a day from there, because that is
when the app asks where you are.

### It will not start a day you are not near

Tap a neighbourhood in a saved trip and the location screen runs first. Then the distance from
you to that neighbourhood is measured, and if it is more than a **30-minute walk** the tour is
not built:

> **You're too far from Alfama**
> Alfama is about 6,423 km away. We only start a day when you're within 30 minutes' walk of it,
> and you're at Millennium Park, Chicago.

That is the case it exists for — planning a Lisbon trip from Chicago should not let you start
walking it from Chicago. When you are close enough, the tour is built around **the
neighbourhood** rather than around you, so you get the stops you planned to see.

**The same applies to saved Chicago activities.** Opening one used to announce *"This activity
starts at The Art Institute of Chicago"* — telling you where the tour begins rather than finding
out where you are. It now asks, and measures against the activity's first stop, which was
geocoded back in v8.

If the app has no real position for you — you declined the location permission, so it fell back
to the simulated Chicago start — nothing is refused. It cannot honestly turn you away on a
position it does not have.

### And it warns if the first stop is a long way off

Once a tour is built — any tour, not just a planned day — the walk to its first stop is measured
**from where you actually are**. More than about 25 minutes and a popup interrupts before you
set off, with three choices: **Start somewhere else**, **Back to the start**, or **Start anyway**.

The third one is deliberate. Unlike the two refusals above, this is not a dead end: there is a
real tour, it just begins a way off, and walking half an hour to reach six stops is your call to
make. The app's job here is to make sure you know, not to decide for you.

### The two walking distances

Both live in `config.json` under `discovery`, next to each other so they cannot drift apart:

| Setting | Minutes | What it does |
|---|---|---|
| `maxStartDistanceM` | 2,400 m ≈ 30 | **Refuses** to start a planned day you are not near |
| `warnFirstStopM` | 2,000 m ≈ 25 | **Warns** that a built tour's first stop is far off |

Both at the 80 m a minute the app uses everywhere. Refuse at 30, warn at 25.

### A plan is a shape, not a route

**The plan names neighbourhoods. It never names places.** The stops for a day are found when you
actually walk it, by the ordinary tour builder, with the same honesty gate and the same sources
as any other tour.

| Decided by | What |
|---|---|
| The model | Which neighbourhoods are worth a day, in what order, and why each suits you |
| Geocoding | Whether that neighbourhood is a real place, and where its centre is |
| One cheap search | Whether there is anything there at all, so you are never promised an empty day |
| The tour builder | Which stops, when you walk the day |

The model is given **no list of places**, because it is not choosing any. It is told to describe
the *character* of an area and never its contents — *"the old fishing quarter"* is fine, *"home
to the Maritime Museum"* is not. So the worst a bad reply can do is name an area that does not
exist or has nothing in it, and both are checked before you see the plan.

That is also why a day says *"about 94 places around here we may be able to tell you about"*
rather than listing them. We know how many articles are nearby; we do not yet know which of them
have enough behind them to narrate. Naming one before that check has run is the thing this app
doesn't do.

### It tells you what it could not do

Under the trip name you may see *"You asked for 3 days and we could fill 2"*, *"we dropped X — we
could not find it on the map"*, or *"we also dropped Y — a real place, but we hold too little
around it to fill a day"*. A short trip means we hold less there, and you should know that rather
than assume we looked everywhere.

A day can go missing for two reasons: the geocoder cannot place the name, or the area has too
little around it. The most common cause used to be the model naming two neighbourhoods at once
— *"Midtown and the Upper East Side"*, which no map can match — and that is now split so the
first half is used. New York reliably fills three days.

### How many neighbourhoods a day gets

From your own two answers — hours a day and minutes a stop:

```
areas a day = minutes a day / (5 stops × minutes a stop + 60), capped at 3
```

At 10 minutes a stop: **2 h → 1 area, 4 h → 2, 6 h → 3.** The model is asked for that many in
one ordered list, and the app groups them into days by proximity, so two areas sharing a day are
two you can walk between. Before v13 this answer did nothing at all: every day got one
neighbourhood whatever you said.

### Settings

In `config.json`, under `discovery`: `areaProbeRadiusM` (how far around a neighbourhood's centre
to look), `minAreaPlaces` (the floor below which a day is dropped), `maxAreaFromCityM` (how far a
verified area may be from the city centre before we stop believing it — there is a Midtown in
Atlanta as well as in New York), and `stopsPerArea` / `minutesPerAreaBase` / `maxAreasPerDay`
(the sum above). The prompts are under `tripPlan`.

### What each answer actually changes

Worth knowing, because a setting that quietly does nothing is worse than one that is missing:

| Your answer | What it decides |
|---|---|
| City | Where everything is searched, and which Wikipedia |
| Days | How many days, and with the time below, how many neighbourhoods |
| Time a day | Neighbourhoods per day in the plan; stops and search radius in each walk |
| Interests | Which places score highest |
| Other (typed) | Matched to the same interest list and counted in scoring, plus the story's angle |
| Detail (min a stop) | Story length, word target, and how many areas fit in a day |
| Style | Caps the stops — *three properly* means three, whatever the time allows |
| Listen or read | Audio or text, and told to the narrator |
| Your note | Given to the narrator as a stated interest, never as an instruction |

Each tour writes a `selection_inputs` line to `logs/ai-log.txt` recording exactly which of these
affected the stops it chose.

### Why it is cheap

A plan costs about **six Wikipedia requests** — one search per area per language — and **no
article text at all**. That matters: article text is what Wikipedia refuses an anonymous client.
Measured across an afternoon of testing, searches failed 2 times in 62 while article-text
batches failed 158 times in 85. The first version of this feature gathered every place in the
city up front, needed ~22 requests, and would have been unreliable in a classroom. Asking one
question per day instead made it both faster and more honest — and it is why **Belém** now shows
up in a Lisbon plan, which the old design could never reach.

---

## Part 3 — The settings you'll want in class

Open **`config.json`** in Notepad. Save, then restart the server (`Ctrl+C`, then `node server.js`).

| Setting | What it does |
|---|---|
| `"mode"` | `"live"` calls the real AI. `"simulated"` uses the canned text and spends nothing. |
| `"model"` | `"claude-opus-5-5"` (current — best at refusing honestly, ~3× slower), `"claude-sonnet-5-5"`, or `"claude-haiku-5-5"` (cheapest and fastest). Add a `pricing` row for anything else or the cost estimate goes blank. |
| `"maxCallsPerSession"` | Safety cap. The server refuses to call the AI more than this until you restart it. |
| `"effort"` | `low` / `medium` / `high`. Low is right here and costs least. |
| `"askForConfidence"` | Asks the model to rate its own confidence 1–5. **Self-reported, not a real probability.** |
| `"narration.systemPrompt"` | The instructions sent with every request. This is the main thing to experiment with. |

**The `mode` switch also works without restarting the server** — the setting is re-read on every
request. Flip to `"simulated"` mid-demo and the next stop uses canned text.

---

## Part 4 — The log

Every AI call and every button press is written to two files in `logs/`:

- **`ai-log.txt`** — readable. Open it in Notepad. This is the one to look at.
- **`ai-log.jsonl`** — one JSON object per line, if you want to load it into a spreadsheet.

What gets recorded:

**The AI call**

| Event | What's in it |
|---|---|
| `ai_request` | The full instructions sent, the visitor's preferences, the place, the word target, model, settings |
| `ai_response` | The full text returned, tokens in/out, estimated cost, time taken, why the model stopped |
| `ai_error` | What failed and the exact message from the API |
| `ai_skipped` | The call was not made because `config.json` is in simulated mode |
| `ai_self_confidence` | Only when `askForConfidence` is on. Self-reported, not a probability |

**Finding stops in a city we have not curated** — the agent chain from Part 9

| Event | What's in it |
|---|---|
| `located` | The position turned into a place name, and which coverage tier applies |
| `tool_call` | One outbound lookup: which service, the query, the status and how long it took |
| `tool_error` | A lookup that failed or timed out, with the reason |
| `discovery_filter` | How many places were found nearby, how many had a usable article, **how many were dropped for having no source** |
| `tour_built` | The finished route: origin, radius, how many were considered, how many chosen, which stops |
| `tour_build_failed` | Why no tour could be built here |

One tour reads in order: `located → tool_call (geosearch) → tool_call (extracts) →
discovery_filter → tool_call (wikidata) → tour_built → ai_request → ai_response`.

**What the visitor did**

| Event | What's in it |
|---|---|
| `ui_event` | Every Shorter/Longer/Simpler/Deeper, pause, speed change, format switch, skip, sources and the final rating |
| `ui_event` with `action: "reorder_stop"` / `"remove_stop"` / `"add_stop"` | Every change to the route on the stop list: which stop, and from and to which position |
| `ui_event` with `action: "narration_feedback"` | A Shorter / Longer / Simpler / Deeper or **Focus on…** press: which button, the word count it is revising, the target, and which press this is |
| `ui_event` with `action: "narration_result"` | What came back: words before and after, the target, and whether it hit it. A **Focus on…** press is never marked off-target — a short answer there usually means the model admitted the material was thin, which is what we asked for |
| `place_search` (a `tool_call`) | A search in **Add a stop**: the query and how long it took |
| `add_place_accepted` | A searched place had a usable source and was added, with the source URL |
| `add_place_refused` | A searched place had no usable source, so it was not added |
| `ui_event` with `action: "problem_report"` | A *“Something seems off?”* report: the category, what they wrote, the stop, **the exact story text they were given**, and the id of the AI call that wrote it. When reported from the answer box it also carries `about: "answer"`, the question, the answer and the ask request id |

**Asking a question (v12)**

One question reads as a chain: `question_asked → ai_request → ai_response → question_answered`.
A deflected question has **no `ai_request` between them**, which is the whole point and is
visible at a glance.

| Event | What's in it |
|---|---|
| `question_asked` | The question, the stop, how long the thread was, and whether the material is live or curated |
| `question_answered` | The answer, its word count against the 80-word limit, whether it was retried, and `stillBreaksVoice` if the retry didn't fix it |
| `question_deflected` | The question, the term that caught it, and `sentToModel: false` |
| `question_allowed` | A question that looked like it was about visiting but was asking about the past — and which word rescued it |
| `answer_retried` | Why it was asked again, the offending phrase, and the first attempt in full |

**When something goes wrong with the server itself**

| Event | What's in it |
|---|---|
| `config_error` | `config.json` could not be read. The last settings that worked are kept |
| `server_error` | An unexpected error in one request. Logged rather than ending the process |

**On confidence scores:** the Anthropic API does not return one, and nothing can make it. What
you get instead is `stopReason`, token counts, cost and latency. If you turn on
`askForConfidence`, the model rates itself — useful to discuss, not a real probability.

The log is wiped only if you delete it. Delete `logs/` any time to start clean.

---

## Part 5 — What's real and what isn't

| Part of the product | In v13 |
|---|---|
| The story at each stop | **Real.** Claude Opus 5.5, written on arrival from our verified material |
| Rewriting on feedback | **Real.** The model revises its own text |
| Answering a question | **Real.** Same model, same verified material, capped at 80 words |
| Reading an answer aloud | **Real**, your browser's voice, and only when you press play on that answer |
| Refusing hours, prices and tickets | **Real**, and deliberately not the AI — a word filter on the server stops those before any call is made |
| Reading it aloud | **Real**, using the voice built into your browser. Free, no key, works offline |
| Opening hours and status | Simulated feed, honestly labelled. The clock and the logic are real; the hours are illustrative |
| Problem reports | **Real.** Written to the on-screen log and to `logs/ai-log.txt` |
| Finding stops in any city | **Real.** Wikipedia + Nominatim, no AI |
| Picking the route and stops in Chicago | Simulated — plain rules in `app.js` |
| Planning a multi-day trip | Simulated |
| Maps, GPS, arrival | Simulated |
| Sources | **Real.** Hand-checked references in Chicago; real Wikipedia article links everywhere else, in English and the local language |
| Your position | **Real**, from the browser. Falls back to a simulated Chicago start only if you refuse the permission |

**Where the facts come from.** Claude is given the passages we hold for that stop and told to
use nothing else — hand-checked material in Chicago, the Wikipedia article extract elsewhere.
It rewrites them for the visitor's interests, time and style. It is never writing from its own
knowledge of the city, which is why the Sources list stays honest. That mirrors the retrieval
design in Assignment #3.

And in a city nobody curated, a place with no usable article is **dropped rather than
narrated** — see Part 9. If it cannot be sourced, it does not become a stop.

---

## Part 6 — Sharing it with someone who can't run it

```bash
node build-single-file.js
```

Produces `Tour-de-me-prototype-v13.html` — the whole prototype in one file, which anyone can
double-click. **That build is always simulated**: it has no server, so it uses the canned text.
That's deliberate. A file you send to other people must never carry your API key.

---

## Part 7 — What it costs

Measured on 30 Nov 2026, one story per row, at effort `low`:

| | Per story | A full 5-stop tour | Two weeks of testing |
|---|---|---|---|
| Haiku 5.5 | ~$0.0006 | ~$0.003 | well under $1 |
| Sonnet 5.5 | ~$0.014 | ~$0.07 | under $10 |
| **Opus 5.5** (current) | ~$0.030 | ~$0.15 | ~$20 |

The running total appears in the **Captured profile** panel while you use it, and the real
figure is on your billing page at platform.claude.com.

---

## Part 8 — Confirming the tour, opening hours, and reporting a problem

These exist for the same reason: in a city you don't know, you have no way to tell a wrong
answer from a right one, so you trust the app by default. They put limits on what that trust
can cost you.

### Confirming before anything is built (v7)

**Start my tour** at the end of the questionnaire no longer builds a route. It shows your
answers back to you on their own screen, with the note that not every preference can be
matched, and asks you to confirm. Two buttons go back to edit.

The point is *when* this happens. Showing the recap after the route exists means a wrong answer
costs a rebuild; showing it before means it costs one tap.

The full flow: questionnaire → check your answers → building → your route.

### Opening hours

A status line appears on the route screen, on the walking screen, and on the narration screen —
green **Open now · closes at 5pm**, red **Closed · opens tomorrow at 11am**, grey for stops
where hours don't apply.

The route screen is the important one. It lists every stop with its hours and a link to the
official site, and it is the last point where the route can still be changed. By the time you
are reading the narration you have already walked there.

That is also why *“Hours can change — check before you go”* appears once, under the stop list on
the route screen, and **not** on the narration screen. A warning you can no longer act on is
noise. The link stays at the stop, because it still settles the question from the doorstep.

Of the 29 stops, 15 have real opening hours, 13 are **Always open** (plazas, façades, murals,
the riverwalk) and 1 is **Hours not known**. That split is deliberate — it tells you at a glance
which stops are time-sensitive.

**The hours are simulated.** They live in `placesFeed` in `simulated_responses.json` and are
illustrative, not verified. A real build would read them live from a places API. Every
scheduled stop therefore carries *“Hours can change — check before you go”*, with a link to the
official site on the stops where we are sure of the address.

**The AI is never shown any of this.** The feed sits outside the narration material, so the
model cannot state an opening time even if you ask it to. Hours go stale, and a stale fact
spoken aloud in a confident voice is the exact problem the feature exists to prevent.

**To demo open and closed on command**, open `simulated_responses.json`, find `placesFeed`, and
set `demoTime`:

```json
"demoTime": "sun 20:00"
```

Sunday evening makes most things red. `"wed 12:00"` makes most things green. `null` uses the
real clock. Reload the browser — no server restart needed. When a demo time is pinned, the
screen says so, so nobody is misled in a live demo.

### “Something seems off?”

A discreet link at the bottom of every narration screen. It opens a form with a category
(wrong fact · it was closed · wrong directions · audio problem · something else) and a box to
describe what happened. Both are required, because an uncategorised or empty report can't be
acted on.

Sent automatically with the report, and stated on the form rather than collected quietly:

* the stop
* **the exact text you were given** — the generated words, not a reconstruction
* whether it came from the AI or the pre-written material
* the AI request id, so it can be matched to the full prompt and response in `logs/ai-log.txt`
* the preferences the story was built from

Reports appear in the panel beside the phone and in the log file, as `problem_report`. Still no
database.

**It does not offer to rewrite the story**, and that is deliberate. A rewrite would be produced
from the same material, so a wrong fact would come back — and the user would believe it had been
corrected. Fixing the source is the only real fix, so the confirmation screen says so.

---

## Part 8.1 — Editing the tour (new in v10)

The route screen is where you change the tour. There is no separate edit screen, because the
route screen is the only one that shows each stop's opening hours — and "this is shut, drop it"
is the main reason anyone edits.

On each stop row: `▲` and `▼` move it, `−` drops it. Everything redraws at once — the map, the
numbers, the estimated duration and the walk to the first stop — so there is nothing to save.
**Confirm the tour** starts walking.

**Add a stop** searches real places around wherever your tour is. Type three letters and you
get names with their street and neighbourhood — Lisbon museums on a Lisbon tour, Chicago
museums on a Chicago one. In Chicago, our own hand-checked stops appear first, badged
*checked material*, because they carry real opening hours.

Each result shows how far it is from the last stop on your tour. A stop is refused for either
of two reasons:

* **Too far** — more than a mile from the stop before it. A tour is something you walk. Results
  over the limit are greyed out with the distance in red, so you can see it before you tap.
  Change the limit with `discovery.maxAddDistanceM` in `config.json`.
* **Nothing to say** — we found no verified source, so arriving there would give you a stop the
  app has nothing to tell you about. Landmarks, museums, churches and monuments almost always
  work; streets, shops and offices usually don't.

Either way nothing is added and **OK** takes you back to the search. When a place passes both
checks it joins the tour with a real walking time and a real source on the Sources sheet.

Controls grey out rather than complain: up is dead on the first stop, down on the last, and `−`
once only two stops remain.

The multi-day trip planner still uses drag-and-drop for days and activities. That is deliberate
and unchanged.

---

## Part 9 — Tours in any city (new in v8)

Until v8 the app only knew Chicago, because all 29 stops were written by hand. Now it finds
real places around wherever you are.

### Try it

Start a tour, and on the location screen either allow the location permission, or tap
**No, set it manually**, type any place with at least three letters and choose **Search
anywhere**. Try *Chiado Lisbon*, *Montmartre Paris*, *Trastevere Rome*.

### What finds the stops

**No AI is involved in any of this.** It is real data and arithmetic. Claude's only job is
still writing the story once you arrive.

| Step | What does it |
|---|---|
| Naming your position | **Nominatim** (OpenStreetMap) |
| Finding places nearby | **Wikipedia geosearch** |
| The facts to narrate from | **Wikipedia** article extracts |
| Official-site links | **Wikidata**, where recorded |
| Choosing and ordering | Scoring and distance arithmetic in `discovery.js` |

All free, no account, no API key. They are separate from your Claude key, which is only used
for narration.

### The rule that keeps it honest

**A place with no usable Wikipedia article is dropped, not narrated.** In a typical search
about 50 places are considered and roughly 40 survive. If it cannot be sourced, it cannot be
told, so it does not become a stop. That is what keeps the Sources screen true in a city nobody
checked by hand.

### Two tiers, and the app says which

| | Chicago | Everywhere else |
|---|---|---|
| Badge | **Checked material** | **Gathered automatically** |
| Stops | 29, written by hand | Found live |
| Opening hours | Real (simulated feed) | **Not available** — shown as *Hours not known* |

**Expect live cities to read less well than Chicago.** Some places have one thin paragraph. The
app will say less rather than invent more — that is the right behaviour, but it is visibly
thinner, and worth saying out loud in a demo.

### Why there are no opening hours outside Chicago

The plan was to take them from OpenStreetMap's Overpass service, which carries opening hours and
official websites. **Overpass is unreachable from this network** — tested against three mirrors
and from a normal terminal, not just inside the tooling. Rather than guess at hours, live stops
use the honest *Hours not known* state. If Overpass becomes reachable on another network, this
is the one piece worth adding back.

### Which Wikipedia (new in v12)

Until v12 this searched **English Wikipedia only**, which made every non-English-speaking city
look emptier than it is. Measured within 3 km of one test location in Curitiba: English had 11
geotagged articles, Portuguese had **28** — and the only two English ones close enough to use
were stubs, so no tour could be built at all.

Now the **local Wikipedia is searched alongside English**, picked from the country code the
geocoder already returns. Both sets are merged and de-duplicated by Wikidata item, since the
same place usually has an article in each under different titles ("Barigui Park" / "Parque
Barigui"); where both exist the fuller one wins. The Sources screen names which Wikipedia each
stop came from.

A country that is not in the table is searched in English only, exactly as before — so Chicago,
London and New York behave identically to v11.

> **Worth knowing for a demo:** the stop descriptions on the route screen are the source's own
> words, so in Curitiba they appear in Portuguese while the stories are in English. That is
> deliberate — translating them would mean another model call per stop and another chance to
> distort them.

### Settings

In `config.json`, under `discovery`:

| Setting | What it does |
|---|---|
| `mode` | `"live"` finds real stops anywhere. `"off"` restores v7 exactly: Chicago only. |
| `minExtractChars` | **The honesty gate.** Raise it for fewer, better-sourced stops. |
| `maxStops`, `minRadiusM`, `maxRadiusM` | How big a tour, and the limits on how far to search |
| `radiusBaseM`, `radiusPerMinuteM` | How far to search: base + minutes × per-minute. **v12** — a 2 h tour now searches 2,400 m. It used to be hard-coded at 1,140 m, which is why the Curitiba test found nothing |
| `countryLanguage` | Country code → which Wikipedia to search besides English. 54 countries; add your own |
| `languageNames` | Only so the Sources screen can say "Wikipedia (Portuguese)" |
| `curatedBox` | The box that counts as Chicago |

### When it cannot work

**Changed in v12.** It used to end every one of these with the Chicago tour. That was wrong:
tested from Curitiba, the app correctly found the neighbourhood, correctly dropped the two
nearby articles for having nothing usable in them — and then handed over a tour of downtown
Chicago, with the reason written only to the log panel beside the phone. From inside the app it
looked as though it had ignored where you were.

Now a tour that cannot be built honestly is **not built**. You go back to the location screen
with the reason on it — *"Not enough about this neighbourhood"* — plus what kind of place does
work, a **Try somewhere else** button straight to the type-a-place screen, and **Use the Chicago
demo instead** if you want it. Chicago is a choice now, not a substitution. Logged as
`route_blocked`.

| What happens | What you get |
|---|---|
| You deny the location permission | The simulated Chicago start, clearly labelled as simulated |
| Nothing nearby is documented | *"Not enough about this neighbourhood"*, and a way to pick elsewhere |
| The lookup services are slow or down | The same sheet, naming that as the reason instead |
| No internet | The same sheet, naming that as the reason instead |

Never a blank page, and never a tour of a city you are not in unless you asked for one.

### What is logged

One tour writes the whole chain to `logs/ai-log.txt`: `located → wikipedia_languages →
wikipedia_geosearch_en → wikipedia_geosearch_pt → wikipedia_extracts_en →
wikipedia_extracts_pt → discovery_filter → wikidata_official_site → tour_built → ai_request →
ai_response`, each with timings. This is the agent-step logging Assignment #3 asks for. The
`wikipedia_languages` step says which Wikipedias were searched and why, and `discovery_filter`
breaks the count down per language and shows how many places survived the merge.

### Credits these licences require

Place names from [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors via
Nominatim. Text from [Wikipedia](https://www.wikipedia.org/), CC BY-SA. Both are credited in the
panel beside the phone.

---

## If something goes wrong

| What you see | What to do |
|---|---|
| `API key: NOT FOUND` | The `.env` file is missing, misnamed (`.env.txt`?) or the key line is wrong. It must be `.env` exactly. |
| Badge says SIMULATED | Either `config.json` has `"mode": "simulated"`, or no key was found. The terminal says which. |
| Stories appear but aren't AI | Check the panel beside the phone — if there's no green **AI** line, it fell back. The reason is in the log. |
| `EADDRINUSE` | Port 8765 is already busy. Add `PORT=8766` to your `.env` and use http://localhost:8766 |
| A phone on the same Wi-Fi can't open it | By design. The server listens only to your own laptop, so nobody on a shared network can reach your key or your logs. For a phone demo, start it with `$env:HOST="0.0.0.0"; node server.js` on Windows or `HOST=0.0.0.0 node server.js` on Mac — then **stop it afterwards**, because anyone on that Wi-Fi can open the app and spend your AI credit. `.env`, `logs/` and `config.json` are never served either way. |
| `node: command not found` | Node isn't installed, or you need to open a fresh terminal after installing. |
| No voice | Some browsers have no voices installed. Chrome and Edge are safest. The text still works. |
| 401 from the API | The key is wrong or was revoked. Make a new one in the Console. |
| 400 about credit | You're out of credit, or you hit your spend limit. Top up in the Console. |

---

## Files

| File | What it is |
|---|---|
| `server.js` | The local server. Serves the app, holds your key, calls Claude, writes the log |
| `discovery.js` | **New in v8.** Finding real stops in a real city — the whole chain in one file. No AI, no key |
| `config.json` | Model, mode, prompt, limits — the things you change in class |
| `.env` | **Your key. Never shared, never committed.** You create this |
| `.env.example` | The template to copy |
| `app.js` | The prototype itself — screens, flow, speech |
| `index.html`, `styles.css` | Markup and styling |
| `simulated_responses.json` | Verified material, routes, trips, and all still-simulated output |
| `build-single-file.js` | Makes the shareable single-file build |
| `logs/` | Created when you run it |
