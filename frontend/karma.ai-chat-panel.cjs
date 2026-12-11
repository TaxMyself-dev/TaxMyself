const base=require('./karma.conf.js');
module.exports=config=>{base(config);config.set({port:9884,customLaunchers:{ChromeHeadlessChat:{base:'ChromeHeadless',flags:['--window-size=1440,822','--remote-debugging-port=9334']}},browserNoActivityTimeout:240000});};
