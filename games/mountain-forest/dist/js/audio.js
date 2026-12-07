// Engine orders share one output. The saw uses filtered noise during a cutting stroke.
export function createAudio() {
  let audio, master, bass, upper, engine, saw, noiseFilter, enabled=false, previous='';
  function initialize(){
    audio=new AudioContext();master=audio.createGain();master.gain.value=0;master.connect(audio.destination);
    const filter=audio.createBiquadFilter();filter.type='lowpass';filter.frequency.value=230;filter.Q.value=.7;
    engine=audio.createGain();engine.gain.value=.05;engine.connect(filter);filter.connect(master);
    bass=audio.createOscillator();bass.type='triangle';bass.frequency.value=43;bass.connect(engine);bass.start();
    upper=audio.createOscillator();upper.type='sawtooth';upper.frequency.value=63;
    const harmonics=audio.createGain();harmonics.gain.value=.21;upper.connect(harmonics);harmonics.connect(engine);upper.start();
    const buffer=audio.createBuffer(1,2*audio.sampleRate,audio.sampleRate);
    const data=buffer.getChannelData(0);let last=0;
    for(let i=0;i<data.length;i++){last=(last+.05*(Math.random()*2-1))/1.036;data[i]=last*5;}
    const source=audio.createBufferSource();source.buffer=buffer;source.loop=true;source.start();
    noiseFilter=audio.createBiquadFilter();noiseFilter.type='bandpass';noiseFilter.frequency.value=1800;noiseFilter.Q.value=.65;
    saw=audio.createGain();saw.gain.value=0;source.connect(noiseFilter);noiseFilter.connect(saw);saw.connect(master);
  }
  return {
    async toggle(){if(!audio)initialize();if(audio.state==='suspended')await audio.resume();enabled=!enabled;master.gain.setTargetAtTime(enabled?.8:0,audio.currentTime,.07);return enabled;},
    update(s,idle){if(!audio||!enabled)return;const time=audio.currentTime;
      const rpm=s.rpm||800, cutting=s.busy&&s.vehicle==='harvester';
      bass.frequency.setTargetAtTime(rpm/23,time,.14);upper.frequency.setTargetAtTime(rpm/14,time,.14);
      engine.gain.setTargetAtTime(idle?.012:.045+(s.workLoad||0)*.035,time,.16);
      saw.gain.setTargetAtTime(cutting&&!idle?.12:0,time,.12);
      noiseFilter.frequency.setTargetAtTime(1200+1200*(s.progress||0),time,.1);
      if(s.eventId!==previous){previous=s.eventId;if(s.event&&['loaded','delivered','felled','crosscut'].includes(s.event)&&!idle){
        const osc=audio.createOscillator(),gain=audio.createGain();osc.type='sine';osc.frequency.setValueAtTime(105,time);osc.frequency.exponentialRampToValueAtTime(34,time+.15);gain.gain.setValueAtTime(.09,time);gain.gain.exponentialRampToValueAtTime(.001,time+.2);osc.connect(gain);gain.connect(master);osc.start(time);osc.stop(time+.22);osc.onended=()=>{gain.disconnect();osc.disconnect();};
      }}
    }
  };
}
