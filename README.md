# Signal K Racing Plugin

This plugin adds sail racing relevant data to a Signal K server. It focuses on real-time information useful during the start of a race, such as:
 + A server side race timer that can be displayed on multiple screens and be finely adjusted
   ([read more](https://github.com/gregw/signalk-racer/wiki/API))
 + A mechanism to set and adjust the start line using waypoints and REST commands
   ([read more](https://github.com/gregw/signalk-racer/wiki/API))
 + Calculation of the distance, time to line and time to burn, from the
   [bow](https://github.com/gregw/signalk-racer/wiki/Bow-position) ([read more](https://github.com/gregw/signalk-racer/wiki/Algorithms))
 + Best and effective VMGs for the time to line, from recent sailing and, when available, the
   boat's polars ([read more](https://github.com/gregw/signalk-racer/wiki/Start-VMG))
 + Calculation of the TWA for the next leg of the course ([read more](https://github.com/gregw/signalk-racer/wiki/Signal-K-Paths))

These values can be displayed in Skip/KIP widgets, Freeboard-SK, or other Signal K clients.
There are dedicated widgets for the start timer and line in Skip, and in KIP since 3.5.0.
There is also a webapp to adjust the line, visualise the approach to the line, adjust VMGs, and configure the timer
([read more](https://github.com/gregw/signalk-racer/wiki/Webapp)). See [Skip Widgets](https://github.com/gregw/signalk-racer/wiki/Skip-Widgets) for how to read the line view.

![Skip and Freeboard Screenshot](https://raw.githubusercontent.com/gregw/signalk-racer/signalk-racer-1.3.5/images/racer-skip.png)

*Skip start line view and timer widgets beside Freeboard-SK*

---

## 🚀 Installation

Install `signalk-racer` from the Signal K server's Appstore, then enable and configure it under
Server → Plugin Config. The start line is taken from two waypoints, by default named `startBoat`
and `startPin`, which can be set from Freeboard-SK or by "pinging" the ends from the widgets.
See [Configuration](https://github.com/gregw/signalk-racer/wiki/Configuration) for all the options.

---

## 🔗 Dependencies

### Required
- **[Signal K server](https://github.com/SignalK/signalk-server) 2.x** on Node 18+. Its
  Resources API holds the line's waypoints, its Course API the active route, and its vessel
  settings the boat length and beam for the
  [hull](https://github.com/gregw/signalk-racer/wiki/Bow-position), about the position as
  corrected to the CCRP by the server's GNSS correction (2.31+).
- **A GPS**, connected through the server's built in
  [NMEA 2000](https://www.npmjs.com/package/@signalk/n2k-signalk) or
  [NMEA 0183](https://www.npmjs.com/package/@signalk/nmea0183-signalk) support, for the position,
  speed and course over ground.
- **[geolib](https://www.npmjs.com/package/geolib)** and **[uuid](https://www.npmjs.com/package/uuid)**,
  installed automatically with the plugin.

### Optional
Used when present; without them the related values are not published, or a fallback is used:
- **[signalk-polar-management](https://www.npmjs.com/package/signalk-polar-management) 1.5+**,
  with an active polar, to use the boat's polars for the
  [best VMGs](https://github.com/gregw/signalk-racer/wiki/Start-VMG). Racer finds its in-process
  service at run time, so has no npm dependency on it, and works without it.
- **Wind instruments**, through the server's NMEA support, for the true wind direction (the
  line bias and next leg TWA) and speed (the polars). Where they only give apparent wind,
  **[signalk-derived-data](https://www.npmjs.com/package/signalk-derived-data)** works out the
  true wind.
- **A heading sensor and log**, through the server's NMEA support, to place the bow ahead of
  the position and to measure how well the boat sails to its polar without the current.
  Without them, the course and speed over ground are used.
- **[Freeboard-SK](https://www.npmjs.com/package/@signalk/freeboard-sk)**, or another chart
  plotter using the server's Course API, to activate a route for the next leg heading and TWA.
- **[signalk-polar-performance](https://www.npmjs.com/package/signalk-polar-performance)**,
  or anything else publishing the beat and gybe angles (`performance.beatAngle`,
  `performance.gybeAngle`), for the
  [lay lines](https://github.com/gregw/signalk-racer/wiki/Webapp#lay-lines) in the webapp's line
  view. They will also be needed to work out the time and distance to lay a mark.
- **Bearing and distance to the next waypoint** _(future)_, not used yet, for the time and
  distance to lay. These can come from the server's Course API (set by Freeboard-SK or another
  plotter), or from a chart plotter's NMEA feed (e.g. 0183 `RMB`/`BWC`, NMEA 2000 PGN 129284)
  through the server's NMEA support.

### Recommended
- **[Skip](https://www.npmjs.com/package/@halos-org/skip)** or **[KIP](https://www.npmjs.com/package/@mxtommy/kip)**
  (3.5.0+), for the start timer and line widgets.
- **[Freeboard-SK](https://www.npmjs.com/package/@signalk/freeboard-sk)**, to set the line's
  waypoints on a chart and see the line drawn.

---

## 📖 Documentation

The details are in the [wiki](https://github.com/gregw/signalk-racer/wiki):

- [Signal K Paths](https://github.com/gregw/signalk-racer/wiki/Signal-K-Paths) published by the plugin
- [Configuration](https://github.com/gregw/signalk-racer/wiki/Configuration) parameters
- [Algorithms](https://github.com/gregw/signalk-racer/wiki/Algorithms) for the line, distance, time to line and time to burn
- [Start VMG](https://github.com/gregw/signalk-racer/wiki/Start-VMG): how the best and effective VMGs are worked out, with and without polars
- [The hull](https://github.com/gregw/signalk-racer/wiki/Bow-position): the bow and stern corners about the CCRP
- [Webapp](https://github.com/gregw/signalk-racer/wiki/Webapp) start line visualisation and VMG detail page
- [Skip Widgets](https://github.com/gregw/signalk-racer/wiki/Skip-Widgets)
- [API](https://github.com/gregw/signalk-racer/wiki/API) for setting the line, timer and VMGs
- [Development](https://github.com/gregw/signalk-racer/wiki/Development) and [Releasing](https://github.com/gregw/signalk-racer/wiki/Releasing)

Changes in each release are in [ReleaseNotes.md](ReleaseNotes.md).

---

## 🧪 Future Plans

- **Laylines** and distance/time to them
- **An external start timer**, such as a Garmin race timer through
  [signalk-garmin-race-timer-plugin](https://github.com/afds/signalk-garmin-race-timer-plugin):
  follow its `navigation.racing.startTime`, `timeToStart` and `status` (ignoring racer's own
  `$source`) as racer's timer, so TTL, TTB and the line run off it; stop publishing racer's own
  timer paths; refuse the timer commands; and disable the webapp's timer buttons with a note of
  where the timer comes from. A `timer` setting of `racer`, `external` or `auto` (follow
  another source while it publishes, back to racer's own after 5s of silence). Today racer
  only reads another `startTime` when it starts, so the two timers would fight over the paths.

---

## 📬 Feedback

Bug reports and suggestions are welcome at
[https://github.com/gregw/signalk-racer/issues](https://github.com/gregw/signalk-racer/issues)
