import {copy,merge,validate} from './model.js?v=1.10.0';
import {b64,open,accountBackup} from './vault.js?v=1.10.0';
export async function github(config,path,options={}){if(!/^[\w.-]+\/[\w.-]+$/.test(config.repo))throw Error('יש להזין מאגר בתבנית owner/repository');const url=`https://api.github.com/repos/${config.repo}${path}`;const r=await fetch(url,{...options,headers:{Accept:'application/vnd.github+json',Authorization:`Bearer ${config.token}`,'X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(20000)});if(r.status===404&&path.startsWith('/contents/'))return null;if(!r.ok)throw Error(r.status===409||r.status===422?'הגיבוי השתנה במכשיר אחר. יש לסנכרן שוב':r.status===401||r.status===403?'אין הרשאה למאגר. יש לבדוק את החיבור ל־GitHub':`GitHub: ${r.status}`);return r.status===204?null:r.json()}
export async function verify(config){const repo=await github(config,'');if(!repo.private)throw Error('לנתונים פיננסיים נדרש מאגר פרטי');return repo}
export const DEFAULT_REPO='amordechai-dn/Osh';
export const LEGACY_REPO='amordechai-dn/Osh-data';
export function userPath(user='aviraz'){if(!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(user))throw Error('מזהה המשתמש יכול להכיל אותיות באנגלית, מספרים, מקף וקו תחתון');return `data/users/${user}/osh-vault.json`}
export function storagePath(config){const path=config.path||(config.repo.toLowerCase()===DEFAULT_REPO.toLowerCase()?userPath():'osh-vault.json');if(path!=='osh-vault.json'&&!/^data\/users\/[a-z0-9][a-z0-9_-]{0,63}\/osh-vault\.json$/.test(path))throw Error('נתיב קובץ הנתונים אינו תקין');return path}
const contentsPath=config=>'/contents/'+storagePath(config).split('/').map(encodeURIComponent).join('/');
async function readFile(config){const file=await github(config,contentsPath(config));if(!file)return null;const raw=atob(file.content.replace(/\s/g,''));return {sha:file.sha,box:JSON.parse(new TextDecoder().decode(Uint8Array.from(raw,c=>c.charCodeAt(0))))}}
export async function readRemote(config){
 const remote=await readFile(config);if(!remote||remote.box.format!=='osh-sync-moved-v1')return remote;
 const destination=remote.box.destination;
 // A migration marker can only redirect this legacy repo to its private successor.
 if(config.repo.toLowerCase()!==LEGACY_REPO.toLowerCase()||destination?.repo!==DEFAULT_REPO||!destination.path||!remote.box.id)throw Error('הפניית הסנכרון אינה תקינה');
 const connection={...config,repo:destination.repo,path:destination.path};storagePath(connection);
 try{await verify(connection)}catch{throw Error('הנתונים הועברו למאגר Osh הפרטי. יש להוסיף לאסימון GitHub הרשאת Contents: Read and write למאגר Osh בהגדרות GitHub. הנתונים במכשיר נשמרו.')}
 const moved=await readFile(connection);
 if(!moved||moved.box.id!==remote.box.id||moved.box.format==='osh-sync-moved-v1')throw Error('לא ניתן לאמת את הנתונים במאגר החדש. הסנכרון נעצר ללא שינוי נתונים.');
 return {...moved,connection};
}
function content(value){return b64(new TextEncoder().encode(JSON.stringify(value)))}
export async function prepare(config,key,db,base){await verify(config);const remote=await readRemote(config),connection=remote?.connection||config;if(!remote)return {merged:copy(db),conflicts:[],sha:null,connection};if(remote.box.id!==db.id)throw Error('המאגר מכיל כספת אחרת. יש לשחזר אותה במסך הכניסה באמצעות מפתח השחזור');const data=validate(await open(key,remote.box.payload));const ids=Object.keys(db.entities),same=ids.length===Object.keys(data.entities).length&&ids.every(id=>db.entities[id].rev===data.entities[id]?.rev)&&JSON.stringify(db.rates)===JSON.stringify(data.rates);return {...merge(base,db,data),sha:remote.sha,unchanged:same,connection}}
export async function push(config,key,db,sha){await verify(config);const clean=copy(db);delete clean.connection;delete clean.syncBase;const box=await accountBackup(key,clean);return github(config,contentsPath(config),{method:'PUT',body:JSON.stringify({message:'Osh encrypted backup',content:content(box),...(sha?{sha}: {})})})}
export async function rateFor(db,date){if(db.rates[date]&&!db.rates[date].estimated)return db.rates[date];try{const r=await fetch(`https://api.frankfurter.dev/v2/rate/USD/ILS?date=${encodeURIComponent(date)}`,{signal:AbortSignal.timeout(8000),cache:'no-store'});if(!r.ok)throw Error('rate');const data=await r.json();if(!(Number.isFinite(data.rate)&&data.rate>0)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date)||data.date>date)throw Error('rate');const result={rate:data.rate,rateDate:data.date,estimated:date===new Date().toLocaleDateString('en-CA')&&data.date!==date};db.rates[date]=result;return result}catch{const latest=Object.values(db.rates).sort((a,b)=>b.rateDate.localeCompare(a.rateDate))[0];return latest?{...latest,estimated:true}: {rate:null,rateDate:null,estimated:false}}}
