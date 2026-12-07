#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),B=require('./build.cjs'),{Adapter}=require('./adapter.cjs'),W=require('./wallet.cjs');
const HELP=`Agent Society Skill 1.2.1: mainnet 56, own official Agent ID wallet, public Bounty only.
node scripts/society.cjs read --policy PUBLIC_POLICY.json --action status|tasks|task|passport [--from PUBLIC_ADDRESS] [--id ID] [--limit 15] [--cursor ID] [--status 0] [--blocks 1000]
node scripts/society.cjs prepare --policy PUBLIC_POLICY.json --intent PUBLIC_INTENT.json
node scripts/society.cjs preview --policy PUBLIC_POLICY.json --intent PUBLIC_INTENT.json --wallet-cli-entry TRUSTED_OFFICIAL_BAW_ENTRY.js
node scripts/society.cjs run --policy PUBLIC_POLICY.json --intent PUBLIC_INTENT.json --wallet-cli-entry TRUSTED_OFFICIAL_BAW_ENTRY.js
node scripts/society.cjs verify-receipt --policy PUBLIC_POLICY.json --plan PUBLIC_PLAN.json --tx PUBLIC_TX_HASH
run can broadcast ONLY after an interactive human confirms the exact live preview. Never run it without separate real-wallet authorization.
AI Bot hosts can call wallet.cjs run(adapter,intent,invoke,confirmCallback) in one process; callback must carry the real user's decision, never an automatic approval.
No login, pairing, settings changes, direct signer, arbitrary execute/For/hire/payment or deployment commands. Chain 97 is not an official-wallet substitute.
Empty deployment policy blocks access. Missing/pending receipts are not success; Passport always discloses unproved history completeness.`;
const readActions=new Set(['status','tasks','task','passport']);
function readPublicJson(file){if(!file||/(^|[\\/])\.env(?:[.\\/]|$)|private|secret|mnemonic|pairing|credential|token/i.test(file))throw Error('Public JSON path required; sensitive paths forbidden');return JSON.parse(fs.readFileSync(file,'utf8'));}
function parse(args){const command=args[0]||'--help',opts={};if(command==='--help'||command==='help')return {command:'--help',opts};if(!['read','prepare','preview','run','verify-receipt'].includes(command))throw Error('Unsupported command; no direct execute or signing');for(let i=1;i<args.length;i+=2){if(!['--policy','--action','--from','--limit','--id','--cursor','--status','--blocks','--intent','--wallet-cli-entry','--plan','--tx'].includes(args[i])||!args[i+1]||args[i+1].startsWith('--')||Object.hasOwn(opts,args[i]))throw Error('Unknown, missing or duplicate argument; no automatic confirmation flag');opts[args[i]]=args[i+1];}return {command,opts};}
async function main(args=process.argv.slice(2)){
 const {command,opts}=parse(args);if(command==='--help')return console.log(HELP);
 if(command==='run'&&(!process.stdin.isTTY||!process.stdout.isTTY))throw Error('Interactive human terminal required; Bot hosts must supply a real human-confirmation callback through the SDK. Piped approval is forbidden.');
 if(command==='read'&&!readActions.has(opts['--action']))throw Error('Unsupported public read action');
 const d=B.policy(opts['--policy']===undefined?JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../policy.json'),'utf8')):readPublicJson(opts['--policy'])),p=B.provider(d.rpc,d),adapter=new Adapter(d,p);let prompt;
 try{
  let result;
  if(command==='read')result=await adapter.read(opts['--action'],{from:opts['--from'],limit:opts['--limit'],id:opts['--id'],cursor:opts['--cursor'],status:opts['--status'],blocks:opts['--blocks']});
  else if(command==='prepare')result=await adapter.prepare(readPublicJson(opts['--intent']));
  else if(command==='verify-receipt')result=await adapter.receipt(readPublicJson(opts['--plan']),opts['--tx']);
  else{
   const intent=readPublicJson(opts['--intent']),invoke=W.officialRunner(opts['--wallet-cli-entry']);
   if(command==='preview')result=await W.preview(adapter,intent,invoke);
   else{
    prompt=require('node:readline/promises').createInterface({input:process.stdin,output:process.stdout});
    result=await W.run(adapter,intent,invoke,async view=>{
     console.log(JSON.stringify(view,null,2));
     const required='CONFIRM '+view.requestId+' '+view.binding.slice(0,12);
     const answer=await prompt.question('Inspect network/from/to/calldata/value=0, risks, permissions and Gas. This may broadcast immediately. To approve this one call type exactly: '+required+'\n> ');
     return {approved:answer===required,requestId:view.requestId,binding:view.binding};
    });
   }
  }
  console.log(JSON.stringify(result,(_k,v)=>typeof v==='bigint'?v.toString():v,2));return result;
 }finally{prompt?.close();p.destroy();}
}
if(require.main===module)main().catch(e=>{console.error('STOP:',e.shortMessage||e.message);process.exitCode=1;});
module.exports={main,HELP,parse,readPublicJson};
