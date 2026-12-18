# Kohra

**When a vehicle stops suddenly in fog, Kohra warns the ones coming up behind it.**

On 16 December 2025, a crash in dense fog on the Yamuna Expressway became a [19-vehicle pile-up that killed 13 people](https://timesofindia.indiatimes.com/city/agra/13-burnt-to-death-on-yamuna-e-way-as-19-vehicles-caught-in-pile-up-due-to-fog/articleshow/126014801.cms). Vehicles kept arriving at a crash their drivers could not see.

**Live:** https://live.d2nmit0c46887e.amplifyapp.com

Kohra is meant for bus and truck operators on that road. It runs in a phone's browser.

## How it works

1. The phone checks in every 5 seconds, and spots a sudden stop itself so it can report at once.
2. The service places the stop on the real road, on the correct side.
3. Every vehicle up to 3 km behind, on that side, gets a spoken Hindi warning.
4. One stopped vehicle means "slow down". A second one close by means "crash ahead".
5. A screen at each toll plaza shows any crash reported before the next plaza, for drivers who do not have the app.

The decisions are plain, tested rules (`src/engine.mjs`). There is no AI in them.

## Choices that matter

- **It never says the road is clear.** No warning only means nothing has been reported.
- **Traffic moving again cannot close a crash.** Only an operator can.
- **Reports that arrive together become one incident.** Each change is saved only if nobody else changed it first.
- **A stop is resent until it is confirmed.** One vehicle still counts once.
- **Every check-in repeats the current warning,** so one lost message is not fatal.
- **A parked phone cannot raise a warning.** The vehicle must have been moving on this road in the last minute.

## Try it

- **One phone:** open the live link and tap "Try a demo drive".
- **Two phones:** tap "Start on the first phone", then enter its code on the second phone. Stop the first, and the second is warned.
- **Toll booth screen:** each demo links to a screen showing the same crash, as a toll plaza would.

Demos run in their own rooms, so they can never warn a real driver.

## Does it help?

In 100 simulated pile-ups with 50 m visibility, run through this same engine:

| Vehicles using Kohra | Crashes after the first | Change |
|---|---|---|
| None | 19.9 | |
| 10% | 15.6 | 22% fewer |
| 30% | 9.0 | 55% fewer |
| 60% | 4.6 | 77% fewer |
| 100% | 2.1 | 90% fewer |

This is a simulation, not a road trial. Speeds were chosen so the no-app case resembles the real 19-vehicle pile-up. It assumes 3 in 10 drivers ignore the warning, and includes GPS error and network delay.

It helps less in extreme fog. At 30 m visibility with 30% of vehicles using it, crashes fell by 27%, and 10 of the 100 runs were worse than with no app. Every assumption is at the top of `sim/simulate.mjs`, and all results are in `sim/results.json`.

## AWS

| Service | Job |
|---|---|
| API Gateway (WebSocket) | Keeps a connection to each phone |
| Lambda | Runs the rules and sends the warnings |
| DynamoDB | Positions in 1 km cells, and incidents. Positions are set to expire after an hour |
| Amplify Hosting | The website |

### Measured on AWS

From a laptop in India to the service in Sydney, on 17 December 2026 (`sim/live-check.mjs`):

- In the 20-round run, the median time from a vehicle reporting a stop to the one behind being warned was about 0.4 seconds. The slowest was 0.6 seconds. This does not include the time a phone takes to notice the stop.
- In that run, none of the 40 warnings were missed, and no vehicle that had passed or was on the other side was warned.
- With 30 vehicles reporting at once, five times over, all 150 reports were confirmed, each time as one incident. New AWS accounts can run only 10 functions at once, so AWS dropped many first attempts and the phones resent them.

## Deploy it

Needs the AWS CLI, SAM CLI and Python.

```
sam deploy --guided --stack-name kohra --capabilities CAPABILITY_IAM
bash scripts/deploy-site.sh
```

## Run it

Needs Node 22 or newer. No AWS account needed.

```
npm install
npm run dev        # http://localhost:4174
npm test
npm run simulate   # about 5 minutes
```

## Known limits

- It only helps vehicles running it, and only works with a phone signal.
- Someone determined could fake two vehicles. Operator sign-in would be needed before real use.
- Stops within 500 m of the three main toll plazas are ignored, so a crash inside a toll queue would not raise a warning.
- The toll booth screens run in a browser. Nobody has agreed to install them.
- It covers the Yamuna Expressway only.

## Credits

Built for Winter Hacks by Sanskriti Arora, with Claude Code as an AI coding tool. Road shape and toll plaza positions from OpenStreetMap contributors (ODbL), via OSRM and Overpass. Fonts: Barlow, Barlow Condensed and Mukta (SIL Open Font License).
