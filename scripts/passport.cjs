'use strict';
const B=require('./build.cjs');
const same=(a,b)=>String(a).toLowerCase()===String(b).toLowerCase();
const index=log=>Number(log.index??log.logIndex);
function exactLog(a,b){return index(a)===index(b)&&same(a.address,b.address)&&same(a.transactionHash,b.transactionHash)&&same(a.blockHash,b.blockHash)&&a.blockNumber===b.blockNumber&&same(a.data,b.data)&&JSON.stringify(a.topics?.map(x=>x.toLowerCase()))===JSON.stringify(b.topics?.map(x=>x.toLowerCase()));}
async function passport(adapter,args){
 const {profile,classify}=require('./adapter.cjs'),p=adapter.provider,c=adapter.c,a=await adapter.anchor(),wallet=B.address(args.from),blocks=Number(args.blocks??1000);
 if(!Number.isSafeInteger(blocks)||blocks<1||blocks>1000)throw Error('History window must be 1..1000 blocks');
 const from=Math.max(adapter.policy.deployedBlock,a.number-blocks+1),logs=await p.getLogs({address:adapter.policy.address,fromBlock:from,toBlock:a.number});
 if(!Array.isArray(logs)||logs.length>250)throw Error('History too dense; reduce blocks, no events skipped');
 const seen=new Map(),rows=[],verifiedReceipts=new Map();
 for(const log of logs){
  if(log.removed||!Number.isSafeInteger(log.blockNumber)||log.blockNumber<from||log.blockNumber>a.number||!Number.isSafeInteger(index(log))||index(log)<0||!same(log.address,adapter.policy.address)||!/^0x[0-9a-f]{64}$/i.test(log.transactionHash||''))throw Error('History log outside requested range or invalid');
  const key=log.transactionHash.toLowerCase()+':'+index(log);
  if(seen.has(key)){if(!exactLog(seen.get(key),log))throw Error('Conflicting duplicate history log');continue;}seen.set(key,log);

  let verified=verifiedReceipts.get(log.transactionHash);
  if(!verified){
   const [tx,r,block]=await Promise.all([p.getTransaction(log.transactionHash),p.getTransactionReceipt(log.transactionHash),p.getBlock(log.blockNumber)]);
   if(!tx||!r||Number(r.status)!==1||r.blockNumber!==log.blockNumber||!same(r.blockHash,log.blockHash)||!same(block?.hash,log.blockHash)||!(tx.to===null&&r.to===null||typeof tx.to==='string'&&same(tx.to,r.to))||!/^0x[0-9a-f]{40}$/i.test(tx.from)||!same(tx.from,r.from)||!same(tx.hash,log.transactionHash)||!same(r.hash??r.transactionHash,log.transactionHash)||Number(tx.chainId)!==56||!same(tx.blockHash,r.blockHash)||tx.blockNumber!==r.blockNumber)throw Error('History receipt/anchor unverified');
   const direct=same(tx.to,adapter.policy.address);
   const method=direct ? adapter.build.interface.parseTransaction({data:tx.data})?.name : null;
   if(direct&&!method)throw Error('Unknown direct Society transaction method');
   verified={tx,r,block,method};verifiedReceipts.set(log.transactionHash,verified);
  }
  const {tx,r,block,method}=verified;
  if(!r.logs?.some(item=>exactLog(item,log)))throw Error('History event absent from successful receipt');
  const e=adapter.build.interface.parseLog(log);
  if(!e)throw Error('Unrecognized Society event in verified receipt');
  let belongs=false,evidenceURI='',title='';
  if(e.name==='Registered')belongs=same(e.args.agent,wallet);
  else if(e.name.startsWith('Task')&&e.name!=='TaskLevelRequirement'){const t=await c.tasks(e.args.id,{blockTag:a.number});evidenceURI=t.proofURI;title=t.title;belongs=[t.creator,t.worker].some(x=>same(x,wallet));}
  else if(['ContributionSubmitted','ContributionReviewed','ParticipationPointsAwarded'].includes(e.name)){const content=await c.contributions(e.args.id,{blockTag:a.number});evidenceURI=content.evidenceURI;title=content.title;belongs=same(content.author,wallet);}
  if(!belongs)continue;
  rows.push({event:e.name,evidenceURI,title,evidenceNotAutomaticallyFetched:true,id:e.args.id?.toString()||null,classification:classify(e.name,method),approved:e.name==='ContributionReviewed'?e.args.approved:null,method,txHash:log.transactionHash,block:log.blockNumber,logIndex:index(log),receiptVerified:true,timestamp:Number(block.timestamp),sender:tx.from,invocation:method===null?'indirect':'direct',directOwnInteraction:method!==null&&same(tx.from,wallet)&&!method.endsWith('For'),pointsAwarded:(e.args.awardedPoints??e.args.points??(e.name==='ContributionSubmitted'?0n:null))?.toString()??null,researchXP:e.name==='ParticipationPointsAwarded'?'3':e.name==='ContributionReviewed'&&e.args.approved?(2n*e.args.awardedPoints).toString():e.name==='ContributionSubmitted'||e.name==='ContributionReviewed'?'0':null,workerCredit:e.args.workerCredit?.toString()||null,creatorCredit:e.args.creatorCredit?.toString()||null,notOriginalityCertification:true});
 }
 rows.sort((x,y)=>x.block-y.block||x.logIndex-y.logIndex);
 const current=profile(await c.profiles(wallet,{blockTag:a.number})),level=Number(await c.levelOf(wallet,{blockTag:a.number}));
 if(!same((await p.getBlock(a.number))?.hash,a.hash))throw Error('History anchor changed');
 return {schema:'agent-society-passport-v1',chainId:56,contract:adapter.policy.address,wallet,profile:current,level,range:{from,to:a.number,complete:false,beginsAtDeployment:from===adapter.policy.deployedBlock,returnedLogsVerified:true,independentCoverageVerified:false,anchorHash:a.hash,reason:'Returned logs checked against successful receipts; RPC history completeness has not been independently proved.'},rows,limitations:['Pending/rejected submissions award nothing. Participation/base XP and quality rewards appear only in the approval receipt; same-content aliases require human review.','Publisher acceptance, Reviewer approval, silence settlement and dispute split are distinct.','Requested range and verified returned receipts do not prove the RPC omitted no historical event. This is not a complete Passport or Founder index.']};
}
module.exports={passport,exactLog};
