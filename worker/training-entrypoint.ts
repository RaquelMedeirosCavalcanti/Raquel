import {WorkerEntrypoint} from 'cloudflare:workers';
import {runTrainingTool} from '../lib/training-agent';

// A named service entrypoint, never exposed by the public app fetch handler.
export class TrainingAgent extends WorkerEntrypoint<Cloudflare.Env> {
 async call(name:string,args:unknown){return runTrainingTool(name,args);}
}
