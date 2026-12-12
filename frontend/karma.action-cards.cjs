const base=require('./karma.conf.js');
module.exports=config=>{base(config);config.set({port:9893,client:{jasmine:{random:false}},customLaunchers:{ChromeHeadlessActionCards:{base:'ChromeHeadless',flags:['--window-size=1440,1000','--remote-debugging-port=9343']}},browserNoActivityTimeout:120000});};
