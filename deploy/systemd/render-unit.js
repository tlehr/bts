'use strict';

const fs = require('fs');

const template = fs.readFileSync(process.argv[2], 'utf8');
const directory = process.cwd().replace(/%/g, '%%');
const binary = process.env.NODE_BINARY;
if (!binary || /[\r\n]/.test(directory + binary)) {
	throw new Error('Expected single-line paths for the working directory and Node executable.');
}

// ExecStart parses quoting, environment variables and systemd specifiers.
const argument = binary.replace(/["\\]/g, '\\$&').replace(/\$/g, '$$$$').replace(/%/g, '%%');
process.stdout.write(template.replace(/@BTS_ROOT@|@NODE_BINARY@/g,
	token => token === '@BTS_ROOT@' ? directory : argument));
