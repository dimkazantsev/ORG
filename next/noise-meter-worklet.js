/* Gives the page a 200 ms power sample, never PCM or microphone playback. */
class QwizQuietPower extends AudioWorkletProcessor {
 constructor(options={}){
  super();this.capacity=Math.round(sampleRate/5);this.samples=0;this.sum=0;this.squares=0;this.peak=0;
  // Experimental dependency injection only. Default stays on the proven JS
  // path; no fetch/compilation is performed on the real-time audio thread.
  this.rust=null;
  try{
   const module=options.processorOptions?.rustModule;
   if(module instanceof WebAssembly.Module){
    const exports=new WebAssembly.Instance(module,{}).exports;
    if(exports.qwiz_meter_reset(this.capacity)===1){
     const input=new Float32Array(exports.memory.buffer,exports.qwiz_block_ptr(),128);
     this.rust={exports,input};
    }
   }
  }catch{this.rust=null;}
 }
 processRust(input){
  const {exports,input:buffer}=this.rust;
  if(!input?.length){exports.qwiz_meter_push(0);return true;}
  for(let base=0;base<input.length;base+=128){
   const end=Math.min(base+128,input.length);
   buffer.set(base===0&&end===input.length?input:input.subarray(base,end));
   const offset=exports.qwiz_meter_push(end-base);
   if(offset>0)this.port.postMessage({power:exports.qwiz_meter_power(),
    peak:exports.qwiz_meter_peak(),end:(currentFrame+base+offset)/sampleRate});
  }
  return true;
 }
 process(inputs){
  const input=inputs[0]?.[0];
  if(this.rust)return this.processRust(input);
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
