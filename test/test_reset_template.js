'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

function templateRecords(name) {
	const file = path.join(__dirname, '../blank_tournament', name);
	return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
}

describe('Tournament reset template', () => {
	it('provides an empty BTP password for every tournament', () => {
		const tournaments = templateRecords('tournaments').filter(record => Object.hasOwn(record, '_id'));
		assert(tournaments.length > 0, 'Expected a tournament in the reset template');
		assert(tournaments.every(record => record.btp_password === ''), 'The template BTP password must be empty');
	});

	it('starts without saved device assignments', () => {
		const records = templateRecords('display_court_displaysettings');
		assert(records.every(record => record.$$indexCreated || record.$$indexRemoved),
			'The device assignment template may only contain index metadata');
	});
});
