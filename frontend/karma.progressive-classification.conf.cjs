const base=require('./karma.conf.js');
module.exports=config=>{base(config);config.set({port:9879,
  browsers:['ProgressiveDesktop','ProgressiveMobile'],
  customLaunchers:{
    ProgressiveDesktop:{base:'ChromeHeadless',flags:['--window-size=1440,1000','--remote-debugging-port=9334']},
    ProgressiveMobile:{base:'ChromeHeadless',flags:['--window-size=390,844','--remote-debugging-port=9335']},
  },
  client:{clearContext:false,args:['progressive-capture']},
});};
