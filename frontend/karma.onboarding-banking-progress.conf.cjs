const base=require('./karma.conf.js');
module.exports=config=>{
  base(config);
  config.set({port:9891,concurrency:1,customLaunchers:{
    BankingDesktop:{base:'ChromeHeadless',flags:['--window-size=1440,1300']},
    BankingMobile:{base:'ChromeHeadless',flags:['--window-size=430,940']},
  }});
};
