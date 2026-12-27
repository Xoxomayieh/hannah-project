# HAULR - Application Frequently Asked Questions (FAQ)

## How do I plan a trip?
To plan a trip, you can use the Dispatch Panel on the home page or talk directly to the AI copilot ("Rig") in the chat dock.
- **Using the Dispatch Panel:** Enter your current location, pickup location, dropoff location, and the current hours used on your 70-hour/8-day cycle. Then click "Plan My Haul".
- **Using the AI Copilot:** You can describe your trip in plain English. For example, say: "Plan me a run from Dallas to Chicago, pickup in Tulsa, 22 hours on my cycle." Rig will extract the details, present a confirmation card, and update the main app interface with the route, compliance gauges, and logs.

## What Hours of Service (HOS) rules does HAULR enforce?
HAULR's compliance engine enforces four primary HOS rules for property-carrying commercial drivers under 49 CFR Part 395:
1. **11-Hour Driving Limit (§395.3(a)(3)):** A driver may drive a maximum of 11 hours after 10 consecutive hours off duty.
2. **14-Hour On-Duty Window (§395.3(a)(2)):** A driver may not drive after the 14th consecutive hour after coming on duty following 10 consecutive hours off duty. Off-duty time does not extend this 14-hour clock.
3. **30-Minute Break (§395.3(a)(3)(ii)):** After 8 cumulative hours of driving, a driver needs at least 30 consecutive minutes of not driving. That time can be off duty, in the sleeper berth, or on duty not driving, so a pickup or a fuel stop counts.
4. **70-Hour / 8-Day Rolling Cycle (§395.3(b)):** A driver may not drive after accumulating 70 hours of on-duty time in any rolling period of 8 consecutive days.

## How do I reset my HOS clocks?
- **Daily Clocks (11-Hour and 14-Hour):** Taking 10 consecutive hours off-duty (or sleeper berth) resets the 11-hour driving and 14-hour on-duty clocks.
- **Cycle Clock (70-Hour limit):** Accumulating 34 consecutive hours off-duty (or in sleeper berth) triggers a 34-hour restart, which resets the 70-hour rolling cycle to 0 hours used.

## How can I download my driver's daily logs?
After planning a trip, click **"Log sheets"**. You can browse each day's log sheet using the day tabs, and fill in the carrier, driver and truck details under **"Sheet details"**. To download every day as one PDF, click **"Download PDF"**. You can also ask Rig to "download my logs" and the PDF will download in your browser.

## How are fuel stops and resets automatically placed?
HAULR's HOS Engine simulates your entire route and automatically places events when constraints are met:
- **Pre-trip inspection:** A 30-minute On Duty (Not Driving) pre-trip inspection is scheduled at the start of each duty shift.
- **30-minute break:** Placed at 8 hours of cumulative driving, unless a pickup or fuel stop has already given 30 minutes away from the wheel.
- **Fuel stops:** A 30-minute On Duty (Not Driving) fuel stop is automatically scheduled at least once every 1,000 miles.
- **10-hour rest breaks:** Scheduled when either the 11-hour driving limit or 14-hour on-duty window is reached.
- **34-hour restart:** Scheduled if the 70-hour rolling cycle is exhausted, or is so nearly used up that a 10-hour rest would leave under an hour of driving.

## What time zone are the times in?
Every time is local to the starting point, which stands in for the driver's home terminal. FMCSA requires logs to stay on home-terminal time even when the truck crosses time zones.

## What does HAULR assume?
The driver starts rested, with at least 10 hours off. Cycle hours already used stay on the clock for the whole trip, because HAULR doesn't know which days they were worked. Pickup and dropoff take 1 hour each.

## How do I share a trip?
Click **"Share"** on the results screen to copy a link. Anyone with the link sees the same route, stops and log sheets.

## Why does planning show an error?
If a location cannot be found, check for typos. Use standard "City, State" formats (e.g., "Dallas, TX" or "Chicago, IL") for best results.
