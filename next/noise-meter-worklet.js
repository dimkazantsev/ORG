/* Gives the page a 200 ms power sample, never PCM or microphone playback. */
class QwizQuietPower extends AudioWorkletProcessor {
 constructor(){
  super();this.capacity=Math.round(sampleRate/5);this.samples=0;this.sum=0;this.squares=0;this.peak=0;
 }
 process(inputs){
  const input=inputs[0]?.[0];
  if(!input?.length){this.samples=0;this.sum=0;this.squares=0;this.peak=0;return true;}
  for(let i=0;i<input.length;i++){
   const x=input[i];this.samples++;this.sum+=x;this.squares+=x*x;this.peak=Math.max(this.peak,Math.abs(x));
   if(this.samples===this.capacity){
    this.port.postMessage({power:Math.max(0,this.squares/this.samples-(this.sum/this.samples)**2),
     peak:this.peak,end:(currentFrame+i+1)/sampleRate});
    this.samples=0;this.sum=0;this.squares=0;this.peak=0;
   }
  }
  return true; // Outputs deliberately remain silent.
 }
}
registerProcessor('qwiz-quiet-power',QwizQuietPower);
