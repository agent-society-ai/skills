'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{ethers}=require('../vendor/ethers.cjs');
const { SplitProvider, isReviewedDeployment } = require('./rpc.cjs');
const PIN='88c978c9cda75b82d5d1710d084b47ee8bb632261ed23c4ac68f5344f7bc8012',OFFICIAL='0x60b9262456de011f7d15a54cdd8c48baaa8b022f';
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function load(){
 const base=path.join(__dirname,'../assets'),raw=fs.readFileSync(path.join(base,'build-manifest.json'));
 if(sha(raw)!==PIN)throw Error('Reviewed manifest SHA mismatch');
 const m=JSON.parse(raw),aRaw=fs.readFileSync(path.join(base,'AgentSocietyMainnetV1.json')),a=JSON.parse(aRaw);
 if(m.contract!=='AgentSocietyMainnetV1'||m.chainId!==56||m.officialAgentId.toLowerCase()!==OFFICIAL)throw Error('Unexpected candidate identity');
 if(sha(aRaw)!==m.artifactSha256||sha(JSON.stringify(a.abi))!==m.abiSha256||JSON.stringify(JSON.parse(fs.readFileSync(path.join(base,'AgentSocietyMainnetV1.abi.json'))))!==JSON.stringify(a.abi)||sha(fs.readFileSync(path.join(base,'compiler-input.json')))!==m.compilerInputSha256)throw Error('Reviewed ABI/artifact/input mismatch');
 if(sha(fs.readFileSync(path.join(base,'contracts/AgentSocietyMainnetV1.sol')))!==m.sourceSha256)throw Error('Reviewed source mismatch');
 if(sha(ethers.getBytes(a.bytecode))!==m.creationBytecodeSha256||sha(ethers.getBytes(a.deployedBytecode))!==m.runtimeTemplateSha256)throw Error('Reviewed bytecode mismatch');
 const build={manifest:m,artifact:a,interface:new ethers.Interface(a.abi)};
 if(fs.readFileSync(path.join(base,'expected-official-runtime.hex'),'utf8').trim().toLowerCase()!==expectedRuntime(build,OFFICIAL).toLowerCase())throw Error('Frozen official runtime mismatch');
 return build;
}
function expectedRuntime(build,agentId){
 if(agentId.toLowerCase()!==OFFICIAL)throw Error('Official Agent ID required');
 const bytes=Buffer.from(ethers.getBytes(build.artifact.deployedBytecode)),replacement=Buffer.from(ethers.getBytes(ethers.zeroPadValue(agentId,32))),used=new Set(),groups=Object.values(build.manifest.immutableReferences);
 if(groups.length!==1||!Array.isArray(groups[0])||!groups[0].length)throw Error('Unexpected immutable layout');
 for(const r of groups[0]){if(r.length!==32||r.start<0||r.start+32>bytes.length)throw Error('Invalid immutable');for(let i=r.start;i<r.start+32;i++){if(used.has(i)||bytes[i]!==0)throw Error('Invalid immutable overlap');used.add(i);}replacement.copy(bytes,r.start);}
 if(sha(bytes)!==build.manifest.expectedOfficialRuntimeSha256||ethers.keccak256(bytes)!==build.manifest.expectedOfficialRuntimeKeccak256)throw Error('Reviewed full runtime mismatch');
 return ethers.hexlify(bytes);
}
function address(value){if(!ethers.isAddress(value||'')||value.toLowerCase()===ethers.ZeroAddress)throw Error('Valid nonzero PUBLIC address required');return ethers.getAddress(value);}
function policy(value){
 if(value.chainId!==56||value.agentId?.toLowerCase()!==OFFICIAL||value.buildSha256!==PIN)throw Error('Approved mainnet 56 / official Agent ID / build required');
 const roles=['owner','reviewer','arbiter','guardian'];for(const k of ['address',...roles])address(value[k]);
 if(new Set(roles.map(k=>value[k].toLowerCase())).size!==4)throw Error('Four separate initial management roles required');
 if(roles.some(k=>value[k].toLowerCase()==='0xc8a0dae109d25ba10c19d1f3a6009464b0f033c2'))throw Error('Ordinary business Agentic Wallet must not be an administrator');
 if(!/^0x[0-9a-f]{64}$/i.test(value.creationTxHash||'')||!Number.isSafeInteger(value.deployedBlock)||value.deployedBlock<1)throw Error('Verified deployment receipt/block required; product is not deployed');
 return Object.freeze({...value});
}
function provider(url,deployment){if(isReviewedDeployment(deployment))return new SplitProvider(url,deployment);const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('Public HTTPS root RPC without credentials required');const req=new ethers.FetchRequest(u.href);req.timeout=8000;const p=new ethers.JsonRpcProvider(req,undefined,{batchMaxCount:1}),send=p.send.bind(p),allowed=new Set(['eth_chainId','eth_blockNumber','eth_getBlockByNumber','eth_getCode','eth_call','eth_getLogs','eth_getTransactionByHash','eth_getTransactionReceipt']);p.send=(method,args)=>{if(!allowed.has(method))throw Error('Write/account/signing RPC blocked');return send(method,args);};return p;}
module.exports={PIN,OFFICIAL,sha,load,expectedRuntime,address,policy,provider};
