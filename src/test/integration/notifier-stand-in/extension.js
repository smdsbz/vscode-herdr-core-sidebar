'use strict';
// The notifier's stand-in in the integration tests' host: nothing is registered here. The harness's NotifierStub
// takes the command in the test code, so no helper is ever started by a test.
function activate() {}

module.exports = { activate };
