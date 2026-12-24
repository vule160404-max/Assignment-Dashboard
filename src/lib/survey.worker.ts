import {simulate,parseSummary} from './surveySimulation'
self.onmessage=({data})=>{
 try{self.postMessage({result:simulate(parseSummary(data))})}
 catch(error){self.postMessage({error:error instanceof Error?error.message:String(error)})}
}
