#!/usr/bin/env node
'use strict';

const cli = require('../src/cli');
process.exitCode = cli.run(process.argv.slice(2));
