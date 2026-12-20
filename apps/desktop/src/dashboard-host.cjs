// Runs the bundled dashboard server, and stops it when the app that started it goes away (even after a crash):
// the app holds this process's stdin open, and it closes when the app exits.
"use strict";
process.stdin.on("end", () => process.exit(0));
process.stdin.on("error", () => process.exit(0));
process.stdin.resume();
require(process.env.ORX_DASHBOARD_SERVER);
