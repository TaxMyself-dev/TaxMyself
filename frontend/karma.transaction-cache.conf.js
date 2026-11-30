module.exports = config => {
  require('./karma.conf')(config);
  config.set({ port: 9897, reporters: ['progress'], browsers: ['ChromeHeadless'], singleRun: true, autoWatch: false });
};
