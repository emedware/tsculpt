#!/usr/bin/env node
const { program } = require('../dist/cli/index.bundle.cjs')

if (require.main === module) program.parse()
