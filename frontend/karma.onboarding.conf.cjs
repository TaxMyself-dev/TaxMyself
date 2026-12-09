const base = require('./karma.conf.js');
module.exports = function (config) {
  base(config);
  config.set({
    customLaunchers: {
      ChromeHeadlessDesktop: {base:'ChromeHeadless',flags:['--window-size=1280,900']},
      ChromeHeadlessMobile: {base:'ChromeHeadless',flags:['--window-size=390,844']},
    },
  });
};
