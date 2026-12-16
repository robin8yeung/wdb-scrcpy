#!/usr/bin/env node
'use strict';
require('../src/doctor').doctor().then(result => console.log(JSON.stringify(result))).catch(error => { console.error(error.message); process.exitCode = 1; });
