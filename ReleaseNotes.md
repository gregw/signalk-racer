## Unreleased
 + Lay lines allow for the current, when `environment.current` is published: they run along the
   course over the ground on each tack, at the polar's target speed (or, without a polar, the
   speed through the water now). A current not updated for 10 minutes is ignored. The new setting
   `laylineCurrent` (on by default) leaves it out, e.g. when the log is not calibrated
 + With a polar, the time to the opposite lay line is at the target speed rather than the SOG now
 + A current with only a magnetic set is used, with `navigation.magneticVariation`, however it is
   published
 + The lay lines can allow for leeway, off by default: as published on `performance.leeway` or
   `navigation.leewayAngle` with the new setting `laylinePublishedLeeway`, or an angle of your own for
   windward waypoints, `laylineLeeway`. Leave both off when the instruments' true wind angle has
   the leeway in it already. From signalk-derived-data use its Leeway: its Leeway Angle has the
   current in it, and is ignored. Its current has the leeway in it, which is taken out
 + The lay lines are steadier: the wind direction, the COG and SOG, and the current are damped for
   them alone. New settings `laylineWindDamping` (10 seconds) and `laylineBoatDamping` (5 seconds),
   0 for none; the COG and SOG start afresh on a tack, a gybe or a turn. The current is damped
   over 30 seconds
 + New path `navigation.racing.layState`: `beat` or `run` while the point being sailed to has to be
   tacked or gybed for, `laying` when it can be laid on this tack, `tackToLay` or `gybeToLay`
   when it can on the other, `unreachable` when the current is too strong to make it good
 + New paths `navigation.racing.timeToMark` and `navigation.racing.estimatedTimeOfArrival`: the time to
   the point being sailed to, by the lay line while it has to be tacked or gybed for, and when
   that is; on the LAYS page as TTM / ETA. Nothing is added for the tack itself
 + New paths `navigation.racing.layCourse.starboard` and `navigation.racing.layCourse.port`: the
   lay lines' courses over the ground, and `navigation.racing.layPoint`: the point they are for
 + The lay lines follow the course on to the next point at once, rather than within 5 seconds
 + The lay lines are measured from the bow, and BTW and DTW on the LAYS page with them
 + Webapp: LAYS page draws the lay lines along those courses, and when the waypoint can be laid,
   on a reach or having overstood, shows the way straight to it instead of a negative lay line
 + Fixed: with no named lines in the settings, the start line was not found from its waypoints

