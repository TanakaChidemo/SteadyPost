/**
 * Pin "today" for tests that use hard-coded calendar dates, so they don't start
 * failing once those dates pass. Only Date is faked: real timers keep running,
 * so database and HTTP calls work as usual.
 */
function pinDate(isoDate) {
  jest.useFakeTimers({
    now: new Date(isoDate),
    doNotFake: [
      "hrtime",
      "nextTick",
      "performance",
      "queueMicrotask",
      "setImmediate",
      "clearImmediate",
      "setInterval",
      "clearInterval",
      "setTimeout",
      "clearTimeout",
    ],
  });
}

module.exports = { pinDate };
