module.exports = (app) => {
    const state = {
        startLineName: null,
        // False once the line has been deactivated: no line is looked for or published
        // until one is selected again or an end of it is set.
        lineActive: true,
        startLine: null,
        // Last published best VMGs, so we only send deltas when they actually change.
        publishedBestVmg: {toCourseSide: null, fromCourseSide: null, toPortEnd: null, toStbEnd: null},
        publishedBestVmgOverrides: {toCourseSide: null, fromCourseSide: null, toPortEnd: null, toStbEnd: null},
        publishedEffectiveVmg: {toLine: null, alongLine: null, awayFromLine: null},
        // Last published start VMG zone angle (rad) and clearance (m).
        publishedStartVmgZone: {angle: null, clearance: null},
        publishedPolarVmg: {toCourseSide: null, fromCourseSide: null, toPortEnd: null, toStbEnd: null},
        publishedTunedFactor: {toCourseSide: null, fromCourseSide: null, toPortEnd: null, toStbEnd: null},
        // The polar management service, when one is running, and a handle on the raw
        // (unfactored) active polar, kept while the active selection is unchanged.
        polarService: null,
        rawPolar: null,
        layDamping: null,
        // What the last position was measured with, for the webapp's VMG detail page.
        lastVmgInputs: null,
    };
    const geolib = require('geolib')
    const { EXTERNAL_TIMEOUT_MS, externalTimerState, isOwnSource } = require('./timer');
    // How long a current or leeway is used after its last update. A current changes slowly, and
    // some sources only update every few minutes, but one that has stopped must not go on
    // moving lay lines.
    const MAX_DRIFT_AGE_MS = 10 * 60000;
    // More leeway than this is taken for this much: at low speeds it can be worked out as
    // anything, radians.
    const MAX_LEEWAY = 20 * Math.PI / 180;
    // The beam as a fraction of the length, when design.beam is not known: the same
    // proportion the webapp draws the hull with.
    const HULL_BEAM_RATIO = 0.36;
    const racerSchema = {
        title: 'Signalk Racer Configuration',
        type: 'object',
        properties: {
            startLineStb: {
                type: 'string',
                title: 'Start line starboard-end (boat) waypoint name',
                default: 'startBoat'
            },
            startLinePort: {
                type: 'string',
                title: 'Start line port-end (pin) waypoint name',
                default: 'startPin'
            },
            updateStartLineWaypoint: {
                type: 'boolean',
                title: 'Update the start line waypoints if the startLine is updated',
                default: true
            },
            createStartLineWaypoint: {
                type: 'boolean',
                title: 'Create the start line waypoints if the startLine is updated and the waypoint does not exist',
                default: true
            },
            period: {
                type: 'number',
                title: 'The subscription period in microseconds used for position and wind deltas',
                default: 1000
            },
            timer: {
                type: 'number',
                title: 'Start Timer default initial period in seconds',
                default: 300
            },
            timerSource: {
                type: 'string',
                title: 'Start timer',
                description: 'Whose start timer to use: racer\'s own; another plugin\'s, such as ' +
                    'signalk-garmin-race-timer-plugin, publishing navigation.racing.startTime, timeToStart ' +
                    'and status; or auto: another\'s while it publishes, racer\'s own when it has been ' +
                    'silent for 5 seconds. While another\'s is followed, racer\'s timer commands are refused.',
                enum: ['auto', 'racer', 'external'],
                default: 'auto'
            },
            maxSamples : {
                type: 'number',
                title: 'Number of samples to collect for VMG calculations',
                default: 600
            },
            maxSampleAge: {
                type: 'number',
                title: 'Minutes after which VMG samples are discarded',
                default: 10
            },
            maxPolarRatio: {
                type: 'number',
                title: 'Percentage of the polar above which a VMG sample is discarded, as the boat is probably motoring',
                default: 120
            },
            percentile: {
                type: 'number',
                title: 'Percentile used to select sample for VMG calculations (0-1)',
                default: 0.9
            },
            minSog: {
                type: 'number',
                title: 'Minimum speed over ground (SOG) in knots to consider for VMG calculations',
                default: 1.0
            },
            minVmg: {
                type: 'number',
                title: 'Minimum VMG component in m/s for a sample to be collected in that direction',
                default: 0.01
            },
            minEffectiveVmg: {
                type: 'number',
                title: 'Minimum effective VMG in knots used to estimate time to line',
                default: 0.5
            },
            maxDistance: {
                type: 'number',
                title: 'Maximum distance to line and/or line zone in meters to consider for VMG calculations',
                default: 2000
            },
            startVmgZoneAngle: {
                type: 'number',
                title: 'Angle of the start VMG zone\'s edges, in degrees below the line\'s extension off each end (90 is just the span of the line)',
                default: 60
            },
            showLaylines: {
                type: 'boolean',
                title: 'Show the lay lines to each end of the line in the webapp\'s line view, from the published tack and gybe angles (performance.beatAngle and performance.gybeAngle), or 45 degrees off the wind when they are not published, and the TWD',
                default: true
            },
            laylineWindDamping: {
                type: 'number',
                title: 'Damping of the true wind direction for the lay lines into the waypoint, in seconds, 0 for none. More is steadier, but slower to show a shift',
                default: 10
            },
            laylineBoatDamping: {
                type: 'number',
                title: 'Damping of the COG and SOG for the lay lines into the waypoint, in seconds, 0 for none. It starts afresh on a tack, a gybe or a turn',
                default: 5
            },
            laylineCurrent: {
                type: 'boolean',
                title: 'Allow for the current in the lay lines into the waypoint, when it is published on environment.current. A current worked out from the speed through the water is only as good as the log: 5% out looks like 0.3 knots of current at 6 knots',
                default: true
            },
            laylinePublishedLeeway: {
                type: 'boolean',
                title: 'Open the lay lines into the waypoint by the leeway, as published on performance.leeway or navigation.leewayAngle. Leave off when the true wind angle and the tack angle have the leeway in them already',
                default: false
            },
            laylineLeeway: {
                type: 'number',
                title: 'Leeway in degrees to open the lay lines into a windward waypoint by, when it is not published or not used. 0 for none',
                default: 0
            },
            clearance: {
                type: 'number',
                title: 'Boat lengths behind the line that a boat outside the start VMG zone, or OCS, approaches the zone from',
                default: 2
            },
            usePolars: {
                type: 'boolean',
                title: 'Use the active polar from signalk-polar-management, when it is installed, for the best VMGs',
                default: true
            },
            nearLineDistance: {
                type: 'number',
                title: 'Distance to line in nautical miles within which the line is calculated when the start timer is not counting down',
                default: 1
            },
            lines: {
                type: 'array',
                title: 'Named lines',
                description: 'Add zero or more named start lines',
                items: {
                    type: 'object',
                    title: 'Named line',
                    properties: {
                        startLineName: {
                            type: 'string',
                            title: 'Line name',
                        },
                        startLineStb: {
                            type: 'string',
                            title: 'Start line starboard-end (boat) waypoint name'
                        },
                        startLinePort: {
                            type: 'string',
                            title: 'Start line port-end (pin) waypoint name'
                        },
                        updateStartLineWaypoint: {
                            type: 'boolean',
                            title: 'Update the start line waypoints if the startLine is updated',
                            default: true
                        },
                        createStartLineWaypoint: {
                            type: 'boolean',
                            title: 'Create the start line waypoints if the startLine is updated and the waypoint does not exist',
                            default: true
                        },
                        startLineDescription: {
                            type: 'string',
                            title: 'Optional description'
                        }
                    },
                    required: ['startLineName', 'startLineStb', 'startLinePort']
                }
            }
        }
    }
    const { v4: uuidv4 } = require('uuid');
    const { courseReview, polarVmc, tackAngles } = require('./course');
    const { laylines } = require('./layline');
    const { createLayDamping } = require('./damping');
    const pluginVersion = require('./package.json').version;
    const {
        initRacer,
        toDegrees,
        toRadians,
        collectVmgSamples,
        resetVmgSamples,
        computeTimeToLine,
        startZoneDistances,
        effectiveVmg,
        vmgNames,
        getAllBestVmg,
        getBestVmgOverrides,
        setBestVmg,
        clearBestVmgOverrides,
        swapVmgEnds,
        setPolar,
        polarVmgs,
        getPolarVmgs,
        getTunedFactors,
        getVmgDetail,
    } = require('./racer');

    const unsubscribes = [];

    // Update meta data for non standard paths
    app.handleMessage('vessels.self', {
        context: "vessels.self",
        updates: [
            {
                timestamp: new Date().toISOString(),
                "meta": [
                    {
                        "path": "navigation.racing.startLineLength",
                        "value": {
                            "type": "number",
                            "units": "m",
                            "displayUnits": { "category": "length" },
                            "description": "Length of the start line",
                            "displayName": "Length of the start line",
                            "shortName": "SLL"
                        }
                    },
                    {
                        "path": "navigation.racing.distanceStartline",
                        "value": {
                            "type": "number",
                            "units": "m",
                            "displayUnits": { "category": "length" },
                            "description": "The distance from the nearest point of the hull to the start line, over the approach; negative when OCS",
                            "displayName": "Distance to the start line",
                            "shortName": "DTL"
                        }
                    },
                    {
                        "path": "navigation.racing.startApproach",
                        "value": {
                            "description": "The point of the hull the distance to the start line is measured from, as an offset (forward, starboard, m) from navigation.position, and the legs of its approach",
                            "displayName": "Start approach"
                        }
                    },
                    {
                        "path": "navigation.racing.startLineBearing",
                        "value": {
                            "type": "number",
                            "units": "rad",
                            "description": "Bearing of the start line, from the starboard end (boat) to the port end (pin)",
                            "displayName": "Start line bearing",
                            "shortName": "SLB"
                        }
                    },
                    {
                        "path": "navigation.racing.effectiveVmg.toLine",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "VMG the leg across to the line, towards the course side, was divided by: the collected best, or the VMG being sailed right now if that is better (after a leg back to the clearance, the collected best for the final leg up to the line)",
                            "displayName": "Effective VMG to line",
                            "shortName": "VMG>Line"
                        }
                    },
                    {
                        "path": "navigation.racing.effectiveVmg.awayFromLine",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "VMG the leg back away from the line (back behind it, when OCS) was divided by, when there is one; zero otherwise",
                            "displayName": "Effective VMG away from line",
                            "shortName": "VMG<Line"
                        }
                    },
                    {
                        "path": "navigation.racing.startVmgZone.angle",
                        "value": {
                            "type": "number",
                            "units": "rad",
                            "description": "Angle of the start VMG zone's edges, below the line's extension off each end",
                            "displayName": "Start VMG zone angle",
                            "shortName": "Zone"
                        }
                    },
                    {
                        "path": "navigation.racing.startVmgZone.clearance",
                        "value": {
                            "type": "number",
                            "units": "m",
                            "description": "How far behind the line a boat outside the start VMG zone, or OCS, is charged for approaching the zone from, before sailing up to the line",
                            "displayName": "Start clearance",
                            "shortName": "Clr"
                        }
                    },
                    {
                        "path": "navigation.racing.effectiveVmg.alongLine",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "VMG the along-line leg of the time to line was divided by, zero when inside the start VMG zone",
                            "displayName": "Effective VMG along line",
                            "shortName": "VMG>Zone"
                        }
                    },
                    {
                        "path": "navigation.racing.bestVmg.toCourseSide",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "Best VMG collected sailing across the start line towards the course side, used to estimate time to line",
                            "displayName": "Best VMG to course side",
                            "shortName": "VMG>Course"
                        }
                    },
                    {
                        "path": "navigation.racing.bestVmg.fromCourseSide",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "Best VMG collected sailing back across the start line away from the course side, used to estimate time to line when OCS",
                            "displayName": "Best VMG from course side",
                            "shortName": "VMG<Course"
                        }
                    },
                    {
                        "path": "navigation.racing.bestVmg.toPortEnd",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "Best VMG collected sailing along the line towards the port end (pin), used to estimate time to line",
                            "displayName": "Best VMG to port end",
                            "shortName": "VMG>Port"
                        }
                    },
                    {
                        "path": "navigation.racing.bestVmg.toStbEnd",
                        "value": {
                            "type": "number",
                            "units": "m/s",
                            "description": "Best VMG collected sailing along the line towards the starboard end (committee boat), used to estimate time to line",
                            "displayName": "Best VMG to stb end",
                            "shortName": "VMG>Stb"
                        }
                    },
                    {
                        "path": "navigation.racing.stbLineBias",
                        "value": {
                            "type": "number",
                            "units": "m",
                            "displayUnits": { "category": "length" },
                            "description": "Bias of the start line for the starboard end",
                            "displayName": "Bias of the start line for the starboard end",
                            "shortName": "Bias"
                        }
                    },
                    {
                        "path": "navigation.racing.nextLegHeading",
                        "value": {
                            "type": "number",
                            "units": "rad",
                            "description": "Heading of the next leg of the course",
                            "displayName": "Next Heading",
                            "shortName": "NextHDG",
                        }
                    },
                    {
                        "path": "navigation.racing.nextLegLength",
                        "value": {
                            "type": "number",
                            "units": "m",
                            "displayUnits": { "category": "length" },
                            "description": "Length of the next leg of the course",
                            "displayName": "Next Length",
                            "shortName": "NextLEN",
                        }
                    },
                    {
                        "path": "navigation.racing.nextLegTrueWindAngle",
                        "value": {
                            "type": "number",
                            "units": "rad",
                            "description": "TWA on the next leg of the course",
                            "displayName": "Next TWA",
                            "shortName": "NextTWA",
                        }
                    },
                    {
                        "path": "navigation.racing.layState",
                        "value": {
                            "type": "string",
                            "description": "How the point being sailed to can be reached: 'beat' or 'run' when it has to be tacked or gybed for, 'laying' when it can be laid on this tack, 'tackToLay' or 'gybeToLay' when it can on the other, 'unreachable' when the current is too strong",
                            "displayName": "Lay state",
                            "shortName": "Lay",
                        }
                    },
                    {
                        "path": "navigation.racing.timeToMark",
                        "value": {
                            "type": "number",
                            "units": "s",
                            "description": "Time to sail to the point being sailed to, by the lay line when it has to be tacked or gybed for",
                            "displayName": "Time to mark",
                            "shortName": "TTM",
                        }
                    },
                    {
                        "path": "navigation.racing.estimatedTimeOfArrival",
                        "value": {
                            "type": "string",
                            "units": "RFC 3339 (UTC)",
                            "format": "date-time",
                            "description": "When the point being sailed to will be reached, from the time to the mark",
                            "displayName": "Arrival at mark",
                            "shortName": "ETA",
                        }
                    },
                    {
                        "path": "navigation.racing.layPoint",
                        "value": {
                            "type": "object",
                            "description": "Position of the point the lay lines, lay state and lay courses are for",
                            "displayName": "Lay point",
                            "shortName": "LayPt",
                        }
                    },
                    {
                        "path": "navigation.racing.layCourse.starboard",
                        "value": {
                            "type": "number",
                            "units": "rad",
                            "description": "Course over the ground along the starboard tack lay line, allowing for the current",
                            "displayName": "Lay course starboard",
                            "shortName": "LayS",
                        }
                    },
                    {
                        "path": "navigation.racing.layCourse.port",
                        "value": {
                            "type": "number",
                            "units": "rad",
                            "description": "Course over the ground along the port tack lay line, allowing for the current",
                            "displayName": "Lay course port",
                            "shortName": "LayP",
                        }
                    },
                    {
                        "path": "navigation.racing.startTime",
                        "value": {
                            "type": "string",
                            "units": "RFC 3339 (UTC)",
                            "example": "2014-04-10T08:33:53.123Z",
                            "format": "date-time",
                            "pattern" : ".*Z$",
                            "description": "Time of the race start in RFC 3339 UTC only format ",
                            "displayName": "Start Time",
                            "shortName": "StartTime",
                        }
                    },
                    {
                        "path": "navigation.racing.timeToLine",
                        "value": {
                            "type": "number",
                            "units": "s",
                            "description": "Time to sail to the the line at best VMG",
                            "displayName": "Time to line",
                            "shortName": "TTS"
                        }
                    },
                    {
                        "path": "navigation.racing.timeToBurn",
                        "value": {
                            "type": "number",
                            "units": "s",
                            "description": "Time to delay before sailing to the the start line",
                            "displayName": "Time to burn",
                            "shortName": "TTB"
                        }
                    }
                ]
            }
        ]
    });

    // Meta for the manual adjustment sitting beside each best VMG. Generated, since it
    // is the same shape for all four directions.
    app.handleMessage('vessels.self', {
        context: "vessels.self",
        updates: [
            {
                timestamp: new Date().toISOString(),
                "meta": Object.keys(vmgNames).flatMap(name => [{
                    "path": `navigation.racing.bestVmg.${name}.override`,
                    "value": {
                        "type": "number",
                        "units": "m/s",
                        "description": `Manual adjustment standing in for the collected ${name} VMG, null when not adjusted`,
                        "displayName": `Best VMG ${name} adjustment`,
                        "shortName": "Adjusted"
                    }
                }, {
                    "path": `navigation.racing.polarVmg.${name}`,
                    "value": {
                        "type": "number",
                        "units": "m/s",
                        "description": `VMG ${name} from the active polar for the current wind, without the performance factor, null without a polar`,
                        "displayName": `Polar VMG ${name}`,
                        "shortName": "PolarVMG"
                    }
                }, {
                    "path": `navigation.racing.tunedPerformanceFactor.${name}`,
                    "value": {
                        "type": "number",
                        "units": "ratio",
                        "description": `Performance factor ${name}, tuned from the samples, that the polar VMG is multiplied by for the best VMG, null without a polar`,
                        "displayName": `Tuned performance factor ${name}`,
                        "shortName": "Factor"
                    }
                }])
            }
        ]
    });

    // send multiple deltas, each in the form of { path, value }
    // null values are preserved (meaningful in SignalK for clearing a value);
    // undefined values are dropped to avoid "Delta is missing value" warnings.
    function sendDeltas(updatesArray) {
        const values = updatesArray
            .filter(({value}) => value !== undefined)
            .map(({path, value}) => ({path, value}));

        if (values.length === 0) return;

        const delta = {
            context: 'vessels.self',
            updates: [
                {
                    source: {label: 'signalk-racer'},
                    timestamp: new Date().toISOString(),
                    values
                }
            ]
        };

        app.debug('Sending deltas:', JSON.stringify(delta));
        app.handleMessage('vessels.self', delta);
    }

    // Publish the best (collected or overridden) VMGs used to estimate time to line.
    // processPosition runs on every position delta, so only changed values are sent.
    function publishBestVmg(position = {}) {
        const best = state.startLine ? getAllBestVmg() : null;
        const overrides = state.startLine ? getBestVmgOverrides() : null;
        const deltas = [];

        const polar = state.startLine ? getPolarVmgs() : null;
        const factors = state.startLine ? getTunedFactors() : null;
        const round = (v) => v == null ? null : Math.round(v * 1000) / 1000;

        for (const name of Object.keys(vmgNames)) {
            const polarValue = round(polar?.[name]);
            if (state.publishedPolarVmg[name] !== polarValue) {
                state.publishedPolarVmg[name] = polarValue;
                deltas.push({path: `navigation.racing.polarVmg.${name}`, value: polarValue});
            }
            const factor = round(factors?.[name]);
            if (state.publishedTunedFactor[name] !== factor) {
                state.publishedTunedFactor[name] = factor;
                deltas.push({path: `navigation.racing.tunedPerformanceFactor.${name}`, value: factor});
            }

            const value = best ? Math.round(best[name] * 1000) / 1000 : null;
            if (state.publishedBestVmg[name] !== value) {
                state.publishedBestVmg[name] = value;
                deltas.push({path: `navigation.racing.bestVmg.${name}`, value});
            }

            // The manual adjustment behind that value, as a sibling of it, or null
            // when the value is straight from the collected samples.
            const raw = overrides ? overrides[name] : null;
            const override = raw == null ? null : Math.round(raw * 1000) / 1000;
            if (state.publishedBestVmgOverrides[name] !== override) {
                state.publishedBestVmgOverrides[name] = override;
                deltas.push({path: `navigation.racing.bestVmg.${name}.override`, value: override});
            }
        }

        // The two VMGs the time to line was actually divided by. These are what a client
        // needs to draw the legs the estimate was built from; the collected bests above
        // are only half the story, since the boat sailing better than its history right
        // now wins. Only published once there is a position to resolve them against.
        if (position.lineBearing != null) {
            const effective = effectiveVmg(position.cog, position.sog, position.lineBearing,
                position.toZoneVz, position.ocs, position.closestEnd, position.retreat > 0);
            for (const leg of ['toLine', 'alongLine', 'awayFromLine']) {
                const value = state.startLine ? Math.round(effective[leg] * 1000) / 1000 : null;
                if (state.publishedEffectiveVmg[leg] !== value) {
                    state.publishedEffectiveVmg[leg] = value;
                    deltas.push({path: `navigation.racing.effectiveVmg.${leg}`, value});
                }
            }
        }

        if (deltas.length > 0)
            sendDeltas(deltas);
    }

    // Clear the effective VMGs, which are only meaningful while the line is in play.
    function clearEffectiveVmg() {
        const deltas = [];
        for (const leg of ['toLine', 'alongLine', 'awayFromLine']) {
            if (state.publishedEffectiveVmg[leg] !== null) {
                state.publishedEffectiveVmg[leg] = null;
                deltas.push({path: `navigation.racing.effectiveVmg.${leg}`, value: null});
            }
        }
        if (deltas.length > 0)
            sendDeltas(deltas);
    }

    function samePosition(a, b) {
        return !!a && !!b && a.latitude === b.latitude && a.longitude === b.longitude;
    }

    // Decide what to do with the collected VMG samples when the line is rediscovered.
    // The samples belong to a particular pair of line ends, tracked as state.vmgLine, so
    // that writing our own waypoints - or an edit to an unrelated waypoint - does not
    // discard them, and an exchange of the ends relabels them instead of clearing them.
    function reconcileVmgSamples(startLine) {
        const previous = state.vmgLine;
        if (samePosition(previous?.port, startLine.port) && samePosition(previous?.stb, startLine.stb))
            return;

        if (samePosition(previous?.port, startLine.stb) && samePosition(previous?.stb, startLine.port)) {
            app.debug('start line ends exchanged: swapping VMG samples');
            swapVmgEnds();
        } else {
            app.debug('start line changed: resetting VMG samples');
            resetVmgSamples();
        }
        state.vmgLine = {port: startLine.port, stb: startLine.stb};
    }

    function waypointToPosition(waypoint) {
        if (
            waypoint &&
            waypoint.feature &&
            waypoint.feature.geometry &&
            waypoint.feature.geometry.type === 'Point' &&
            Array.isArray(waypoint.feature.geometry.coordinates) &&
            waypoint.feature.geometry.coordinates.length === 2
        ) {
            const [longitude, latitude] = waypoint.feature.geometry.coordinates;
            return {latitude, longitude};
        } else {
            return null;
        }
    }

    function toOtherEnd(end) {
        switch (end) {
            case 'port' :
                return 'stb';
            case 'stb' :
                return 'port';
            default:
                return null;
        }
    }

    function selfNumber(path) {
        const value = app.getSelfPath(path)?.value;
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    // How far behind the line a boat outside the start VMG zone, or OCS, approaches from:
    // boat lengths, from the boat's length overall, or 10 m a length when it is not known.
    function startClearance() {
        return (state.options?.clearance ?? 2) * (lengthOverall() ?? 10);
    }

    // The angle of the start VMG zone's edges below the line's extension, in degrees.
    function startVmgZoneAngle() {
        const angle = state.options?.startVmgZoneAngle;
        return typeof angle === 'number' && angle > 0 && angle <= 90 ? angle : 60;
    }

    function publishStartVmgZone(angle, clearance) {
        const values = {
            angle: angle == null ? null : Math.round(toRadians(angle) * 10000) / 10000,
            clearance: clearance == null ? null : Math.round(clearance * 10) / 10,
        };
        const deltas = [];
        for (const [key, value] of Object.entries(values)) {
            if (state.publishedStartVmgZone[key] !== value) {
                state.publishedStartVmgZone[key] = value;
                deltas.push({path: `navigation.racing.startVmgZone.${key}`, value});
            }
        }
        if (deltas.length > 0)
            sendDeltas(deltas);
    }

    // Follow signalk-polar-management's in-process service, announced through the
    // polarManagement property value. There is no npm dependency: without it, or without
    // an active polar, the best VMGs come from the samples alone.
    function discoverPolars() {
        if (state.options.usePolars === false || typeof app.onPropertyValues !== 'function')
            return;
        const unsubscribe = app.onPropertyValues('polarManagement', (history) => {
            const record = (history || []).findLast(entry => entry?.setter === 'signalk-polar-management');
            const service = record?.value;
            state.rawPolar = null;
            if (service?.apiVersion === 1 && service.available === true &&
                typeof service.activePolar === 'function' && typeof service.polar === 'function') {
                state.polarService = {service, active: service.activePolar()};
                app.debug('polar management service found');
            } else {
                state.polarService = null;
                app.debug('polar management service not available');
            }
        });
        if (typeof unsubscribe === 'function')
            unsubscribes.push(unsubscribe);
    }

    // The active polar without the performance factor, as a speedAt(tws, twa) function in
    // SI units, and the performance factor; or null when there is no active polar.
    function activePolar() {
        const polar = state.polarService;
        if (!polar) return null;
        try {
            const description = polar.active.describe();
            if (!description?.available) return null;
            const {id, sailplanId, performanceFactor, twsAxis} = description;
            if (state.rawPolar?.id !== id || state.rawPolar?.sailplanId !== sailplanId) {
                const handle = polar.service.polar(id, sailplanId ? {sailplanId} : {});
                state.rawPolar = {id, sailplanId, handle};
            }
            const handle = state.rawPolar.handle;
            const speedAt = (tws, twa) => {
                const value = handle.speedAt({tws, twa})?.value;
                return Number.isFinite(value) ? value : null;
            };
            // The polar's own best VMG angles upwind and downwind, radians.
            const targetAngles = (tws) => {
                try {
                    const value = typeof handle.targetsAt === 'function' ? handle.targetsAt({tws})?.value : null;
                    const beat = value?.beat?.twa, run = value?.run?.twa;
                    return Number.isFinite(beat) && Number.isFinite(run) ? {beatAngle: beat, gybeAngle: run} : null;
                } catch (err) {
                    return null;
                }
            };
            // The wind range the polar was measured over: ratios are only taken within it.
            const axis = Array.isArray(twsAxis) ? twsAxis.filter(Number.isFinite) : [];
            return {
                speedAt,
                targetAngles,
                performanceFactor: Number.isFinite(performanceFactor) ? performanceFactor : 1,
                minTws: axis.length ? Math.min(...axis) : null,
                maxTws: axis.length ? Math.max(...axis) : null,
            };
        } catch (err) {
            app.debug('polar unavailable: ' + err);
            return null;
        }
    }

    // Look the polar up for the current wind and line, setting it for the best VMGs, and
    // return what a sample taken now should be measured against: the raw polar VMG in each
    // direction, and the boat's speed ratio (speed through the water over the polar speed
    // at the angle sailed, or over the ground when there is no log or heading). Null
    // without a polar or wind, when the samples alone are used.
    function updatePolar(lineBearing, cog, sog) {
        const polar = activePolar();
        const tws = selfNumber('environment.wind.speedTrue');
        const twd = selfNumber('environment.wind.directionTrue');
        state.lastVmgInputs = {lineBearing, cog, sog, tws, twd, polar: !!polar};
        if (!polar || tws === null || twd === null) {
            setPolar(null);
            return null;
        }
        const vmg = polarVmgs(polar.speedAt, tws, twd, lineBearing);
        setPolar({vmg, performanceFactor: polar.performanceFactor});

        // Outside the wind range of the polar it is extrapolated, and least to be trusted: a
        // boat carrying its speed into a lull would score far above it. The polar is still
        // used for the best VMG, but no ratios are taken.
        const inRange = (polar.minTws === null || tws >= polar.minTws) &&
            (polar.maxTws === null || tws <= polar.maxTws);
        state.lastVmgInputs.ratiosTaken = inRange;
        if (!inRange)
            return null;

        let speedRatio = null;
        const stw = selfNumber('navigation.speedThroughWater');
        const heading = selfNumber('navigation.headingTrue');
        const speed = stw !== null && heading !== null ? stw : sog;
        const course = stw !== null && heading !== null ? heading : cog;
        if (Number.isFinite(speed) && Number.isFinite(course)) {
            const twa = Math.abs(Math.atan2(Math.sin(course - twd), Math.cos(course - twd)));
            const polarSpeed = polar.speedAt(tws, twa);
            if (polarSpeed > 0)
                speedRatio = speed / polarSpeed;
            Object.assign(state.lastVmgInputs, {
                speedSource: stw !== null && heading !== null ? 'water' : 'ground',
                speed, course, twa, polarSpeed, speedRatio,
            });
        }
        return {vmg, speedRatio};
    }

    function lengthOverall() {
        const length = app.getSelfPath('design.length')?.value;
        const overall = typeof length === 'number' ? length : length?.overall;
        return typeof overall === 'number' && Number.isFinite(overall) && overall > 0 ? overall : null;
    }

    // The beam, from design.beam, or HULL_BEAM_RATIO of the length when it is not known.
    function beamOf(length) {
        const beam = selfNumber('design.beam');
        return beam != null && beam > 0 ? beam : length * HULL_BEAM_RATIO;
    }

    // The heading the hull points along, in degrees: the true heading, else the course
    // over ground. Chosen on the values, as a heading that has dropped out stays with a
    // null value.
    function hullHeading() {
        const heading = selfNumber('navigation.headingTrue') ?? selfNumber('navigation.courseOverGroundTrue');
        return heading == null ? null : toDegrees(heading);
    }

    // The hull, as a triangle about navigation.position, which is taken to be the
    // Consistent Common Reference Point (CCRP): midships on the centreline, as the server
    // puts it when told where its antennas are. The bow is half the length forward of it,
    // and the stern corners half the length aft and half the beam either side.
    // Each point is an offset from the CCRP, forward and to starboard, in metres. Without
    // a length or a heading the CCRP is all there is.
    function hullPoints() {
        const length = lengthOverall();
        if (!length || hullHeading() == null)
            return [{point: 'ccrp', forward: 0, starboard: 0}];
        const half = length / 2;
        const halfBeam = beamOf(length) / 2;
        return [
            {point: 'bow', forward: half, starboard: 0},
            {point: 'starboardStern', forward: -half, starboard: halfBeam},
            {point: 'portStern', forward: -half, starboard: -halfBeam},
        ];
    }

    // Where a point of the hull is, from the CCRP.
    function hullPosition(position, offset) {
        const heading = hullHeading();
        if (heading == null || (!offset.forward && !offset.starboard))
            return position;
        let at = position;
        if (offset.forward)
            at = geolib.computeDestinationPoint(at, Math.abs(offset.forward), heading + (offset.forward > 0 ? 0 : 180));
        if (offset.starboard)
            at = geolib.computeDestinationPoint(at, Math.abs(offset.starboard), heading + (offset.starboard > 0 ? 90 : -90));
        return at;
    }

    function bowPosition(position) {
        return hullPosition(position, hullPoints()[0]);
    }

    function camelCase(name) {
        return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    }

    function complete(callback, statusCode, message, details) {
        const result = {state: statusCode === 200 ? 'SUCCESS' : 'FAILURE', statusCode, message, details};
        app.debug(JSON.stringify(result));
        return result;
    }

    function publishLineList() {
        const lines = namedLines();

        const payload = {
            // Stamped so a client can tell which build of the plugin is actually running.
            pluginVersion,
            startLineName: state.startLineName ?? null,
            active: state.lineActive,
            lines: lines.map(l => ({
                startLineName: l.startLineName,
                startLineDescription: l.startLineDescription || null
            }))
        };

        app.handleMessage('vessels.self', {
            context: "vessels.self",
            updates: [
                {
                    values: [
                        {
                            path: 'navigation.racing.lines',
                            value: payload
                        }
                    ]
                }
            ]
        });
    }
    
    // Set/create the waypoint for one end of the line, if we are configured to do so.
    // The cached waypoint ids stay bound to the configured waypoint *names*, so a
    // swap of the ends writes new positions into the same two waypoints.
    async function setEndWaypoint(end, position, startLine, updateWaypoint) {
        const startLineOptions = getStartLineOptions();
        if (!startLineOptions.updateStartLineWaypoint && !updateWaypoint) {
            app.debug('startline waypoint not updated');
            return;
        }

        try {
            const waypointConfig = `startLine${camelCase(end)}`;
            app.debug(`waypointConfig: ${waypointConfig}`);
            const waypointName = startLineOptions[waypointConfig];
            app.debug(`waypointName: ${waypointName}`);
            let waypointId = startLine ? startLine[end + 'Id'] : null;
            app.debug(`waypointId: ${waypointId}`);

            // If we have not cached the Id of the line end, then
            if (!waypointId) {
                // Get the ID of the last existing waypoint with the given name.
                const waypoints = await app.resourcesApi.listResources('waypoints', {});
                for (const [id, resource] of Object.entries(waypoints)) {
                    if (resource.name === waypointName) {
                        waypointId = id;
                        // don't break here as we want the last waypoint with the given name
                    }
                }
                app.debug(`waypointId: ${waypointId}`);
            }

            app.debug(`Startline waypoint to set ${end}(${waypointName}/${waypointId}): ${JSON.stringify(position)}`);

            const waypoint = {
                name: waypointName,
                feature: {
                    type: 'Feature',
                    geometry: {
                        type: 'Point',
                        coordinates: [position.longitude, position.latitude]
                    },
                    properties: {}
                },
                type: end === 'port' ? 'start-pin' : 'start-boat',
                position: {
                    latitude: position.latitude,
                    longitude: position.longitude
                }
            }

            app.debug(`waypoint: ${waypointId} -> ${end}/${waypointName} : ${JSON.stringify(waypoint)}`);

            if (!waypointId && startLineOptions.createStartLineWaypoint)
                waypointId = uuidv4();
            if (waypointId)
                await app.resourcesApi.setResource('waypoints', waypointId, waypoint);
            else
                app.debug('startline waypoint not created');
        } catch (err) {
            app.error(`Failed to set startline waypoint: ${err}`);
        }
    }

    // Put an absolute position
    async function putStartLineEnd(end, position, callback, updateWaypoint) {
        app.debug(`putStartLineEnd: ${end} ${JSON.stringify(position)}`);

        try {
            if (!end || !position || typeof position.latitude !== 'number' || typeof position.longitude !== 'number')
                return complete(callback, 400, 'Failed to put start line end: !end || !position');

            end = end.toLowerCase();
            if (end !== 'port' && end !== 'stb')
                return complete(callback, 400, 'Failed to put start line end: unknown end');

            // Setting an end is setting up a line, so a deactivated line comes back.
            if (!state.lineActive) {
                state.lineActive = true;
                publishLineList();
            }

            let startLine = state.startLine;
            if (startLine) {
                // We have a line, check if this end is the same?
                if (startLine[end].latitude === position.latitude && startLine[end].longitude === position.longitude) {
                    // Already there, which is what was asked for.
                    return complete(callback, 200, 'Put start line end: unchanged line end');
                }

                app.debug('update existing start line');
                let newStartline = {...startLine};
                newStartline[end] = position;
                startLine = newStartline;
            } else {
                app.debug('No startLine');
                // We don't have a line, so check if this is just an update for one end of the line?
                const thisEnd = app.getSelfPath(`navigation.racing.startLine${camelCase(end)}`);
                app.debug('thisEnd ', JSON.stringify(thisEnd));
                if (thisEnd && thisEnd.value && thisEnd.value.latitude === position.latitude && thisEnd.value.longitude === position.longitude) {
                    return complete(callback, 200, 'Put start line end: unchanged end');
                }

                // If we now have both ends, we have a line!
                const otherEnd = toOtherEnd(end);
                app.debug('otherEnd ', otherEnd);
                const otherEndPosition = app.getSelfPath(`navigation.racing.startLine${camelCase(otherEnd)}`);
                app.debug('otherEndPosition ', otherEndPosition);
                if (otherEndPosition && otherEndPosition.value) {
                    startLine = {};
                    startLine[end] = position;
                    startLine[otherEnd] = otherEndPosition.value;
                    app.debug('startLine ', JSON.stringify(startLine));
                }
            }

            // If we have a startLine, we can send deltas for this end and the length
            if (startLine) {
                app.debug('send start line');
                startLine.length = geolib.getPreciseDistance(startLine.port, startLine.stb, 0.1);
                startLine.bearing = geolib.getRhumbLineBearing(startLine.stb, startLine.port);
                state.startLine = startLine;
                sendDeltas([
                    {path: `navigation.racing.startLine${camelCase(end)}`, value: position},
                    {path: 'navigation.racing.startLineLength', value: startLine.length},
                    {path: 'navigation.racing.startLineBearing', value: toRadians(startLine.bearing)},
                ]);
            } else {
                // otherwise we can only send the delta for this end
                sendDeltas([
                    {path: `navigation.racing.startLine${camelCase(end)}`, value: position},
                ]);
            }

            // Set/create the waypoint if we are configured to do so
            await setEndWaypoint(end, position, startLine, updateWaypoint);

            // If we have a startLine, then process position against the new line
            if (startLine)
                processPosition(null);
            // Complete the handler successfully
            return complete(callback, 200, 'Put start line end: OK');
        } catch (err) {
            return complete(callback, 500, 'Put start line end: Failed ' + err);
        }
    }

    // Select a line by name (null or empty for the default line), or with active false
    // deactivate the line. Active true without a name reactivates the selected line.
    async function setStartLineName(context, path, args, callback) {
        try {
            app.debug('setStartLineName:', JSON.stringify(args));
            if (!args || typeof args !== 'object'
                || args.startLineName != null && typeof args.startLineName !== 'string'
                || args.active != null && typeof args.active !== 'boolean') {
                return complete(callback, 400, 'Failed to set the startLine name!');
            }
            const named = args.active == null || Object.hasOwn(args, 'startLineName');
            const name = named ? (args.startLineName || null) : state.startLineName;
            const active = args.active ?? true;

            if (!active) {
                state.startLineName = name;
                if (state.lineActive)
                    deactivateLine();
            } else if (!state.lineActive || state.startLineName !== name || !state.startLine) {
                // Selecting the line in use while it has no ends looks for them again.
                state.lineActive = true;
                state.startLineName = name;
                state.startLine = null;
                findLineAndThenProcess(null, true);
            }
            publishLineList();
            return complete(callback, 200, active ? 'Put start line name: OK' : 'Deactivate start line: OK');
        } catch (err) {
            return complete(callback, 500, 'Put start line name: Failed ' + err);
        }
    }

    async function setStartLine(context, path, args, callback) {
        try {
            app.debug('setStartLine:', JSON.stringify(args));
            if (!args || !args.end || typeof args.end !== 'string') {
                return complete(callback, 400, 'Failed to set the startLine: !end');
            }
            const end = args.end.toLowerCase();
            if (end !== 'port' && end !== 'stb') {
                return complete(callback, 400, 'Failed to set the startLine: unknown end');
            }

            // Get the position either as arg or as the current bow position
            let position = args.position;
            if (position === 'bow' || !position && !args.delta && !args.rotate ) {
                position = app.getSelfPath('navigation.position');
                app.debug('bowPosition:' + JSON.stringify(position));
                if (position)
                    position = bowPosition(position.value);
            }

            app.debug(`setStartLine[${end}] = ${JSON.stringify(position)} before translation/rotation`);
            const startLine = state.startLine ? state.startLine : getStartLine();

            // Do any rotations or length changes
            if (startLine && (args.delta || args.rotate)) {
                app.debug(`setStartLine[${end}] translate ${args.delta} and rotate ${args.rotate} of ${JSON.stringify(startLine)}`);
                const otherEnd = startLine[toOtherEnd(end)];
                const thisEnd = position ? position : startLine[end];

                const initialBearing = geolib.getRhumbLineBearing(otherEnd, thisEnd);
                const currentDistance = geolib.getDistance(otherEnd, thisEnd);

                const delta = (args.delta && typeof args.delta === 'number' && end === 'stb') ? -args.delta : args.delta;
                const newDistance = delta && typeof delta === 'number' ? (currentDistance + args.delta) : currentDistance;
                const newBearing = args.rotate && typeof args.rotate === 'number' ? (initialBearing + toDegrees(args.rotate)) : initialBearing;

                const newPosition = geolib.computeDestinationPoint(otherEnd, newDistance, newBearing);
                app.debug(`Moved/Rotated ${end} from ${JSON.stringify(position)} to ${JSON.stringify(newPosition)}`);
                position = newPosition;
            }

            if (position)
                return putStartLineEnd(end, position, callback, getStartLineOptions().updateStartLineWaypoint);
            return complete(callback, 500, 'Failed to set the startLine: No position');
        } catch (err) {
            return complete(callback, 500, 'Failed to set the startLine: ' + err);
        }
    }

    // Swap the port and starboard ends of the line, reversing its bearing.
    async function swapStartLineEnds(context, path, args, callback) {
        try {
            app.debug('swapStartLineEnds:', JSON.stringify(args));
            const startLine = state.startLine ? state.startLine : getStartLine();
            if (!startLine || !startLine.port || !startLine.stb)
                return complete(callback, 400, 'Failed to swap the startLine: no line');

            // Swap the positions. The cached waypoint ids stay bound to their configured
            // names, so each waypoint keeps its identity and receives the other position.
            const swapped = {...startLine, port: startLine.stb, stb: startLine.port};
            swapped.length = geolib.getPreciseDistance(swapped.port, swapped.stb, 0.1);
            swapped.bearing = geolib.getRhumbLineBearing(swapped.stb, swapped.port);
            app.debug(`swapped startLine: ${JSON.stringify(swapped)}`);
            state.startLine = swapped;

            // Every collected VMG sample is still valid, just relabelled. Record the
            // ends they now belong to, so the rescan triggered by our own waypoint
            // writes below sees no change and leaves them alone.
            swapVmgEnds();
            state.vmgLine = {port: swapped.port, stb: swapped.stb};

            // Send both ends together, so no consumer ever sees a half swapped line.
            sendDeltas([
                {path: 'navigation.racing.startLinePort', value: swapped.port},
                {path: 'navigation.racing.startLineStb', value: swapped.stb},
                {path: 'navigation.racing.startLineLength', value: swapped.length},
                {path: 'navigation.racing.startLineBearing', value: toRadians(swapped.bearing)},
            ]);

            await setEndWaypoint('port', swapped.port, swapped);
            await setEndWaypoint('stb', swapped.stb, swapped);

            processPosition(null);
            processWind();
            return complete(callback, 200, 'Swap start line ends: OK');
        } catch (err) {
            return complete(callback, 500, 'Failed to swap the startLine: ' + err);
        }
    }

    // Set, adjust or reset the best VMGs used to estimate time to line.
    async function setBestVmgCommand(context, path, args, callback) {
        try {
            app.debug('setBestVmgCommand:', JSON.stringify(args));
            if (!args)
                return complete(callback, 400, 'Failed to set best VMG: no value');

            if (args.command === 'clear') {
                // Throw away everything collected, not just the manual adjustments, so
                // the estimate starts again from what the boat does next.
                resetVmgSamples({pool: true});
                publishBestVmg();
                return complete(callback, 200, 'Cleared best VMG samples: OK');
            }

            if (args.command === 'reset') {
                // No vmg name clears every override.
                if (!clearBestVmgOverrides(args.vmg))
                    return complete(callback, 400, 'Failed to reset best VMG: unknown vmg');
                publishBestVmg();
                return complete(callback, 200, 'Reset best VMG: OK');
            }

            const value = setBestVmg(args.vmg, args);
            if (value === null)
                return complete(callback, 400, 'Failed to set best VMG: unknown vmg, or no value/delta');
            publishBestVmg();
            return complete(callback, 200, `Set best VMG ${args.vmg}: OK`);
        } catch (err) {
            return complete(callback, 500, 'Failed to set best VMG: ' + err);
        }
    }

    // Direct put to navigation.racing.bestVmg.<name>, accepting either a bare
    // number (m/s) or a {value} / {delta} object.
    function putBestVmg(name, value, callback) {
        try {
            const args = (value !== null && typeof value === 'object') ? value : {value};
            if (setBestVmg(name, args) === null)
                return complete(callback, 400, `Failed to put best VMG ${name}: invalid value`);
            publishBestVmg();
            return complete(callback, 200, `Put best VMG ${name}: OK`);
        } catch (err) {
            return complete(callback, 500, `Failed to put best VMG ${name}: ` + err);
        }
    }

    // At the gun, manual VMG adjustments give way to the collected samples.
    function clearBestVmgOverridesAtStart() {
        clearBestVmgOverrides();
        publishBestVmg();
    }

    // Whole seconds still to go until startTime, as a countdown shows them.
    function secondsToStart(startTime, now = Date.now()) {
        return Math.max(0, Math.ceil((Date.parse(startTime) - now) / 1000));
    }

    // Whose start timer is used: racer's own, another plugin's, or (auto) another's while it
    // publishes.
    function timerMode() {
        const mode = state.options?.timerSource;
        return mode === 'racer' || mode === 'external' ? mode : 'auto';
    }

    // Whether another plugin's start timer is followed, rather than racer's own run.
    function externalTimerActive(now = Date.now()) {
        const mode = timerMode();
        if (mode === 'racer' || !state.external)
            return false;
        return mode === 'external' || now - state.external.at <= EXTERNAL_TIMEOUT_MS;
    }

    const EXTERNAL_KEYS = {
        'navigation.racing.startTime': 'startTime',
        'navigation.racing.timeToStart': 'timeToStart',
        'navigation.racing.status': 'status',
        // signalk-racing-calculator's status, of its own vocabulary: see timer.js.
        'navigation.racing.raceStatus': 'status',
    };

    // A value from another plugin's start timer.
    function onExternalTimer(path, value, source) {
        const key = EXTERNAL_KEYS[path];
        if (!key)
            return;
        state.external = {...(state.external ?? {}), [key]: value, source, at: Date.now()};
        followExternalTimer();
    }

    // Racer's timer state follows the other timer's, and racer publishes no timer of its own:
    // the other's values are the ones on the paths. Who runs the timer is published as
    // navigation.racing.timerSource, for the webapp to say so and disable its timer buttons.
    function followExternalTimer() {
        if (!externalTimerActive())
            return;
        clearTimer();
        const before = state.timeToStart;
        const next = externalTimerState(state.external);
        state.timerRunning = next.timerRunning;
        state.startTime = next.startTime;
        state.timeToStart = next.timeToStart;
        if (next.timerRunning && before > 0 && next.timeToStart === 0)
            clearBestVmgOverridesAtStart();
        if (state.timerSource !== state.external.source) {
            state.timerSource = state.external.source;
            sendDeltas([{path: 'navigation.racing.timerSource', value: state.timerSource}]);
        }
    }

    // In auto mode, once the other timer has fallen silent, racer's own takes over from where
    // it had got to.
    function checkExternalTimer() {
        if (state.timerSource == null || externalTimerActive())
            return;
        state.timerSource = null;
        sendDeltas([{path: 'navigation.racing.timerSource', value: null}]);
        if (state.timerRunning && state.startTime && Date.parse(state.startTime) > Date.now()) {
            setTimer();
            sendDeltas([{path: 'navigation.racing.startTime', value: state.startTime}]);
        } else {
            sendDeltas([
                {path: 'navigation.racing.timeToStart', value: state.timeToStart},
                {path: 'navigation.racing.startTime', value: state.timerRunning ? state.startTime : null},
            ]);
        }
    }

    function clearTimer() {
        if (state.timerInterval)
            clearTimeout(state.timerInterval);
        state.timerInterval = null;
    }

    // While running, startTime is the source of truth: each tick works timeToStart out
    // from it again, so late ticks never accumulate, and the next tick is scheduled for
    // just after the next whole second before startTime.
    function setTimer() {
        clearTimer();
        if (!state.timerRunning || !state.startTime)
            return;
        const tick = () => {
            state.timerInterval = null;
            if (!state.timerRunning || !state.startTime)
                return;
            const now = Date.now();
            const timeToStart = secondsToStart(state.startTime, now);
            if (timeToStart !== state.timeToStart) {
                state.timeToStart = timeToStart;
                sendDeltas([{path: 'navigation.racing.timeToStart', value: state.timeToStart}]);
                if (state.timeToStart <= 0)
                    clearBestVmgOverridesAtStart();
            }
            if (state.timeToStart > 0) {
                const untilNext = Date.parse(state.startTime) - now - (state.timeToStart - 1) * 1000;
                state.timerInterval = setTimeout(tick, Math.max(1, untilNext));
            }
        };
        state.timeToStart = secondsToStart(state.startTime);
        tick();
    }

    async function startTimeCommand(context, path, args, callback) {
        // start / reset / sync
        try {
            app.debug('startTimerCommand:', JSON.stringify(args));
            if (externalTimerActive())
                return complete(callback, 409, `The start timer is run by ${state.external.source}`);
            if (!args || !args.command || typeof args.command !== 'string') {
                return complete(callback, 400, 'Failed to command timer: no command');
            }
            const command = args.command.toLowerCase();

            switch (command) {
                case 'start': {
                    const now = new Date();
                    const timeToStart = state.timeToStart ?? state.options.timer ?? 300;
                    const startTimestamp = new Date(now.getTime() + timeToStart * 1000).toISOString();

                    state.timerRunning = true;
                    state.startTime = startTimestamp;
                    state.timeToStart = timeToStart;

                    setTimer();
                    sendDeltas([
                        {path: 'navigation.racing.startTime', value: startTimestamp},
                        {path: 'navigation.racing.timeToStart', value: timeToStart}
                    ]);

                    return complete(callback, 200, 'start timer: OK');
                }
                case 'reset': {
                    state.timerRunning = false;
                    state.timeToStart = state.options.timer ?? 300;
                    clearTimer();

                    sendDeltas([
                        {path: 'navigation.racing.timeToStart', value: state.timeToStart},
                        {path: 'navigation.racing.startTime', value: null}
                    ]);
                    return complete(callback, 200, 'reset timer: OK');
                }

                case 'sync': {
                    if (!state.timerRunning || state.timeToStart == null)
                        return complete(callback, 500, 'sync timer: !running');

                    const rounded = Math.round(secondsToStart(state.startTime) / 60) * 60;
                    state.timeToStart = rounded;
                    state.startTime = new Date(Date.now() + rounded * 1000).toISOString();

                    setTimer();
                    sendDeltas([
                        {path: 'navigation.racing.timeToStart', value: state.timeToStart},
                        {path: 'navigation.racing.startTime', value: state.startTime}
                    ]);
                    return complete(callback, 200, 'sync timer: OK');
                }

                case 'set': {
                    const input = args.startTime;
                    if (!input) {
                        return complete(callback, 400, 'reset timer: !startTime');
                    }

                    const inputTime = new Date(input);
                    if (isNaN(inputTime)) {
                        return complete(callback, 400, 'reset timer: invalid startTime');
                    }

                    const secondsToGo = secondsToStart(inputTime.toISOString());

                    if (secondsToGo <= 0) {
                        state.timerRunning = false;
                        state.timeToStart = 0;
                        state.startTime = null;
                        sendDeltas([
                            {path: 'navigation.racing.timeToStart', value: 0},
                            {path: 'navigation.racing.startTime', value: null}
                        ]);
                        clearBestVmgOverridesAtStart();
                        return complete(callback, 200, 'set timer: Ignored negative start time');
                    }

                    state.timerRunning = true;
                    state.timeToStart = secondsToGo;
                    state.startTime = inputTime.toISOString();

                    setTimer();
                    sendDeltas([
                        {path: 'navigation.racing.timeToStart', value: state.timeToStart},
                        {path: 'navigation.racing.startTime', value: state.startTime}
                    ]);

                    return complete(callback, 200, 'set timer: OK');
                }

                case 'adjust': {
                    const delta = Number(args.delta);
                    if (isNaN(delta))
                        return complete(callback, 400, 'adjust timer: Cannot adjust invalid delta');

                    if (state.timeToStart == null)
                        return complete(callback, 400, 'adjust timer: Cannot adjust start time');

                    // A running countdown shifts its startTime, keeping its sub-second offset.
                    const nextStartTime = state.timerRunning && state.startTime
                        ? new Date(Date.parse(state.startTime) + delta * 1000).toISOString()
                        : null;
                    const nextTimeToStart = nextStartTime ? secondsToStart(nextStartTime) : state.timeToStart + delta;
                    if (nextTimeToStart <= 0)
                        return complete(callback, 200, 'adjust timer: Ignored negative start time');

                    state.timeToStart = nextTimeToStart;
                    if (nextStartTime)
                        state.startTime = nextStartTime;

                    const deltas = [
                        { path: 'navigation.racing.timeToStart', value: state.timeToStart }
                    ];
                    if (state.timerRunning && state.startTime) {
                        deltas.push({path: 'navigation.racing.startTime', value: state.startTime });
                    }
                    setTimer();

                    sendDeltas(deltas);

                    return complete(callback, 200, 'adjust timer: OK');
                }

                default : {
                    return complete(callback, 400, 'Failed to command timer: unknown command');
                }
            }
        } catch (err) {
            app.debug('startTimerCommand:', err);
            return complete(callback, 500, 'Failed to command timer: ' + err.message);
        }
    }

    // Stop using the line: its ends and everything worked out from it are cleared, but
    // the waypoints are left alone, so it can be selected again.
    function deactivateLine() {
        app.debug('deactivateLine');
        state.lineActive = false;
        state.startLine = null;
        sendDeltas([
            {path: 'navigation.racing.startLinePort', value: null},
            {path: 'navigation.racing.startLineStb', value: null},
            {path: 'navigation.racing.startLineLength', value: null},
            {path: 'navigation.racing.startLineBearing', value: null},
        ]);
        clearLineDeltas(true);
    }

    function findLineAndThenProcess(position, alwaysFindLine = false) {
        if (!state.lineActive)
            return;
        if (!state.startLine || alwaysFindLine) {
            app.resourcesApi.listResources(
                'waypoints',
                {}
            ).then(data => {
                // Deactivated while the waypoints were being listed.
                if (!state.lineActive)
                    return;
                state.wayPointsScanned = true;

                const startLine = {
                    stb: null,
                    port: null,
                    length: null,
                    bearing: null,
                }
                const startLineOptions = getStartLineOptions();
                app.debug(`Start Line Options [${state.startLineName}]:`, JSON.stringify(startLineOptions));
                for (const [key, value] of Object.entries(data)) {
                    app.debug(`WAYPOINT: ${key}, Value:`, JSON.stringify(value));
                    if (value.name === startLineOptions.startLinePort) {
                        let pos = waypointToPosition(value);
                        if (pos) {
                            startLine.portId = key;
                            startLine.port = pos;
                        }
                    }
                    if (value.name === startLineOptions.startLineStb) {
                        let pos = waypointToPosition(value);
                        if (pos) {
                            startLine.stbId = key;
                            startLine.stb = pos;
                        }
                    }
                }

                let deltas;
                if (startLine.port && startLine.stb) {
                    startLine.length = geolib.getPreciseDistance(startLine.port, startLine.stb, 0.1);
                    startLine.bearing = geolib.getRhumbLineBearing(startLine.stb, startLine.port);

                    app.debug(`STARTLINE: startLinePort: ${JSON.stringify(startLine)}`);
                    state.startLine = startLine;
                    reconcileVmgSamples(startLine);
                    deltas = [
                        {path: 'navigation.racing.startLinePort', value: startLine.port},
                        {path: 'navigation.racing.startLineStb', value: startLine.stb},
                        {path: 'navigation.racing.startLineLength', value: startLine.length},
                        {path: 'navigation.racing.startLineBearing', value: toRadians(startLine.bearing)},
                    ].filter(entry => entry.value !== null && entry.value !== undefined);
                } else {
                    app.debug(`STARTLINE: undefined`);
                    state.startLine = null;
                    deltas = [
                        {path: 'navigation.racing.startLinePort', value: null},
                        {path: 'navigation.racing.startLineStb', value: null},
                        {path: 'navigation.racing.startLineLength', value: null},
                        {path: 'navigation.racing.startLineBearing', value: null},
                    ];
                }
                if (deltas.length > 0) {
                    sendDeltas(deltas);
                    processPosition(position);
                    processWind();
                }
            }).catch(err => {
                app.error(err);
            });
        } else {
            processPosition(position);
        }
    }

    /**
     * Whether the line is worth calculating: always while the start timer is counting
     * down, otherwise only within nearLineDistance of it. The active route plays no part:
     * its point index says nothing reliable about where the start is.
     */
    function isLineInPlay(distanceToLine) {
        if (state.timerRunning && state.timeToStart > 0)
            return true;
        const nearLine = (state.options.nearLineDistance ?? 1) * 1852;
        return distanceToLine != null && Math.abs(distanceToLine) <= nearLine;
    }

    /**
     * The approach to the line from one point of the hull, as startZoneDistances resolves
     * it, with the end of the line that point is nearer to.
     */
    function approachFrom(point, startLine, clearance, zoneAngle) {
        const toPort = geolib.getPreciseDistance(point, startLine.port, 0.1);
        const toStb = geolib.getPreciseDistance(point, startLine.stb, 0.1);
        const closestEnd = toPort < toStb ? 'port' : 'stb';
        const toEnd = Math.min(toPort, toStb);
        let angle;
        if (toEnd === 0) {
            // On the end itself, as just after pinging it: there is no bearing to it,
            // but the line is right here.
            angle = 90;
        } else if (closestEnd === 'port') {
            angle = geolib.getRhumbLineBearing(point, startLine.port) - startLine.bearing;
        } else {
            angle = 180 - (geolib.getRhumbLineBearing(point, startLine.stb) - startLine.bearing);
        }
        angle = ((angle + 180) % 360 + 360) % 360 - 180;

        // The start VMG zone lies between a line off each end at startVmgZoneAngle
        // (60 degrees) below the line's extension.
        // - Inside the zone, distanceToLine = perpendicular to the line (or extension).
        // - Outside it, back to the clearance depth if shallower than that (tapering to
        //   nothing at the zone's edge), along the line at that depth into the zone,
        //   then up to the line.
        // - When OCS, back across the line to the full clearance, then the same.
        // distanceToLine is the total of those legs, or minus the distance over the
        // line when OCS.
        // The geometry itself lives in racer.js so it can be unit tested.
        const approach = startZoneDistances(toEnd, angle, clearance, zoneAngle);
        // Never -0: a point on the line is on it, not over it.
        if (approach.distanceToLine === 0)
            approach.distanceToLine = 0;
        return {...approach, closestEnd};
    }

    /**
     * The approach as navigation.racing.startApproach: the point of the hull it is
     * measured from, as an offset from navigation.position (the CCRP), and its legs in
     * the order they are sailed. A client draws it from that alone.
     */
    function startApproachValue({ocs, retreat, toZoneVz, depth, closestEnd, offset}) {
        const round = (metres) => Math.round(metres * 10) / 10;
        const length = lengthOverall();
        const legs = [];
        if (retreat > 0)
            legs.push({leg: 'awayFromLine', distance: round(retreat)});
        if (toZoneVz > 0)
            legs.push({leg: 'alongLine', distance: round(toZoneVz),
                towards: closestEnd === 'port' ? 'stb' : 'port'});
        if (depth > 0)
            legs.push({leg: 'toLine', distance: round(depth)});
        return {
            ocs,
            closestEnd,
            point: offset.point,
            offset: {forward: round(offset.forward), starboard: round(offset.starboard)},
            hull: length ? {length, beam: round(beamOf(length))} : null,
            legs,
        };
    }

    function processPosition(position) {
        if (!position) {
            position = app.getSelfPath('navigation.position');
            app.debug('POSITION:' + JSON.stringify(position));
            position = position ? position.value : null;
        }

        const startLine = state.startLine;

        app.debug(`processPosition ${JSON.stringify(position)} to ${JSON.stringify(startLine)}`);
        if (position && startLine) {
            // The DTL is measured from whichever point of the hull is nearest the line,
            // by the approach below: the bow as a rule, but a stern corner when sailing
            // away from the line, and the point furthest over it when OCS.
            const clearance = startClearance();
            const zoneAngle = startVmgZoneAngle();
            let nearest = null;
            for (const offset of hullPoints()) {
                const approach = approachFrom(hullPosition(position, offset), startLine, clearance, zoneAngle);
                if (!nearest || approach.distanceToLine < nearest.distanceToLine)
                    nearest = {...approach, offset};
            }
            const {ocs, perpToLineVx, retreat, toZoneVz, depth, distanceToLine, closestEnd} = nearest;
            app.debug('distanceToLine:' + distanceToLine);
            if (!isLineInPlay(distanceToLine)) {
                clearLineDeltas();
                return;
            }
            state.distanceToLine = distanceToLine;
            state.lastLeg = {ocs, retreat, toZoneVz, depth, perpToLineVx, closestEnd, clearance, zoneAngle};

            // Collect VMG samples
            const cog = app.getSelfPath("navigation.courseOverGroundTrue")?.value;
            const sog = app.getSelfPath("navigation.speedOverGround")?.value;
            const polar = updatePolar(startLine.bearing, cog, sog);
            if (cog != null && sog != null) {
                collectVmgSamples(cog, sog, startLine.bearing, toZoneVz, perpToLineVx, polar);
            }
            const ttl = computeTimeToLine(cog, sog, startLine.bearing, toZoneVz, perpToLineVx, ocs, closestEnd,
                state.timeToStart ?? 0, depth);
            // Time to burn stands when OCS too: the time to line is then the time to get
            // back over the line from the course side, so the spare time before you have
            // to turn and do it is just as real - and goes negative when you have left it
            // too late, which is exactly when it is worth reading.
            const ttb = state.timerRunning && state.timeToStart > 0 && ttl != null ? (state.timeToStart - ttl) : null;

            sendDeltas([
                {path: 'navigation.racing.distanceStartline', value: distanceToLine},
                {path: "navigation.racing.timeToLine", value: ttl},
                {path: "navigation.racing.timeToBurn", value: ttb},
                {path: 'navigation.racing.startApproach', value: startApproachValue(nearest)}
            ]);
            publishBestVmg({ocs, retreat, toZoneVz, closestEnd, cog, sog, lineBearing: startLine.bearing});
            publishStartVmgZone(zoneAngle, clearance);

        } else {
            clearLineDeltas();
        }
    }

    function clearLineDeltas(force = false) {
        if (state.distanceToLine == null && !force)
            return;
        state.distanceToLine = null;
        sendDeltas([
            {path: 'navigation.racing.distanceStartline', value: null},
            {path: 'navigation.racing.stbLineBias', value: null},
            {path: 'navigation.racing.timeToLine', value: null},
            {path: 'navigation.racing.timeToBurn', value: null},
            {path: 'navigation.racing.startApproach', value: null},
        ]);
        publishBestVmg();
        clearEffectiveVmg();
        publishStartVmgZone(null, null);
    }

    function processWind(twd) {
        if (twd === undefined) {
            twd = app.getSelfPath('environment.wind.directionTrue');
            app.debug('TWD:' + JSON.stringify(twd));
            twd = twd ? twd.value : null;
        }

        // A TWD of 0 is a northerly, so test for a number rather than truthiness.
        if (!Number.isFinite(twd))
            return;

        let nextTwa = null;
        const activeRoute = state.activeRoute;
        if (activeRoute && activeRoute.nextLegHeading) {
            nextTwa = (540 + toDegrees(twd) - activeRoute.nextLegHeading) % 360 - 180;
            app.debug(`nextTwa: ${nextTwa}`);
        }

        let bias = null;
        const startLine = state.startLine;
        if (startLine && isLineInPlay(state.distanceToLine)) {
            app.debug(`processWind ${twd} to ${JSON.stringify(startLine)}`);
            bias = - startLine.length * Math.cos(toRadians(startLine.bearing) - twd);
        }

        sendDeltas([
            {path: 'navigation.racing.stbLineBias', value: bias},
            {path: 'navigation.racing.nextLegTrueWindAngle', value: toRadians(nextTwa)},
        ].filter(entry => entry.value !== null && entry.value !== undefined));
    }

    function processRoute(activeRoute) {
        if (activeRoute) {
            // e.g. {"href":"/resources/routes/a12eefe7-8fd3-49f7-81af-ce1f3440d3ff","name":"Course 1","reverse":false,"pointIndex":1,"pointTotal":5}
            const nextPointIndex = activeRoute.pointIndex + 1;
            if (nextPointIndex < 0 || nextPointIndex === activeRoute.pointTotal) {
              activeRoute.nextLegHeading = null;
              sendDeltas([
                {path: 'navigation.racing.nextLegHeading', value: null},
                {path: 'navigation.racing.nextLegLength', value: null},
                {path: 'navigation.racing.nextLegTrueWindAngle', value: null}
              ]);
              processPosition();
              return;
            }

            const routeId = activeRoute.href.split('/').pop(); //  e.g. "a12eefe7-8fd3-49f7-81af-ce1f3440d3ff"
            app.debug('processRoute:' + routeId);
            app.resourcesApi.getResource('routes', routeId).then(route => {
                app.debug('found active route:', JSON.stringify(route));
                // e.g. {
                // name:"Course 1",
                // description:"Test race course",
                // distance:3027,
                // feature:{
                //   type:"Feature",
                //   geometry:{
                //     type:"LineString",
                //     coordinates:[[151.27,-33.80],[151.28,-33.81],[151.27,-33.80],[151.27,-33.80],[151.27,-33.80]]},
                //     properties:{
                //       coordinatesMeta:[
                //         {href:"/resources/waypoints/bb35d9d0-c04e-4721-89f2-a1d8e697ab81"},
                //         {href:"/resources/waypoints/65082ddd-6fa6-4538-9a01-49d5d795b0bb"},
                //         {href:"/resources/waypoints/0bbce508-67c6-4f03-8de0-fb0532f88917"},
                //         {href:"/resources/waypoints/602ee562-c6dc-42c3-a775-512597063ca4"},
                //         {href:"/resources/waypoints/2e3cf194-8835-498d-abaa-a5d2104550b3"}
                //       ]
                //     },
                //     id:""
                //   },
                //   timestamp:"2025-06-09T22:22:54.739Z",
                //   $source:"resources-provider"}
                const coordinates = route.feature.geometry.coordinates;
                const fromIndex = activeRoute.reverse ? activeRoute.pointTotal - activeRoute.pointIndex - 1 : activeRoute.pointIndex;
                const toIndex = activeRoute.reverse ? activeRoute.pointTotal - nextPointIndex - 1 : nextPointIndex;
                const [fromLongitude, fromLatitude] = coordinates[fromIndex];
                const [toLongitude, toLatitude] = coordinates[toIndex];
                app.debug(`from: {longitude:${fromLongitude}, latitude:${fromLatitude}}, to: {longitude:${toLongitude}, latitude:${toLatitude}}`);
                const nextLegHeading = geolib.getRhumbLineBearing(
                    {latitude: fromLatitude, longitude: fromLongitude},
                    {latitude: toLatitude, longitude: toLongitude});
                const nextLegLength = geolib.getPreciseDistance(
                    {latitude: fromLatitude, longitude: fromLongitude},
                    {latitude: toLatitude, longitude: toLongitude}, 0.1);
                app.debug(`nextLegHeading: ${nextLegHeading}, nextLegLength: ${nextLegLength}`);

                activeRoute.nextLegHeading = nextLegHeading;
                state.activeRoute = activeRoute;
                sendDeltas([
                    {path: 'navigation.racing.nextLegHeading', value: toRadians(nextLegHeading)},
                    {path: 'navigation.racing.nextLegLength', value: nextLegLength},
                    {path: 'navigation.racing.nextLegTrueWindAngle', value: null}
                ]);
                processWind();
            }).catch(err => {
                app.error(err);
            });
        } else {
            state.activeRoute = null;
            sendDeltas([
                {path: 'navigation.racing.nextLegHeading', value: null},
                {path: 'navigation.racing.nextLegLength', value: null},
                {path: 'navigation.racing.nextLegTrueWindAngle', value: null}
            ]);
            processPosition(null);
        }
    }
    
    // The named lines in the settings, which leave them out altogether until there is one.
    function namedLines() {
        return Array.isArray(state.options.lines) ? state.options.lines : [];
    }

    function getStartLineOptions() {
        app.debug("getStartLineOptions for ", state.startLineName);
        for (const lineOption of namedLines()) {
            if (lineOption.startLineName === state.startLineName) {
                app.debug("lineOption: ", JSON.stringify(lineOption));
                return lineOption;
            }
        }
        app.debug("lineOption: ", JSON.stringify(state.options));
        return state.options;
    }

    function getStartLine() {
        const stbEnd = app.getSelfPath(`navigation.racing.startLineStb`);
        const portEnd = app.getSelfPath(`navigation.racing.startLinePort`);
        if (stbEnd && stbEnd.value && portEnd && portEnd.value) {
            let startLine = { stb: stbEnd.value, port: portEnd.value};
            startLine.length = geolib.getPreciseDistance(startLine.port, startLine.stb, 0.1);
            startLine.bearing = geolib.getRhumbLineBearing(startLine.stb, startLine.port);
            state.startLine = startLine;
            app.debug('found startLine ', JSON.stringify(startLine));
            return startLine;
        }
        return null;
    }

    // The active route, from the server's Course API. Servers that keep the course only in
    // the v2 API do not publish navigation.course.activeRoute in the v1 data model, so ask
    // the Course API, and fall back to the v1 path for servers without getCourse.
    async function currentActiveRoute() {
        return (await currentCourse()).activeRoute;
    }

    // The active route and the position of the point being sailed to, as above.
    async function currentCourse() {
        if (typeof app.getCourse === 'function') {
            try {
                const course = await app.getCourse();
                return {activeRoute: course?.activeRoute ?? null, nextPoint: course?.nextPoint?.position ?? null};
            } catch (err) {
                app.debug('getCourse: ' + err);
            }
        }
        const nextPoint = app.getSelfPath('navigation.course.nextPoint')?.value?.position
            ?? app.getSelfPath('navigation.courseGreatCircle.nextPoint.position')?.value
            ?? app.getSelfPath('navigation.courseRhumbline.nextPoint.position')?.value ?? null;
        return {activeRoute: app.getSelfPath('navigation.course.activeRoute')?.value ?? null, nextPoint};
    }

    // Follow the active route and the point being sailed to from the Course API: at once when a
    // subscription says the course has changed, and in case it doesn't, as on servers that keep
    // the course only in the v2 API, every few seconds.
    function checkActiveRoute(changed = false) {
        const now = Date.now();
        if (!changed && state.activeRouteChecked && now - state.activeRouteChecked < 5000)
            return;
        state.activeRouteChecked = now;
        currentCourse().then(({activeRoute, nextPoint}) => {
            const last = state.nextPoint;
            state.nextPoint = Number.isFinite(nextPoint?.latitude) && Number.isFinite(nextPoint?.longitude)
                ? nextPoint : null;
            // The lay lines into the new point now, rather than at the next position.
            if (last?.latitude !== state.nextPoint?.latitude || last?.longitude !== state.nextPoint?.longitude)
                processLaylines(app.getSelfPath('navigation.position')?.value);
            const key = activeRoute
                ? `${activeRoute.href}|${activeRoute.pointIndex}|${activeRoute.reverse}`
                : null;
            if (key === state.activeRouteKey)
                return;
            state.activeRouteKey = key;
            processRoute(activeRoute);
        }).catch(err => app.debug('active route: ' + err));
    }

    // The tack and gybe angles for the lay lines, radians, re-resolved every few seconds:
    // as published, else the polar's best VMG angles in the wind, else 45 and 135 degrees.
    // With a polar, the target speed through the water at any TWA in that wind too, m/s.
    function laylineAngles() {
        const now = Date.now();
        if (!state.laylineAngles || now - state.laylineAngles.at > 5000) {
            const polar = activePolar();
            const tws = selfNumber('environment.wind.speedTrue');
            const angles = tackAngles({
                beatAngle: selfNumber('performance.beatAngle'),
                gybeAngle: selfNumber('performance.gybeAngle'),
                polarAngles: polar && tws !== null ? polar.targetAngles(tws) : null,
                speedAt: polar && tws !== null ? (twa) => polar.speedAt(tws, twa) : null,
            });
            const beat = toRadians(angles.beatAngle), gybe = toRadians(angles.gybeAngle);
            const speedAt = polar && tws !== null ? (twa) => {
                const speed = polar.speedAt(tws, twa);
                return speed === null ? null : speed * polar.performanceFactor;
            } : null;
            state.laylineAngles = {at: now, beat, gybe, speedAt};
        }
        return state.laylineAngles;
    }

    // Closing on the point being sailed to: the bearing and distance to it, the VMC now (over
    // the ground, as that is what closes the distance), and the best VMC the polar allows in
    // the live wind, on each tack. Null when there is no point being sailed to.
    function waypointVmc() {
        const mark = state.nextPoint;
        const position = app.getSelfPath('navigation.position')?.value;
        if (!mark || !Number.isFinite(position?.latitude) || !Number.isFinite(position?.longitude))
            return null;
        const btw = geolib.getRhumbLineBearing(position, mark);
        const dtw = geolib.getPreciseDistance(position, mark, 0.1);
        const cog = selfNumber('navigation.courseOverGroundTrue');
        const sog = selfNumber('navigation.speedOverGround');
        const vmcNow = cog != null && sog != null ? sog * Math.cos(cog - toRadians(btw)) : null;
        const twd = selfNumber('environment.wind.directionTrue');
        const tws = selfNumber('environment.wind.speedTrue');
        const polar = activePolar();
        const vmc = polar && twd != null && tws != null
            ? polarVmc(btw, toDegrees(twd), (twa) => {
                const speed = polar.speedAt(tws, twa);
                return speed == null ? null : speed * polar.performanceFactor;
            })
            : null;
        const best = vmc?.best ?? null;
        return {
            btw, dtw, vmcNow,
            best,
            other: vmc?.other ?? null,
            ratio: vmcNow != null && best?.vmc > 0 ? vmcNow / best.vmc : null,
            time: best?.vmc > 0 ? dtw / best.vmc : null,
        };
    }

    // The distance and time to the lay lines into the point being sailed to, from the bow, on
    // the COG and SOG now and allowing for the current (see layline.js), published on the
    // spec's navigation.racing.layline and oppositeLayline paths. With them, the time to the
    // mark that way, whether it can be laid, and the course over the ground on each tack that
    // the lay lines run along, to draw them with; and last the point they are all for, as the
    // course can move on a little before this follows. Cleared once when they can't be worked
    // out.
    // The wind, COG and SOG and current are damped for these alone: damping the distances and
    // times instead would smear them across a tack, where they rightly jump.
    function processLaylines(position) {
        const damping = (name, otherwise) => {
            const seconds = state.options?.[name];
            return Number.isFinite(seconds) && seconds >= 0 ? seconds : otherwise;
        };
        state.layDamping ??= createLayDamping();
        const leeway = publishedLeeway();
        const damped = state.layDamping.update({
            cog: selfNumber('navigation.courseOverGroundTrue'),
            sog: selfNumber('navigation.speedOverGround'),
            headingTrue: selfNumber('navigation.headingTrue'),
            twd: selfNumber('environment.wind.directionTrue'),
            current: state.options?.laylineCurrent === false ? null : currentWithoutLeeway(leeway
                ?? setLeeway(selfNumber('navigation.headingTrue'), selfNumber('environment.wind.directionTrue'))),
            leeway,
        }, {wind: damping('laylineWindDamping', 10), boat: damping('laylineBoatDamping', 5)}, Date.now());
        const mark = state.nextPoint;
        let result = null;
        if (mark && Number.isFinite(position?.latitude) && Number.isFinite(position?.longitude)) {
            const angles = laylineAngles();
            const bow = bowPosition(position);
            const bearing = toRadians(geolib.getRhumbLineBearing(bow, mark));
            result = laylines({
                bearing,
                distance: geolib.getPreciseDistance(bow, mark, 0.1),
                cog: damped.cog,
                sog: damped.sog,
                twd: damped.twd,
                beatAngle: angles.beat,
                gybeAngle: angles.gybe,
                headingTrue: selfNumber('navigation.headingTrue'),
                speedAt: angles.speedAt,
                current: damped.current,
                leeway: damped.leeway ?? setLeeway(bearing, damped.twd),
            });
        }
        if (!result && !state.laylinesPublished)
            return;
        state.laylinesPublished = !!result;
        sendDeltas([
            {path: 'navigation.racing.layline.distance', value: result?.layline.distance ?? null},
            {path: 'navigation.racing.layline.time', value: result?.layline.time ?? null},
            {path: 'navigation.racing.oppositeLayline.distance', value: result?.oppositeLayline.distance ?? null},
            {path: 'navigation.racing.oppositeLayline.time', value: result?.oppositeLayline.time ?? null},
            {path: 'navigation.racing.layState', value: result?.state ?? null},
            {path: 'navigation.racing.timeToMark', value: result?.timeToMark ?? null},
            {path: 'navigation.racing.estimatedTimeOfArrival', value: result?.timeToMark != null
                ? new Date(Date.now() + result.timeToMark * 1000).toISOString() : null},
            {path: 'navigation.racing.layCourse.starboard', value: result?.courses.starboard ?? null},
            {path: 'navigation.racing.layCourse.port', value: result?.courses.port ?? null},
            {path: 'navigation.racing.layPoint', value: result
                ? {latitude: mark.latitude, longitude: mark.longitude} : null},
        ]);
    }

    // A route's points in the route's own order, each named from the waypoint it refers to
    // when there is one. The route holds copies of the waypoints' positions, which is what
    // the Course API navigates to, so those are used; a waypoint moved since the route was
    // made is reported with how far it has moved.
    async function routePoints(routeId) {
        const route = await app.resourcesApi.getResource('routes', routeId);
        const coordinates = route?.feature?.geometry?.coordinates || [];
        const meta = route?.feature?.properties?.coordinatesMeta || [];
        const points = [];
        for (let i = 0; i < coordinates.length; i++) {
            const [longitude, latitude] = coordinates[i];
            const position = {latitude, longitude};
            const point = {name: meta[i]?.name ?? null, position, moved: null};
            const href = meta[i]?.href;
            if (typeof href === 'string' && href.includes('/waypoints/')) {
                try {
                    const waypoint = await app.resourcesApi.getResource('waypoints', href.split('/').pop());
                    point.name = waypoint?.name ?? point.name;
                    const now = waypointToPosition(waypoint);
                    if (now) {
                        const moved = geolib.getPreciseDistance(position, now, 0.1);
                        if (moved >= 1) point.moved = moved;
                    }
                } catch (err) {
                    app.debug(`route ${routeId} waypoint ${href}: ${err}`);
                }
            }
            points.push(point);
        }
        return {name: route?.name ?? null, description: route?.description ?? null, points};
    }

    // The bearing and distance to the next point as published by others: the server's
    // Course API, or a chart plotter over NMEA (e.g. 0183 RMB/BWC, NMEA 2000 PGN 129284).
    function publishedNextPoint() {
        const read = (path) => {
            const v = app.getSelfPath(path);
            return typeof v?.value === 'number' && Number.isFinite(v.value) ? {value: v.value, source: v.$source ?? null} : null;
        };
        const result = [];
        for (const [label, prefix] of [
            ['Course API', 'navigation.course.calcValues'],
            ['Great circle', 'navigation.courseGreatCircle.nextPoint'],
            ['Rhumb line', 'navigation.courseRhumbline.nextPoint'],
        ]) {
            const bearing = read(`${prefix}.bearingTrue`);
            const distance = read(`${prefix}.distance`);
            if (bearing || distance)
                result.push({label, bearing: bearing?.value ?? null, distance: distance?.value ?? null,
                    source: bearing?.source ?? distance?.source});
        }
        return result;
    }

    // Whether a node of the data model has been updated lately, or doesn't say.
    function isRecent(node) {
        return !(Date.now() - Date.parse(node?.timestamp) > MAX_DRIFT_AGE_MS);
    }

    function recentNumber(path) {
        return isRecent(app.getSelfPath(path)) ? selfNumber(path) : null;
    }

    // signalk-derived-data has no way to tell leeway and current apart: its current has the
    // leeway in it, and its navigation.leewayAngle, the COG off the heading, has the current.
    const fromDerivedData = (source) => /^derived-data\b/.test(source ?? '');

    // The leeway published, when it is to be used, radians, unsigned; null otherwise.
    // performance.leeway, from the heel, first: see fromDerivedData for the other.
    function publishedLeeway() {
        if (!state.options?.laylinePublishedLeeway)
            return null;
        const leeway = recentNumber('performance.leeway')
            ?? (fromDerivedData(app.getSelfPath('navigation.leewayAngle')?.$source)
                ? null : recentNumber('navigation.leewayAngle'));
        return leeway === null ? null : Math.min(Math.abs(leeway), MAX_LEEWAY);
    }

    // The current for the lay lines, with the leeway taken out of it when it has it in it: the
    // boat's own slide to leeward would otherwise count twice on this tack, and still be there
    // on the other.
    function currentWithoutLeeway(leeway) {
        const current = currentNow();
        const heading = selfNumber('navigation.headingTrue');
        const stw = selfNumber('navigation.speedThroughWater');
        const twd = selfNumber('environment.wind.directionTrue');
        if (!current || !leeway || heading === null || stw === null || twd === null || !fromDerivedData(current.source))
            return current;
        const leeward = heading + (Math.sin(twd - heading) >= 0 ? -Math.PI / 2 : Math.PI / 2);
        const slide = stw * Math.tan(leeway);
        const east = current.drift * Math.sin(current.set) - slide * Math.sin(leeward);
        const north = current.drift * Math.cos(current.set) - slide * Math.cos(leeward);
        return {...current, set: Math.atan2(east, north), drift: Math.hypot(east, north)};
    }

    // The leeway set by hand, for sailing to windward only: running there is next to none.
    function setLeeway(direction, twd) {
        const degrees = state.options?.laylineLeeway;
        if (!Number.isFinite(degrees) || twd === null || Math.cos(twd - direction) < 0)
            return 0;
        return Math.min(Math.abs(toRadians(degrees)), MAX_LEEWAY);
    }

    // The current, as {set, drift, source}: set in radians true (the direction it flows
    // towards), drift in m/s. Either as the spec's environment.current object, or as the
    // separate paths published by e.g. signalk-derived-data's set and drift. A set given only
    // in magnetic is turned to true with the variation. Null if unknown, or not updated for
    // MAX_DRIFT_AGE_MS: the data model keeps the last value of a source that has stopped.
    function currentNow() {
        const node = app.getSelfPath('environment.current');
        const number = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null;
        let drift = null, set = null, magnetic = null, source = null;
        if (node?.value && typeof node.value === 'object') {
            if (isRecent(node)) {
                drift = number(node.value.drift);
                set = number(node.value.setTrue);
                magnetic = number(node.value.setMagnetic);
            }
            source = node.$source ?? null;
        } else {
            drift = recentNumber('environment.current.drift');
            set = recentNumber('environment.current.setTrue');
            magnetic = recentNumber('environment.current.setMagnetic');
            source = app.getSelfPath('environment.current.drift')?.$source ?? null;
        }
        if (set === null && magnetic !== null) {
            const variation = selfNumber('navigation.magneticVariation');
            if (variation !== null)
                set = magnetic + variation;
        }
        return drift !== null && set !== null ? {set, drift, source} : null;
    }

    // Return the plugin
    return {
        id: 'signalk-racer',
        name: 'SignalK Racer',
        start: (options) => {
            if (!options.startLinePort || !options.startLineStb) {
                app.error('Missing waypoint names: startLinePort and/or startLineStb not configured.');
                return;
            }

            initRacer({
                minSog: options.minSog ?? 1.0,
                minVmg: options.minVmg ?? 0.01,
                minEffectiveVmg: (options.minEffectiveVmg ?? 0.5) * 0.514444,
                maxDistance: options.maxDistance ?? 2000,
                maxSamples: options.maxSamples ?? 600,
                maxSampleAge: (options.maxSampleAge ?? 10) * 60,
                maxPolarRatio: (options.maxPolarRatio ?? 120) / 100,
                percentile: options.percentile ?? 0.9
            }, app);

            app.debug('startLinePort:' + options.startLinePort);
            app.debug('startLineStb:' + options.startLineStb);
            app.debug('app.selfId:' + app.selfId);

            // Show the running build in the admin UI, so a stale link or a registry
            // install is obvious at a glance.
            app.setPluginStatus?.(`signalk-racer ${pluginVersion} started`);
            app.debug(`signalk-racer ${pluginVersion} loaded from ${__dirname}`);

            state.options = options;
            discoverPolars();
            state.lineActive = true;
            state.activeRouteChecked = 0;
            state.activeRouteKey = undefined;
            state.wayPointsScanned = false;
            state.timeToStart = options.timer;
            state.startLine = getStartLine();
            publishLineList();
            // Look the line up from its waypoints now, rather than waiting for a position
            // that may never come, so its ends are published either way.
            findLineAndThenProcess(undefined, true);

            // Is the timer already started, by racer before a restart, or by another plugin
            state.external = null;
            state.timerSource = null;
            {
                const startTime = app.getSelfPath('navigation.racing.startTime');
                const status = app.getSelfPath('navigation.racing.status') ?? app.getSelfPath('navigation.racing.raceStatus');
                const other = [startTime, status].find(v => v && v.$source && !isOwnSource(v.$source));
                if (other && timerMode() !== 'racer') {
                    state.external = {
                        startTime: startTime && !isOwnSource(startTime.$source) ? startTime.value ?? null : null,
                        timeToStart: app.getSelfPath('navigation.racing.timeToStart')?.value ?? null,
                        status: status?.value ?? null,
                        source: other.$source,
                        at: Date.now(),
                    };
                    followExternalTimer();
                } else if (startTime && startTime.value) {
                    state.startTime = startTime.value;
                    const now = Date.now();
                    const startAtTime = new Date(startTime.value);
                    if (startAtTime > now) {
                        state.timeToStart = secondsToStart(state.startTime, now);
                        state.timerRunning = true;
                        setTimer();
                    } else {
                        state.timeToStart = 0;
                        state.timerRunning = false;
                    }
                }
            }

            if (!externalTimerActive())
                sendDeltas([
                    {path: 'navigation.racing.timeToStart', value: state.timeToStart},
                    {path: 'navigation.racing.timerSource', value: null},
                ]);

            // Follow another plugin's start timer, unless racer's own is always to be used.
            if (timerMode() !== 'racer') {
                app.subscriptionmanager.subscribe(
                    {
                        context: 'vessels.' + app.selfId,
                        subscribe: Object.keys(EXTERNAL_KEYS).map(path => ({path, policy: 'instant'})),
                    },
                    unsubscribes,
                    (subscriptionError) => app.error('Error:' + subscriptionError),
                    (delta) => {
                        for (const u of delta.updates || []) {
                            const source = u.$source ?? u.source?.label ?? null;
                            if (!source || isOwnSource(source))
                                continue;
                            for (const v of u.values || [])
                                onExternalTimer(v.path, v.value, source);
                        }
                    }
                );
                state.externalTimerCheck = setInterval(checkExternalTimer, 1000);
                state.externalTimerCheck.unref?.();
            }

            // Subscribe to position updates.
            app.subscriptionmanager.subscribe(
                {
                    context: 'vessels.' + app.selfId,
                    subscribe: [
                        {
                            path: 'navigation.position',
                            period: options.period,
                        }
                    ]
                },
                unsubscribes,
                (subscriptionError) => {
                    app.error('Error:' + subscriptionError)
                },

                (delta) => {
                    app.debug('DELTA POSITIONS ' + JSON.stringify(delta));
                    let position = null;
                    delta.updates.forEach((u) => {
                        u.values.forEach((v) => {
                            app.debug('DELTA POSITION ' + v.path + ' = ' + JSON.stringify(v.value));
                            position = v.value;
                        })
                    })

                    if (state.startLine)
                        processPosition(position);
                    else
                        findLineAndThenProcess(position, false);

                    checkActiveRoute();
                    processLaylines(position);
                }
            )

            // Subscribe to waypoint updates.
            app.subscriptionmanager.subscribe(
                {
                    context: 'vessels.' + app.selfId,
                    subscribe: [
                        {
                            path: 'resources.waypoints.*',
                            policy: 'instant'
                        }
                    ]
                },
                unsubscribes,
                (subscriptionError) => {
                    app.error('Error:' + subscriptionError)
                },
                (delta) => {
                    app.debug('DELTAS WAYPOINTS ' + JSON.stringify(delta));
                    delta.updates.forEach((u) => {
                        u.values.forEach((v) => {
                            app.debug("DELTA WAYPOINT: " + v.path + ' = ' + JSON.stringify(v.value))
                        })
                    });
                    state.wayPointsScanned = false;
                    findLineAndThenProcess(undefined, true);
                }
            )

            // Subscribe to TWD updates.
            app.subscriptionmanager.subscribe(
                {
                    context: 'vessels.' + app.selfId,
                    subscribe: [
                        {
                            path: 'environment.wind.directionTrue',
                            period: options.period,
                        }
                    ]
                },
                unsubscribes,
                (subscriptionError) => {
                    app.error('Error:' + subscriptionError)
                },
                (delta) => {
                    let twd;
                    app.debug('DELTAS TWD ' + JSON.stringify(delta));
                    delta.updates.forEach((u) => {
                        u.values.forEach((v) => {
                            twd = v.value;
                            app.debug("DELTA TWD: " + v.path + ' = ' + twd)
                        })
                    });
                    processWind(twd);
                }
            );

            // Subscribe to the point being sailed to, wherever the server publishes it. Only for
            // word that it has changed: the Course API is asked what to.
            app.subscriptionmanager.subscribe(
                {
                    context: 'vessels.' + app.selfId,
                    subscribe: [
                        'navigation.course.nextPoint',
                        'navigation.courseGreatCircle.nextPoint.position',
                        'navigation.courseRhumbline.nextPoint.position',
                    ].map(path => ({path, policy: 'instant'}))
                },
                unsubscribes,
                (subscriptionError) => {
                    app.error('Error:' + subscriptionError)
                },
                () => checkActiveRoute(true)
            );

            // Subscribe to Active route.
            app.subscriptionmanager.subscribe(
                {
                    context: 'vessels.' + app.selfId,
                    subscribe: [
                        {
                            path: 'navigation.course.activeRoute',
                            policy: 'instant'
                        }
                    ]
                },
                unsubscribes,
                (subscriptionError) => {
                    app.error('Error:' + subscriptionError)
                },
                (delta) => {
                    let route;
                    app.debug('DELTAS ACTIVE ROUTE ' + JSON.stringify(delta));
                    delta.updates.forEach((u) => {
                        u.values.forEach((v) => {
                            route = v.value;
                            app.debug("DELTA ACTIVE ROUTE: " + v.path + ' = ' + JSON.stringify(route));
                        })
                    });
                    state.activeRouteKey = route
                        ? `${route.href}|${route.pointIndex}|${route.reverse}`
                        : null;
                    processRoute(route);
                }
            );

            // Subscribe to racing start line to see changes from any other plugin.
            app.subscriptionmanager.subscribe(
                {
                    context: 'vessels.' + app.selfId,
                    subscribe: [
                        {path: 'navigation.racing.startLinePort', policy: 'instant'},
                        {path: 'navigation.racing.startLineStb', policy: 'instant'},
                    ]
                },
                unsubscribes,
                (subscriptionError) => {
                    app.error('Error:' + subscriptionError)
                },
                (delta) => {
                    app.debug('DELTAS START LINE ENDS ' + JSON.stringify(delta));
                    delta.updates.forEach((u) => {
                        if (u.values) {
                            u.values.forEach((v) => {
                                app.debug(`DELTA START LINE END from ${u.source.label}: ${v.path} = ${JSON.stringify(v.value)}`);
                                if (u.source && u.source.label && u.source.label !== 'signalk-racer') {
                                    switch (v.path) {
                                        case 'navigation.racing.startLinePort' :
                                            putStartLineEnd('port', v.value, ignored => {
                                            }, false).then(ignored => {
                                            });
                                            break;
                                        case 'navigation.racing.startLineStb' :
                                            putStartLineEnd('stb', v.value, ignored => {
                                            }, false).then(ignored => {
                                            });
                                            break;
                                    }
                                }
                            });
                        }
                    });
                }
            );

            // register to the standard path, so we can implement a direct put
            app.registerPutHandler('vessels.self', 'navigation.racing.startLinePort', (ctx, path, value, callback) => putStartLineEnd('port', value, callback));
            app.registerPutHandler('vessels.self', 'navigation.racing.startLineStb', (ctx, path, value, callback) => putStartLineEnd('stb', value, callback));

            // register to the best VMG paths, so they can be adjusted by a direct put
            for (const name of Object.keys(vmgNames)) {
                app.registerPutHandler('vessels.self', `navigation.racing.bestVmg.${name}`,
                    (ctx, path, value, callback) => putBestVmg(name, value, callback));
            }

            // register to API paths for this plugin
            app.registerPutHandler('vessels.self', 'navigation.racing.setStartLineName', setStartLineName);
            app.registerPutHandler('vessels.self', 'navigation.racing.setStartLine', setStartLine);
            app.registerPutHandler('vessels.self', 'navigation.racing.swapStartLine', swapStartLineEnds);
            app.registerPutHandler('vessels.self', 'navigation.racing.setStartTime', startTimeCommand);
            app.registerPutHandler('vessels.self', 'navigation.racing.setBestVmg', setBestVmgCommand);
        },

        stop: () => {
            unsubscribes.forEach((f) => f());
            unsubscribes.length = 0;
            clearTimer();
            clearInterval(state.externalTimerCheck);
            state.externalTimerCheck = null;
            state.startLine = null;
            state.polarService = null;
            state.layDamping = null;
            state.rawPolar = null;
            setPolar(null);
        },

        schema: () => racerSchema,

        getOpenApi: () => require('./openapi.json'),

        // GET /plugins/signalk-racer/vmg: everything behind the best VMGs, for the
        // webapp's VMG detail page.
        registerWithRouter: (router) => {
            // GET /plugins/signalk-racer/course[?route=<id>]: a row for every point of the
            // active route, or of the route given, for the webapp's course review page.
            router.get('/course', async (req, res) => {
                try {
                    const activeRoute = await currentActiveRoute();
                    const activeId = activeRoute?.href ? activeRoute.href.split('/').pop() : null;
                    const routeId = req.query?.route || activeId;
                    const routes = await app.resourcesApi.listResources('routes', {})
                        .then(all => Object.entries(all || {}).map(([id, r]) => ({id, name: r?.name ?? id})))
                        .catch(() => []);
                    // The wind the TWAs are worked out for: the live wind, or one set on the
                    // page (?twd= in radians, ?tws= in m/s) to review the course in another.
                    const query = (name) => {
                        const value = req.query?.[name] != null && req.query[name] !== '' ? Number(req.query[name]) : NaN;
                        return Number.isFinite(value) ? value : null;
                    };
                    const liveTwd = selfNumber('environment.wind.directionTrue');
                    const liveTws = selfNumber('environment.wind.speedTrue');
                    const manualTwd = query('twd');
                    const twd = manualTwd ?? liveTwd;
                    const tws = manualTwd != null ? query('tws') : liveTws;
                    const position = app.getSelfPath('navigation.position')?.value ?? null;
                    const body = {
                        pluginVersion, routes, activeId, routeId: routeId ?? null,
                        position, twd, tws, liveTwd, liveTws,
                        nextPoint: publishedNextPoint(),
                        current: currentNow(),
                        // As published by this plugin, for the leg after the point being
                        // sailed to: they should match that leg's row.
                        nextLeg: {
                            heading: selfNumber('navigation.racing.nextLegHeading'),
                            length: selfNumber('navigation.racing.nextLegLength'),
                            twa: selfNumber('navigation.racing.nextLegTrueWindAngle'),
                        },
                        route: null,
                    };
                    if (routeId) {
                        const polar = activePolar();
                        const route = await routePoints(routeId);
                        const isActive = routeId === activeId;
                        const review = courseReview({
                            points: route.points,
                            reverse: isActive ? !!activeRoute.reverse : false,
                            pointIndex: isActive && Number.isInteger(activeRoute.pointIndex) ? activeRoute.pointIndex : null,
                            position: position?.latitude != null ? position : null,
                            twd,
                            beatAngle: selfNumber('performance.beatAngle'),
                            gybeAngle: selfNumber('performance.gybeAngle'),
                            // Boat speeds from the polar in the wind reviewed, for the time on
                            // each kind of leg and tack, and, with the performance factor, the
                            // VMG and ETA on each leg.
                            speedAt: polar && tws !== null ? (twa) => {
                                const speed = polar.speedAt(tws, twa);
                                return speed === null ? null : speed * polar.performanceFactor;
                            } : null,
                            tws,
                            polarAngles: polar && tws !== null ? polar.targetAngles(tws) : null,
                        });
                        const ordered = isActive && activeRoute.reverse ? [...route.points].reverse() : route.points;
                        review.rows.forEach((row, i) => { row.moved = ordered[i].moved; });
                        body.route = {name: route.name, description: route.description, active: isActive,
                            reverse: isActive ? !!activeRoute.reverse : false, ...review};
                    }
                    res.json(body);
                } catch (err) {
                    res.status(500).json({error: String(err)});
                }
            });

            // The tack and gybe angles to draw lay lines with, radians: as published, else the
            // active polar's best VMG angles in the live wind, else 45° and 135°.
            router.get('/angles', (req, res) => {
                const polar = activePolar();
                const tws = selfNumber('environment.wind.speedTrue');
                const angles = tackAngles({
                    beatAngle: selfNumber('performance.beatAngle'),
                    gybeAngle: selfNumber('performance.gybeAngle'),
                    polarAngles: polar && tws !== null ? polar.targetAngles(tws) : null,
                    speedAt: polar && tws !== null ? (twa) => polar.speedAt(tws, twa) : null,
                });
                res.json({
                    beatAngle: angles.beatAngle * Math.PI / 180,
                    gybeAngle: angles.gybeAngle * Math.PI / 180,
                    source: angles.source,
                    tws,
                });
            });

            // Display settings for the webapp, and for any other client drawing the line.
            router.get('/settings', (req, res) => {
                res.json({
                    showLaylines: state.options?.showLaylines !== false,
                    startVmgZoneAngle: startVmgZoneAngle(),
                });
            });

            router.get('/vmg', (req, res) => {
                const inputs = state.lastVmgInputs;
                const inPlay = !!state.startLine && state.distanceToLine != null;
                const detail = getVmgDetail(inputs?.cog, inputs?.sog, inputs?.lineBearing);
                // The polar ratio being sailed right now in each direction.
                for (const d of Object.values(detail.directions))
                    d.currentRatio = d.polarVmg && d.currentVmg != null ? d.currentVmg / d.polarVmg : null;
                const leg = state.lastLeg;
                res.json({
                    pluginVersion,
                    line: state.startLine ? {bearing: state.startLine.bearing, length: state.startLine.length} : null,
                    inPlay,
                    distanceToLine: state.distanceToLine ?? null,
                    legs: inPlay && leg ? {
                        awayFromLine: leg.retreat > 0 ? 'fromCourseSide' : null,
                        awayFromLineDistance: leg.retreat,
                        toLine: 'toCourseSide',
                        alongLine: leg.toZoneVz > 0 ? (leg.closestEnd === 'port' ? 'toStbEnd' : 'toPortEnd') : null,
                        toLineDistance: leg.depth,
                        alongLineDistance: leg.toZoneVz,
                    } : null,
                    startVmgZone: inPlay && leg ? {angle: leg.zoneAngle, clearance: leg.clearance} : null,
                    effectiveVmg: state.publishedEffectiveVmg,
                    inputs: inputs ?? null,
                    waypoint: waypointVmc(),
                    // The countdown has run down to zero: the start line's VMGs are behind
                    // us. The timer stays running past the gun, and a reset stops it.
                    started: !!state.timerRunning && !!state.startTime
                        && Date.parse(state.startTime) <= Date.now(),
                    ...detail,
                });
            });
        },
    };
};