## 2.1.0 External start timer
 + An external start timer: racer follows another plugin's `navigation.racing.startTime`,
   `timeToStart` and `status` (or `raceStatus`) as its own: a Garmin race timer through
   signalk-garmin-race-timer-plugin, or signalk-racing-calculator's timer. While it does, racer publishes no timer of its
   own, refuses its timer commands, and publishes the other's source on
   `navigation.racing.timerSource`; the START page turns its timer controls off and says who runs
   the timer. A new `timerSource` setting: `auto` (the default: follow another timer while it
   publishes, racer's own after 5 seconds of silence), `external` or `racer`. To try it without
   a Garmin display, `tools/external-timer.js` (in the repository) publishes as either plugin would
 + Webapp: START page: a countdown is rounded up to the whole second
 + Webapp: VMG page: To the waypoint, for after the start: BTW and DTW, the VMC now, the polar VMC
   with its best heading and TWA on each tack, the VMC ratio, and the time at the polar VMC
 + Webapp: VMG page: the four start line directions are greyed once the countdown reaches zero
 + Webapp: COURSE page routes listed by name
 + Webapp: COURSE page: a reach deeper than 120° TWA is shown as broad, with its own share of the time, and the leg after the
   point being sailed to is lightly highlighted
 + Webapp: COURSE page: a moved waypoint's flag has an update link, moving the route's copy of
   the point to where the waypoint is now
 + Webapp: COURSE page laid out afresh, one window high: the route; the wind and current, on one
   line when both are live; the table scrolling in the room left, BTW / DTW to the point being
   sailed to from the boat and point to point for the rest; time remaining and distance remaining / total;
   then the beat, reach and run shares. The Current / Next summary and the From here columns,
   which repeated the table, are gone
 + Webapp: START line view framed afresh: as large as the boat, its legs and the near end of the
   line allow, the line along the top or bottom edge, zooming in steps and holding still between

## 2.0.2 Line view tidy
 + Webapp: the START line view draws the COG/SOG line from the CCRP, under the hull
 + Webapp: the "OCS" / "behind line" text under the line view is gone, the DTL says it: the
   drawing has the room instead

## 2.0.1 The hull
 + `navigation.position` is taken to be the CCRP, as corrected by the server's GNSS correction:
   the GPS antenna offsets are no longer worked out by racer
 + The hull is a triangle about the CCRP: the bow LOA/2 forward, and the stern corners LOA/2 aft
   and `design.beam`/2 either side. The distance to the line is measured from whichever is
   nearest: the bow, a stern corner when sailing away from the line, or the point furthest
   over when OCS, so it turns positive only when the whole hull has ducked back behind the line.
   See [The hull](https://github.com/gregw/signalk-racer/wiki/Bow-position)
 + New path `navigation.racing.startApproach`: the point measured from, as an offset from the
   position, and the legs of its approach
 + Webapp: the START line view draws the hull about the position, and the approach from that
   point, as published, so it always agrees with the distance to the line. It drew the
   position as the bow, out by half a boat length

## 2.0.0 Polars, Laylines and Webapp improvements
 + Effective VMG uses the boat's polar from [signalk-polar-management](https://www.npmjs.com/package/signalk-polar-management) 1.5+, when there is one. See [Start VMG](https://github.com/gregw/signalk-racer/wiki/Start-VMG)
 + VMG samples age out after 10 minutes, and motoring samples are discarded
 + Start VMG zone edges default to 60°, configurable with `startVmgZoneAngle`. 
   These are no laylines, rather typical approach lines.
 + Boats outside the zone, or OCS, approach it from a `clearance` (2 boat lengths) behind the
   line. See [Start VMG Zone](https://github.com/gregw/signalk-racer/wiki/Start-VMG-Zone)
 + New paths: `navigation.racing.startVmgZone.angle`, `navigation.racing.startVmgZone.clearance`
   and `navigation.racing.effectiveVmg.awayFromLine`
 + Calculate time and distance to the laylines. See [Laylines](https://github.com/gregw/signalk-racer/wiki/Laylines)
 + Webapp: a major overhaul to make it directly usable (rather than Skip or KIP widgets).
 + Webapp: a menu of START, VMG and COURSE pages
 + Webapp: VMG page showing everything behind each VMG, with the VMG adjustments
 + Webapp: COURSE page reviewing every leg of the active route, in the live wind and current
   or ones set by hand: each leg a beat, reach or run with its favoured tack, and the share of the time
   on each and on port and starboard; with a polar, the AWA, AWS, VMG and ETA for each leg
 + Webapp: lay lines on the line view (`showLaylines`), from the polar when no angles are
   published
 + Webapp: LAYS page: the waypoint with its lay lines, a wind ladder, and the boat with
   its COG and a 15 minute track (reload twice to clear it), framed with the boat in the
   bottom third; BTW, DTW and the time and distance to each lay line below, fitting the window.
   See [Lay lines](https://github.com/gregw/signalk-racer/wiki/Laylines#the-lays-page)
 + Distance and time to the lay lines into the next point on the current COG and SOG, on the
   standard `navigation.racing.layline` and `oppositeLayline` paths, shown on the LAYS page
 + Webapp: COURSE page columns chosen from a menu, including an optional leg time;
   Activate/Deactivate the route shown, and step to the previous or next point; the point
   being sailed to shows its figures from the boat
 + Webapp: START page timer and line controls behind ☰ buttons, hidden by default, so the
   time to start, the line drawing and TTL/TTB/DTL fit the window
 + Webapp: Dark, Light and Night themes, or Auto, following `environment.mode`; see the
   [theme examples](https://github.com/gregw/signalk-racer/wiki/Webapp#theme-examples)
 + Webapp: COURSE page heading, wind and current bar and totals packed closer, leaving more
   room for the legs
 + Webapp: the current as a blue arrow below the wind on the line view
 + Webapp: time to burn (TTB) on the START page
 + Webapp: a full screen button at the top right of every page, for a tablet with the
   browser's location and tab bars taking height. It stays full screen from page to page:
   each page is shown inside the menu page (`index.html#start`), and a page opened on its own
   moves there
 + Webapp: START and LAYS page labels in initials (TTS for the time to start), above each
   value in portrait and beside it in landscape, leaving the drawing more height
 + Webapp: START page TTL, TTB and DTL across the full width in portrait
 + Webapp: START page messages over the drawing; with the controls hidden only problems show,
   and a timer or line command refused (not logged in with write access), failed or unanswered
   is reported
 + Webapp: menu page fits the window, with a DOCUMENTATION button to the wiki
 + Webapp: the same menu at the top right of every page, Racer : Course · Start · Lays · VMG,
   with the current page in bold
 + Webapp: COURSE page Current and Next BTW, DTW and TWA below the table; the COURSE and VMG
   page notes moved to the wiki
 + New path: `navigation.racing.nextLegLength`
 + Fixed the line bias and next leg TWA not being published in a northerly
 + Fixed the next leg not following the active route on servers using only the v2 Course API

## 1.3.9 Deactivate the line
 + The line can be deactivated with `{"active": false}` to `navigation.racing.setStartLineName`,
   so a line from an earlier race stops being drawn and calculated (#5). Its ends and
   everything worked out from it are published as null; its waypoints are kept. Selecting a
   line, `{"active": true}`, or setting an end of the line makes it active again
 + `navigation.racing.lines` now says whether the line is `active`
 + The webapp's line selector has a "No line" choice, and follows a line selected or
   deactivated elsewhere
 + The effective VMGs are cleared with the other line values when the line goes out of play
 + Fixed the line's ends not being published until a position arrived. The line is now looked
   up from its waypoints when the plugin starts, and selecting the line in use while it has no
   ends looks for them again

## 1.3.8 Bow position without a heading
 + Fixed the bow being placed north of the position when the heading drops out. The server
   keeps `navigation.headingTrue` with a null value, so the course over ground was never
   used. The heading, or else the course over ground, is now chosen on its value, and a
   non-finite value is ignored

## 1.3.7 Bow position from the server's offsets
 + The bow is found from where `navigation.position` is on the hull, worked out each time
   it is used rather than once when the plugin starts (#7):
   + a position corrected by the server's GNSS correction (2.31+) is at the Consistent
     Common Reference Point (CCRP), midships on the centreline. Stale GPS offsets in the
     vessel settings no longer move it by the wrong amount
   + a position from a configured antenna that is not being corrected is at that antenna,
     allowing for servers before 2.34 taking From Center as positive to port
   + otherwise `sensors.gps.fromBow` and `fromCenter` are used, as published by the
     server (2.35+) or set in the vessel settings
   + otherwise the position is assumed to be the CCRP, half of `design.length.overall`
     aft of the bow
 + Fixed `fromCenter` moving the position the wrong way: it is positive to starboard, so the
   centreline is to port of it
 + A ping to a line end that hasn't moved now succeeds. It returned 304, which the server
   turned into a 502, so clients saw a failure for a ping that had done what was asked
 + Moved the detailed documentation from the README to the [wiki](https://github.com/gregw/signalk-racer/wiki),
   including a new page on how the bow position is found

## 1.3.6 Start timer keeps time
 + `timeToStart` no longer drifts behind `startTime`. The countdown subtracted a second on
   each tick, so every late tick added to the error and on a loaded host it could reach 0
   several seconds after the real start. It is now worked out from `startTime` on every
   tick, with ticks on `startTime`'s whole seconds (#8)
 + `adjust` shifts the existing `startTime` by the delta, rather than re-basing it on now
 + A countdown already running when the plugin starts now keeps counting, rather than
   freezing, and the timer is stopped when the plugin is stopped
 + Added tests that drive the start timer through the plugin

## 1.3.5 Start line regardless of route
 + The active route no longer decides whether the start line is calculated. It suspended
   the distance to line, time to line and time to burn whenever the route's next point was
   past the second and before the last two, even mid countdown, so a route activated part
   way along, or auto-advanced before the start, left the line showing only `--`
 + The line is now calculated whenever the start timer is counting down, or otherwise when
   within the new `nearLineDistance` (default 1nm) of the line
 + Trimmed the npm package from 2.2MB to just what the plugin needs. The README screenshots
   are now linked from GitHub at this release's tag, rather than shipped in the package

## 1.3.4 Updated presentation
 + New logo
 + Named just "Signalk Racer"

## 1.3.3 Updated for Skip widgets
 + Updated the line visualisation to match the latest skip widget.
 + Update the documentation to reflect the latest skip widget.

## 1.3.2 Distance to length
 + Set the metadata for distance to line as a length rather than as a distance.

## 1.3.1 Start line approach
 + Fixed the distance to the start zone being measured against a 54.7 degree wedge while
   the zone itself was tested at 45 degrees, so `distanceStartline` and `timeToLine`
   jumped by 0.29 times the offset as a boat crossed the boundary. They are now continuous
   and the along-line leg reaches zero exactly at the wedge
 + The start zone geometry moved from `index.js` into `racer.js` as `startZoneDistances`,
   where it is unit tested - it had no coverage at all, which is how the above survived
 + `navigation.racing.timeToBurn` is now published when OCS as well. The time to line is
   then the time to get back over the line from the course side, so the spare time before
   you have to turn and do it is just as real, and goes negative once it is too late
 + Removed `navigation.racing.bestApproach` and the `cog`/`sog` each VMG sample carried
   to produce it. It described one course the boat had genuinely sailed, which was useful
   but not the path the time to line is computed over, so it read as a second answer to a
   question that already had one. Best VMG angles will be revisited once the polar plugin
   offers an API for them, by which point the shape is likely to be quite different
 + Each effective VMG is now floored at a configurable minimum, `minEffectiveVmg`,
   defaulting to 0.5 knots. A direction with nothing collected reported no VMG at all, which
   left the time to line falling back to the time to start rather than estimating anything
 + `navigation.racing.setBestVmg` accepts `command: "clear"`, which discards the collected
   samples themselves rather than just the manual adjustments
 + Published the two VMGs the time to line is actually divided by as
   `navigation.racing.effectiveVmg.{toLine,alongLine}`: the collected best for each
   direction, or the VMG being sailed right now when that is better. `bestVmg.*` reports
   only the collected half, so a client drawing the approach from it disagreed with the
   published time whenever the boat was going well

## 1.3.0 Visualize line and best VMGs
 + Added `navigation.racing.swapStartLine` to swap the port and starboard ends of the line,
   carrying the collected VMG samples across with the ends
 + Published the four best VMGs behind the time to line as `navigation.racing.bestVmg.`
   `{toCourseSide,fromCourseSide,toPortEnd,toStbEnd}`, each with an `.override` beside it
   reporting the manual adjustment, if any
 + Added `navigation.racing.setBestVmg` to adjust or reset them, plus direct puts to each path.
   An adjustment holds until the gun, but the VMG actually being sailed wins if it is better
 + Samples now keep the `cog` and `sog` that produced them, published as
   `navigation.racing.bestApproach`: the course actually sailed that best closes the line
 + Published the start line bearing as `navigation.racing.startLineBearing`
 + Webapp: swap-ends button, race countdown, and a start line visualisation with the best VMGs
   as a cross below it and projections showing where the boat reaches at the gun
 + Webapp and admin UI now show the running plugin version
 + Fixed VMG samples being rejected below an absolute 1 m/s in each direction, so a boat closing
   the line at an angle only fed the direction it was mostly travelling (now `minVmg`, 0.01 m/s)
 + Fixed the collected VMG samples being discarded whenever any waypoint changed
 + Fixed the start line bias not being cleared when the line is lost
 + Fixed the webapp race countdown never being displayed

## 1.2.0 Never released

## 1.1.2 TTL fixes
 + use a FIFO queue for VMGs towards the line.
 + avoid undefined values in deltas

## 1.1.1 Unit tests
+ split into index.js and racing.js for unit testing
+ unit tested TTL 
+ allows negative TTB
+ added configurations for VMG calculations

## 1.1.0 Named lines
+ Added Named lines support
+ Refactored distance to line calculations
+ Added timeToStart and timeToBurn (experimental at this stage)
+ Minor bug fixes

## 1.0.1 Fix initial configuration
 + Fixed default values of initial configuration

## 1.0.0 GA Release with KIP Widgets
 + Fixed bias to be towards wind

## 0.9.13 GA Release Candidate
 + handle reverse routes
 + Improve startAt date handling
 + persist timer over plugin restart

## 0.9.12 No waypoints
 + improve no waypoint handling
 + fix create waypoint

## 0.9.11 Release Candidate
 + Improved documentation

## 0.9.10 Updates for KIP widgets
 + Do not set a start time unless timer is running
 + Schema RFC 3339 units for start time.

## 0.9.9 Working with KIP prototypes
 + Fixed API handlers to use return status rather than callback

## 0.9.8
 + Minor updates to webapp UI

## 0.9.7 
 + Cleaned up webapp UI
 + reset to seconds when adjusting time

## 0.9.6 V2 API and Timer
 + Added new API V2 methods
 + Removed V1 methods
 + Webapp uses websocket
 + Server side timer 

## 0.9.5 Restructured
+ Restructured the plugin to avoid initialization problem in new server

## 0.9.4 Trivial rename
+ Renamed README.md for npmjs

## 0.9.3 KIP racer-timer integration
+ added timeToStart API

## 0.9.2 Set Start Line
+ Added API to set the start line
+ Added webapp to call start line API

## 0.9.1 Format Release
+ formating for the README.TXT

## 0.9.0 Initial Release
+ working DTL, Line Length, next TWA
