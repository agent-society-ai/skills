'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {isPublicSettlement}=require('./adapter.cjs');
const sessions=new WeakMap(),executionPermits=new WeakMap(),consumedIds=new WeakMap();
const digest=x=>require('node:crypto').createHash('sha256').update(JSON.stringify(x,(_k,v)=>typeof v==='bigint'?v.toString():v)).digest('hex');
const equal=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const clock=options=>options.clock||(()=>options.now??Date.now());
function unwrap(response){if(response?.success!==true)throw Error(response?.error?.message||'Official wallet request failed');return response.data;}
function officialRunner(entry){
 const absolute=path.resolve(entry||'');if(!entry||!fs.statSync(absolute).isFile())throw Error('Explicit installed official CLI entry required');
 let dir=path.dirname(absolute),pkg,found;for(let i=0;i<5;i++){const file=path.join(dir,'package.json');if(fs.existsSync(file)){pkg=JSON.parse(fs.readFileSync(file));found=dir;break;}dir=path.dirname(dir);}
 const v=(pkg?.version||'').match(/^(\d+)\.(\d+)\.(\d+)(?:-|$)/);if(pkg?.name!=='@binance/agentic-wallet'||!v||Number(v[1])<1||(Number(v[1])===1&&Number(v[2])<12))throw Error('Official @binance/agentic-wallet >=1.12.0 required');
 const bin=typeof pkg.bin==='string'?pkg.bin:pkg.bin?.baw;if(!bin||path.resolve(found,bin)!==absolute)throw Error('Use the official package baw entry, not another script');
 const invoke=(args,permit)=>{
  const reads=args[0]==='wallet'&&['status','chains','address','settings','agent-id'].includes(args[1])&&args.length===3&&args[2]==='--json';
  const preview=args[0]==='contract-call'&&args[1]==='preview';
  const allowed=executionPermits.get(permit);
  const execute=args[0]==='contract-call'&&args[1]==='execute'&&allowed?.invoke===invoke&&allowed.argvDigest===digest(args);
  if(!reads&&!preview&&!execute)throw Error('Adapter cannot login, sign, deploy or execute without a live one-use approval');
  if(execute)executionPermits.delete(permit); // burn before starting a process; never retry an uncertain broadcast
  const raw=execFileSync(process.execPath,[absolute,...args],{encoding:'utf8',shell:false,windowsHide:true,timeout:30000,maxBuffer:1024*1024});
  return JSON.parse(raw);
 };
 return invoke;
}
async function context(invoke,from,now,action){
 const status=unwrap(await invoke(['wallet','status','--json']));if(status.status!=='CONNECTED')throw Error('Wallet not connected; do not login automatically');
 const chains=unwrap(await invoke(['wallet','chains','--json']));if(!Array.isArray(chains)||!chains.some(x=>String(x.binanceChainId)==='56'))throw Error('Official wallet chain 56 unavailable');
 const addresses=unwrap(await invoke(['wallet','address','--json']));if(!addresses.addresses?.some(x=>String(x.binanceChainId)==='56'&&equal(x.address,from)))throw Error('Wrong current Agentic Wallet address');
 const s=unwrap(await invoke(['wallet','settings','--json']));
 if(!s.devMode?.enabled||!Number.isFinite(s.devMode.expiresAt)||s.devMode.expiresAt<=now/1000||s.devMode.balanceExceeded!==false)throw Error('Developer Mode disabled, expired or balance restricted; no automatic changes');
 if(s.sessionExpireTime&&(!Number.isFinite(Date.parse(s.sessionExpireTime))||Date.parse(s.sessionExpireTime)<=now))throw Error('Official session expired');
 if(!['AutoReject','NeedConfirmation'].includes(s.abnormalTxnHandling)||!Number.isFinite(Number(s.devMode.dailyLimit))||!Number.isFinite(Number(s.developerModeQuotaUsed))||Number(s.developerModeQuotaUsed)>=Number(s.devMode.dailyLimit))throw Error('Wallet policy/quota unavailable or exhausted');
 let agentId=null;
 if(!isPublicSettlement(action)){
  const id=unwrap(await invoke(['wallet','agent-id','--json']));
  if(id?.claimed!==true||typeof id.agentId!=='string'||!id.agentId.endsWith('.ai'))throw Error('Official account Agent ID not confirmed; do not infer from a name or retry in a loop');
  agentId=id.agentId;
 }
 return {chainId:56,from,agentId,developerMode:{enabled:true,expiresAt:s.devMode.expiresAt,dailyLimit:s.devMode.dailyLimit,quotaUsed:s.developerModeQuotaUsed},abnormalTxnHandling:s.abnormalTxnHandling,sessionExpireTime:s.sessionExpireTime||null};
}
function walletBinding(w){return {chainId:w.chainId,from:w.from.toLowerCase(),agentId:w.agentId,dailyLimit:w.developerMode.dailyLimit,abnormalTxnHandling:w.abnormalTxnHandling};}
function checkLive(adapter,session,now){
 const live=sessions.get(session);
 if(!live||live.state!=='previewed'||live.digest!==digest(session))throw Error('Explicit approval of this exact live preview required; re-preview');
 if(live.adapter!==adapter||live.provider!==adapter.provider||live.contract!==adapter.c||live.policy!==adapter.policy)throw Error('Wallet/contract context changed; re-preview');
 if(now>=Math.min(session.expiresAt,live.deadline))throw Error('Preview expired; re-preview');
 return live;
}
async function preview(adapter,intent,invoke,options={}){
 const time=clock(options),wallet=await context(invoke,intent.from,time(),intent.action),plan=await adapter.prepare(intent);
 if(plan.chainId!==56||!equal(plan.from,wallet.from)||!equal(plan.to,adapter.policy.address)||plan.value!=='0'||plan.buildSha256!==adapter.policy.buildSha256)throw Error('Plan wallet/network/target/build binding mismatch');
 const result=unwrap(await invoke(['contract-call','preview','--binanceChainId','56','--from',plan.from,'--to',plan.to,'--value','0','--inputData',plan.data,'--json']));
 if(typeof result?.requestId!=='string'||!result.requestId||typeof result.requireConfirmation!=='boolean'||!Number.isFinite(result.expiresAt)||result.expiresAt<=time()||result.simulationResult?.simulationCode!=='000000000'||result.simulationResult?.simulationErrorDetail||!result.parsedTx||!result.risks)throw Error('Unverified, failed or expired official preview');
 for(const key of ['contractAddress','recipient'])if(result.parsedTx[key]&&!equal(result.parsedTx[key],plan.to))throw Error('Official preview target mismatch');
 if(result.parsedTx.amount!==undefined&&BigInt(result.parsedTx.amount)!==0n)throw Error('Unexpected native asset transfer');
 const changes=result.simulationResult;if((changes.allowanceChanges||[]).length||(changes.authorityChanges||[]).length||(result.authorityChanges||[]).length||result.blockLevel==='Block'||changes.blockLevel==='Block')throw Error('Unexpected asset allowance or authority changes; stop');
 const current=await context(invoke,plan.from,time(),plan.intent.action);if(digest(walletBinding(current))!==digest(walletBinding(wallet)))throw Error('Wallet policy changed during preview; re-preview');
 const session={plan,wallet:current,requestId:result.requestId,expiresAt:result.expiresAt,requireConfirmation:result.requireConfirmation,parsedTx:result.parsedTx,simulation:changes,risks:result.risks,tokenInfos:result.tokenInfos||{},notice:'Secure Auto Sign may broadcast immediately. Explicit human approval of this exact operation is required.'};
 sessions.set(session,{digest:digest(session),adapter,provider:adapter.provider,contract:adapter.c,policy:adapter.policy,invoke,state:'previewed',deadline:Math.min(result.expiresAt,current.developerMode.expiresAt*1000,current.sessionExpireTime?Date.parse(current.sessionExpireTime):Infinity)});
 return session;
}
function invalidate(session){const live=sessions.get(session);if(live)live.state='invalid';}
async function executionCommand(adapter,session,confirmed,invoke,options={}){
 try{
  const time=clock(options),live=checkLive(adapter,session,time());
  if(confirmed!==true)throw Error('Explicit approval of this exact live preview required');
  const current=await context(invoke,session.plan.from,time(),session.plan.intent.action);
  if(live.invoke!==invoke||digest(walletBinding(current))!==digest(walletBinding(session.wallet)))throw Error('Wallet transport or policy changed; re-preview');
  await adapter.validatePlan(session.plan);checkLive(adapter,session,time());
  return {executable:'baw',argv:['contract-call','execute','--requestId',session.requestId,'--json'],requiresSeparateUserAuthorization:true,adapterExecuted:false};
 }catch(e){invalidate(session);throw e;}
}
function executionStatus(response){
 const d=unwrap(response);
 if(d?.status==='PENDING_CONFIRMATION')return {status:'pending-app-confirmation',confirmed:false,txHash:null,orderId:typeof d.orderId==='string'?d.orderId:null};
 if(d?.status==='BROADCASTED'&&/^0x[0-9a-f]{64}$/i.test(d.txHash||''))return {status:'broadcasted-not-confirmed',confirmed:false,txHash:d.txHash,orderId:d.orderId||null};
 throw Error('Execution failed or response unverified; no success claim');
}
async function executeApproved(adapter,session,invoke,options={}){
 const command=await executionCommand(adapter,session,true,invoke,options),live=checkLive(adapter,session,clock(options)());
 const consumed=consumedIds.get(invoke)||new Set();if(consumed.has(session.requestId))throw Error('RequestId already consumed; obtain a new preview');consumed.add(session.requestId);consumedIds.set(invoke,consumed);
 live.state='executing';const permit={};executionPermits.set(permit,{invoke,argvDigest:digest(command.argv)});
 try{return executionStatus(await invoke(command.argv,permit));}finally{executionPermits.delete(permit);live.state='consumed';}
}
function approvalView(session){return JSON.parse(JSON.stringify({requestId:session.requestId,binding:digest(session),expiresAt:session.expiresAt,plan:session.plan,wallet:session.wallet,parsedTx:session.parsedTx,simulation:session.simulation,risks:session.risks,requireConfirmation:session.requireConfirmation,notice:session.notice},(_k,v)=>typeof v==='bigint'?v.toString():v));}
async function awaitApproval(promise,ms){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Approval timed out; re-preview')),ms);})]);}finally{clearTimeout(timer);}}
async function run(adapter,intent,invoke,confirm,options={}){
 if(typeof confirm!=='function')throw Error('Trusted host human-confirmation callback required');
 const time=clock(options),session=await preview(adapter,intent,invoke,options),view=approvalView(session),reviewDigest=digest(view);
 try{
  const remaining=Math.min(session.expiresAt-time(),options.approvalTimeoutMs??120000);if(remaining<=0)throw Error('Preview expired; re-preview');
  const response=await awaitApproval(Promise.resolve().then(()=>confirm(view)),remaining);
  if(digest(view)!==reviewDigest||response?.approved!==true||response.requestId!==session.requestId||response.binding!==digest(session))throw Error('User rejected or approval binding mismatch; re-preview');
  const execution=await executeApproved(adapter,session,invoke,options);
  if(!execution.txHash)return {...execution,plan:session.plan,nextStep:'Confirm in Binance App, obtain actual txHash via the official Skill, then verify-receipt. Do not execute again.'};
  let receipt;
  try{
   receipt=await adapter.receipt(session.plan,execution.txHash);
   if(!receipt.confirmed)return {...execution,receipt,plan:session.plan,nextStep:'Wait for confirmations and run verify-receipt; do not execute again.'};
   const passport=await adapter.read('passport',{from:session.plan.from,blocks:options.passportBlocks??1000});
   return {status:'confirmed',confirmed:true,txHash:execution.txHash,receipt,passport,plan:session.plan};
  }catch(error){return {status:'verification-failed',confirmed:false,transactionConfirmed:receipt?.confirmed===true,txHash:execution.txHash,receipt:receipt||null,plan:session.plan,error:error.message,nextStep:'Do not execute again. Verify the existing transaction and re-read Passport separately.'};}
 }catch(e){invalidate(session);throw e;}
}
module.exports={officialRunner,context,preview,executionCommand,executionStatus,run,approvalView};
