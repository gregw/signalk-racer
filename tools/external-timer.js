#!/usr/bin/env node
// tools/external-timer.js: a stand-in for another plugin's start timer, for trying racer's
// external timer without a Garmin display. It publishes over the server's websocket what
// signalk-garmin-race-timer-plugin, or signalk-racing-calculator, would, once a second.
//
//   node tools/external-timer.js [--as garmin|calculator] [--minutes 5] [--server http://localhost:3000]
//                                [--token TOKEN]
//
// The token (or SIGNALK_TOKEN) is a Signal K token with write permission: for one, log in to
// the server's admin UI and copy the JAUTHENTICATION cookie, or create a device token.
//
// Keys, while it runs:
//   space  pause or resume the countdown (garmin: countdownPaused; calculator has no pause)
//   s      go silent, or speak again: racer, in auto, takes over after 5 seconds of silence
//   r      reset: garmin paused at the full countdown; calculator back to setup
//   g      restart the countdown from the full time
//   q      quit (Ctrl-C too)
'use strict';

const WebSocket = require('ws');

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const i = args.indexOf('--' + name);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const as = option('as', 'garmin');
if (as !== 'garmin' && as !== 'calculator') {
    console.error('--as is garmin or calculator');
    process.exit(2);
}
const full = Number(option('minutes', '5')) * 60;
const server = option('server', 'http://localhost:3000').replace(/\/$/, '');
const token = option('token', process.env.SIGNALK_TOKEN);
const label = as === 'garmin' ? 'signalk-garmin-race-timer' : 'signalk-racing-calculator';

// The timer: a start time while counting down, or the seconds left while paused or reset.
let startAt = Date.now() + full * 1000;
let pausedLeft = null;
let reset = false;
let silent = false;

function values() {
    const now = Date.now();
    const left = pausedLeft ?? (startAt - now) / 1000;
    if (as === 'calculator') {
        // Its time to start, fractional and negative after the gun; its status on raceStatus.
        const status = reset ? 'setup' : left > 0 ? 'pre-start' : 'racing';
        return [
            {path: 'navigation.racing.timeToStart', value: reset ? 300 : left},
            {path: 'navigation.racing.raceStatus', value: status},
        ];
    }
    // The Garmin plugin's: a start time, which moves on while paused, and a status.
    const status = pausedLeft != null ? 'countdownPaused' : left > 0 ? 'countdown' : 'racing';
    return [
        {path: 'navigation.racing.timeToStart', value: Math.max(0, left)},
        {path: 'navigation.racing.status', value: status},
        {path: 'navigation.racing.startTime', value: new Date(now + left * 1000).toISOString()},
    ];
}

const url = server.replace(/^http/, 'ws') + '/signalk/v1/stream?subscribe=none'
    + (token ? '&token=' + encodeURIComponent(token) : '');
const ws = new WebSocket(url);

function send() {
    if (silent || ws.readyState !== WebSocket.OPEN) return;
    const vs = values();
    ws.send(JSON.stringify({
        context: 'vessels.self',
        updates: [{source: {label}, timestamp: new Date().toISOString(), values: vs}],
    }));
    const shown = vs.map(v => `${v.path.replace('navigation.racing.', '')}=${typeof v.value === 'number' ? v.value.toFixed(1) : v.value}`);
    process.stdout.write(`\r${label}: ${shown.join('  ')}        `);
}

ws.on('open', () => {
    console.log(`Publishing as ${label} to ${server}. Keys: space pause, s silent, r reset, g go, q quit`);
    send();
    setInterval(send, 1000);
});
ws.on('message', (data) => {
    // The server says hello, and tells of a refused delta.
    const message = JSON.parse(data);
    if (message.requestId || message.statusCode >= 400) console.log('\n' + JSON.stringify(message));
});
ws.on('error', (err) => { console.error('\n' + err.message); process.exit(1); });
ws.on('close', (code) => {
    console.error(`\nThe server closed the connection (${code})${token ? '' : ': is a --token needed?'}`);
    process.exit(1);
});

if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
        if (key === 'q' || key === '\u0003') process.exit(0);
        if (key === 's') {
            silent = !silent;
            console.log(silent ? '\nSilent' : '\nSpeaking again');
        }
        if (key === ' ' && as === 'garmin' && !reset) {
            if (pausedLeft == null) {
                pausedLeft = Math.max(0, (startAt - Date.now()) / 1000);
            } else {
                startAt = Date.now() + pausedLeft * 1000;
                pausedLeft = null;
            }
        }
        if (key === 'r') {
            reset = as === 'calculator';
            pausedLeft = as === 'garmin' ? full : null;
        }
        if (key === 'g') {
            reset = false;
            pausedLeft = null;
            startAt = Date.now() + full * 1000;
        }
        send();
    });
}
