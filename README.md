# N204ZM Glasses Apps

Web apps for Meta Ray-Ban Display glasses, built for the Pipistrel Alpha Trainer N204ZM.

## Apps

- **g5.html** — G5-style flight display: GPS groundspeed/altitude/track tapes, vertical speed, and an attitude ball driven by the glasses IMU. **Not a flight instrument** — GPS groundspeed is not airspeed, GPS altitude is noisy, and the ball tracks head orientation.
- **flight-companion.html** — Preflight checklist (41 items), flight timer with leg laps, maintenance card (100-hour at Hobbs 1310.6; transponder/pitot-static due Dec 31, 2026), and a Hobbs log helper.

## Install on glasses

1. Meta AI app: Settings → App Info → tap App version five times → enable Developer Mode (requires a verified Wearables Developer Center account with your Meta account connected).
2. Apps → Web Apps → Connect Web App → paste the app URL:
   - `https://<username>.github.io/n204zm-glasses/g5.html`
   - `https://<username>.github.io/n204zm-glasses/flight-companion.html`
3. Open the app on the glasses; navigate with the Neural Band (swipe + pinch).

## Notes

- Sensor/location permission requests fire synchronously from the Start Sensors action, per Meta's web-apps guidance.
- Hosted on GitHub Pages because the previous host served a Permissions-Policy header that disabled geolocation.
